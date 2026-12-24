"""GameSmith model processing, run inside headless Blender:

    blender -b --factory-startup -noaudio -P process.py -- \
        --input model.glb --format glb --out ./out --options '{...}' [--anims /opt/anims]

Steps: import (GLB/glTF/OBJ/FBX) -> clean (merge duplicate vertices, drop loose
geometry, recalculate normals, apply transforms) -> center, scale to the target
height and put the pivot on the ground -> decimate to the triangle budget ->
check the rig (automatic rigging is not available; existing rigs are kept and,
when the skeleton matches, the animation library is retargeted onto them) ->
render a preview with Cycles on the CPU -> export LOD0 and the smaller LODs
as GLB. Compression (meshopt, WebP, texture size) happens afterwards with
gltf-transform in server.mjs.

Writes out/report.json; on failure it holds {"error": "..."}.
"""

import argparse
import glob
import json
import math
import os
import re
import sys
import time
import traceback

import bmesh
import bpy
from mathutils import Matrix, Vector

STARTED = time.time()
WARNINGS = []


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--input", required=True)
    p.add_argument("--format", required=True, choices=["glb", "gltf", "obj", "fbx"])
    p.add_argument("--out", required=True)
    p.add_argument("--options", default="{}")
    p.add_argument("--anims", default="")
    return p.parse_args(argv)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_model(path, fmt):
    if fmt in ("glb", "gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif fmt == "obj":
        bpy.ops.wm.obj_import(filepath=path)
    elif fmt == "fbx":
        bpy.ops.import_scene.fbx(filepath=path)


def meshes():
    return [o for o in bpy.context.scene.objects if o.type == "MESH" and o.visible_get()]


def drop_helpers():
    """Bone display shapes and hidden meshes (the glTF importer makes an icosphere for bones) never ship."""
    for arm in armatures():
        for pb in arm.pose.bones:
            pb.custom_shape = None
    for o in list(bpy.data.objects):
        if o.type == "MESH" and (o.name not in bpy.context.view_layer.objects or not o.visible_get()):
            bpy.data.objects.remove(o, do_unlink=True)


def triangles(obj):
    return sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)


def total_triangles():
    return sum(triangles(o) for o in meshes())


def select_only(objs, active=None):
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or (objs[0] if objs else None)


def armatures():
    return [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]


def is_skinned(obj):
    return any(m.type == "ARMATURE" and m.object is not None for m in obj.modifiers)


def world_bbox(objs):
    """World-space bounds of the evaluated meshes (skinning and parents applied, as the game will see them)."""
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    lo = Vector((math.inf, math.inf, math.inf))
    hi = Vector((-math.inf, -math.inf, -math.inf))
    for o in objs:
        evaluated = o.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        try:
            mw = evaluated.matrix_world
            for v in mesh.vertices:
                w = mw @ v.co
                lo = Vector((min(lo.x, w.x), min(lo.y, w.y), min(lo.z, w.z)))
                hi = Vector((max(hi.x, w.x), max(hi.y, w.y), max(hi.z, w.z)))
        finally:
            evaluated.to_mesh_clear()
    if lo.x == math.inf:
        return Vector((0, 0, 0)), Vector((0, 0, 0))
    return lo, hi


def clean_mesh(obj, size):
    """Merge duplicate vertices, delete loose vertices and edges, recalculate normals."""
    me = obj.data
    if me.shape_keys and not is_skinned(obj):
        # Shape keys block modifier application; static props rarely need them.
        select_only([obj])
        obj.shape_key_clear()
        WARNINGS.append(f"{obj.name}: removed shape keys")
    bm = bmesh.new()
    bm.from_mesh(me)
    before = len(bm.verts)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=max(1e-6, size * 1e-5))
    loose_edges = [e for e in bm.edges if not e.link_faces]
    if loose_edges:
        bmesh.ops.delete(bm, geom=loose_edges, context="EDGES")
    loose_verts = [v for v in bm.verts if not v.link_faces]
    if loose_verts:
        bmesh.ops.delete(bm, geom=loose_verts, context="VERTS")
    if bm.faces:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    merged = before - len(bm.verts)
    bm.to_mesh(me)
    bm.free()
    # Imported custom normals no longer match merged vertices: shade by angle instead.
    if getattr(me, "has_custom_normals", False):
        try:
            select_only([obj])
            bpy.ops.mesh.customdata_custom_splitnormals_clear()
        except Exception:  # noqa: BLE001
            pass
    try:
        me.set_sharp_from_angle(angle=math.radians(40))
    except Exception:  # noqa: BLE001
        pass
    me.update()
    return merged


def apply_transforms_static(objs):
    select_only(objs)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def join_static(objs):
    """Static props become one mesh (one draw call per material)."""
    if len(objs) < 2:
        return objs[0] if objs else None
    select_only(objs, objs[0])
    bpy.ops.object.join()
    return bpy.context.view_layer.objects.active


def normalize_static(obj, target_height):
    """Scale to the target height (glTF Y = Blender Z), center X/Y, pivot on the ground."""
    lo, hi = world_bbox([obj])
    height = hi.z - lo.z
    if height <= 1e-9:
        height = max(hi.x - lo.x, hi.y - lo.y, 1e-6)
        WARNINGS.append("model is flat; scaled by its widest side")
    s = target_height / height
    center = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    obj.data.transform(Matrix.Scale(s, 4) @ Matrix.Translation(-center))
    obj.matrix_world = Matrix.Identity(4)
    obj.data.update()


def normalize_rigged(target_height):
    """Rigged models keep their armature transforms: one root node scales and grounds everything."""
    objs = meshes()
    lo, hi = world_bbox(objs)
    height = max(hi.z - lo.z, 1e-6)
    s = target_height / height
    root = bpy.data.objects.new("root", None)
    bpy.context.scene.collection.objects.link(root)
    tops = [o for o in bpy.context.scene.objects if o.parent is None and o is not root]
    for o in tops:
        mw = o.matrix_world.copy()
        o.parent = root
        o.matrix_world = mw
    center = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    root.matrix_world = Matrix.Scale(s, 4) @ Matrix.Translation(-center)
    bpy.context.view_layer.update()


def decimate(objs, ratio):
    """Collapse-decimate each mesh by `ratio` (first in the stack, so a pose is never baked in)."""
    if ratio >= 0.999:
        return
    for o in objs:
        if triangles(o) < 64:
            continue
        if o.data.shape_keys:
            WARNINGS.append(f"{o.name}: has shape keys, not decimated")
            continue
        select_only([o])
        mod = o.modifiers.new("gs_decimate", "DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = max(0.01, min(1.0, ratio))
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_move_to_index(modifier=mod.name, index=0)
        bpy.ops.object.modifier_apply(modifier=mod.name)


def decimate_to(objs, budget):
    current = sum(triangles(o) for o in objs)
    if current <= budget:
        return
    # Collapse lands near, not exactly on, the ratio: one corrective pass.
    decimate(objs, budget / current)
    current = sum(triangles(o) for o in objs)
    if current > budget * 1.05:
        decimate(objs, budget / current)


NAME_PREFIX = re.compile(r"^(mixamorig\d*[:_]|armature[|:_]|def[-_]|bip0?1[ _]|b[-_]|bone[-_]|j_|jnt_|rig[:_])", re.I)


def norm_bone(name):
    n = NAME_PREFIX.sub("", name.strip())
    n = n.lower()
    n = re.sub(r"(^|[^a-z])(l|left)([^a-z]|$)", r"\1left\3", n)
    n = re.sub(r"(^|[^a-z])(r|right)([^a-z]|$)", r"\1right\3", n)
    return re.sub(r"[^a-z0-9]", "", n)


def retarget(target, library_dir):
    """Copies library actions onto `target` when its bone names match the library's (after normalizing)."""
    added = []
    files = sorted(glob.glob(os.path.join(library_dir, "*.glb")))[:12]
    if not files:
        return added, "No animation library is installed on this server."
    target_bones = {norm_bone(b.name): b.name for b in target.data.bones}
    best_cover = 0.0
    for path in files:
        before_objs = set(bpy.data.objects)
        before_actions = set(bpy.data.actions)
        try:
            bpy.ops.import_scene.gltf(filepath=path)
        except Exception as error:  # noqa: BLE001
            WARNINGS.append(f"animation library {os.path.basename(path)}: {error}")
            continue
        new_objs = [o for o in bpy.data.objects if o not in before_objs]
        new_actions = [a for a in bpy.data.actions if a not in before_actions]
        lib_arm = next((o for o in new_objs if o.type == "ARMATURE"), None)
        if lib_arm:
            mapping = {}
            for b in lib_arm.data.bones:
                key = norm_bone(b.name)
                if key in target_bones:
                    mapping[b.name] = target_bones[key]
            cover = len(mapping) / max(1, len(lib_arm.data.bones))
            best_cover = max(best_cover, cover)
            if cover >= 0.6:
                for action in new_actions:
                    copy = action.copy()
                    copy.name = re.sub(r"^.*\|", "", action.name)
                    for fc in list(_fcurves(copy)):
                        m = re.match(r'pose\.bones\["(.+?)"\]', fc.data_path)
                        if not m:
                            continue
                        if m.group(1) in mapping:
                            fc.data_path = fc.data_path.replace(f'["{m.group(1)}"]', f'["{mapping[m.group(1)]}"]', 1)
                        else:
                            _remove_fcurve(copy, fc)
                    _push_nla(target, copy)
                    added.append(copy.name)
        for o in new_objs:
            bpy.data.objects.remove(o, do_unlink=True)
        for a in new_actions:
            bpy.data.actions.remove(a)
    drop_helpers()
    # Copies were named while the library's originals existed ("walk.001"): take the plain names now.
    for name in list(added):
        copy = bpy.data.actions.get(name)
        plain = re.sub(r"\.\d{3}$", "", name)
        if copy and plain != name and plain not in bpy.data.actions:
            copy.name = plain
            for track in (target.animation_data.nla_tracks if target.animation_data else []):
                if track.name == name:
                    track.name = plain
    added = [re.sub(r"\.\d{3}$", "", n) if re.sub(r"\.\d{3}$", "", n) in bpy.data.actions else n for n in added]
    if added:
        return added, None
    return added, f"The skeleton doesn't match the animation library ({round(best_cover * 100)}% of bones matched, 60% needed)."


def _fcurves(action):
    """F-curves of an action (Blender 4.4+ slotted actions keep them in layers)."""
    if hasattr(action, "layers") and len(action.layers):
        for layer in action.layers:
            for strip in layer.strips:
                for bag in getattr(strip, "channelbags", []):
                    yield from list(bag.fcurves)
        return
    yield from list(getattr(action, "fcurves", []))


def _remove_fcurve(action, fc):
    if hasattr(action, "layers") and len(action.layers):
        for layer in action.layers:
            for strip in layer.strips:
                for bag in getattr(strip, "channelbags", []):
                    if fc in list(bag.fcurves):
                        bag.fcurves.remove(fc)
                        return
        return
    action.fcurves.remove(fc)


def _push_nla(arm, action):
    data = arm.animation_data or arm.animation_data_create()
    track = data.nla_tracks.new()
    track.name = action.name
    strip = track.strips.new(action.name, int(action.frame_range[0]), action)
    strip.name = action.name
    track.mute = False


def render_preview(path):
    """256 px preview: three-quarter view, soft key light, transparent background, Cycles on the CPU."""
    scene = bpy.context.scene
    objs = meshes()
    lo, hi = world_bbox(objs)
    center = (lo + hi) / 2
    radius = max((hi - lo).length / 2, 1e-3)
    cam_data = bpy.data.cameras.new("gs_cam")
    cam_data.lens = 50
    cam = bpy.data.objects.new("gs_cam", cam_data)
    scene.collection.objects.link(cam)
    # glTF forward (+Z) is Blender -Y: look at the front, a little from the right and above.
    direction = Vector((0.55, -1.0, 0.45)).normalized()
    distance = radius / math.tan(cam_data.angle / 2) * 1.15
    cam.location = center + direction * distance
    cam.rotation_euler = (center - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam_data.clip_end = distance * 4
    scene.camera = cam
    sun_data = bpy.data.lights.new("gs_key", "SUN")
    sun_data.energy = 3.5
    sun_data.angle = math.radians(8)
    sun = bpy.data.objects.new("gs_key", sun_data)
    sun.rotation_euler = (math.radians(50), math.radians(10), math.radians(35))
    scene.collection.objects.link(sun)
    world = bpy.data.worlds.new("gs_world")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.85, 0.83, 0.8, 1)
        bg.inputs[1].default_value = 0.9
    scene.world = world
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 4
    scene.render.resolution_x = 256
    scene.render.resolution_y = 256
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    for o in (cam, sun):
        bpy.data.objects.remove(o, do_unlink=True)


def export_glb(path, animations=True):
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=False,
        export_apply=True,
        export_yup=True,
        export_animations=animations,
        export_cameras=False,
        export_lights=False,
        export_extras=False,
    )


def textures_report():
    out = []
    for img in bpy.data.images:
        if img.size[0] and img.size[1]:
            out.append({"name": img.name[:60], "width": int(img.size[0]), "height": int(img.size[1])})
    return out[:16]


def main():
    args = parse_args()
    options = json.loads(args.options)
    os.makedirs(args.out, exist_ok=True)
    report_path = os.path.join(args.out, "report.json")
    try:
        reset_scene()
        import_model(args.input, args.format)
        drop_helpers()
        objs = meshes()
        if not objs:
            raise RuntimeError("The file has no meshes.")
        input_triangles = total_triangles()
        if input_triangles == 0:
            raise RuntimeError("The model has no faces.")

        arms = armatures()
        rigged = any(is_skinned(o) for o in objs) and bool(arms)
        lo, hi = world_bbox(objs)
        size = max((hi - lo).length, 1e-6)
        merged = sum(clean_mesh(o, size) for o in objs)

        if rigged:
            normalize_rigged(options["targetHeight"])
        else:
            # Drop empties and unused armatures (keeping each mesh where it is), then bake transforms and join.
            for o in objs:
                mw = o.matrix_world.copy()
                o.parent = None
                o.matrix_world = mw
            for o in list(bpy.context.scene.objects):
                if o.type not in ("MESH",):
                    bpy.data.objects.remove(o, do_unlink=True)
            objs = meshes()
            apply_transforms_static(objs)
            joined = join_static(objs)
            normalize_static(joined, options["targetHeight"])
        objs = meshes()
        decimate_to(objs, options["triangleBudget"])
        lod0_triangles = total_triangles()

        # Preview before library tracks are added: stacked NLA tracks would all blend into the render.
        if options.get("thumbnail", True):
            try:
                render_preview(os.path.join(args.out, "thumb.png"))
            except Exception as error:  # noqa: BLE001
                WARNINGS.append(f"preview render failed: {error}")

        animations = sorted({a.name for a in bpy.data.actions})
        rig_note = None
        if not rigged:
            rig_note = "Not rigged: automatic rigging isn't available here, so this model is static. Use a rigged library character for an animated hero."
        elif options.get("animations", True) and args.anims:
            added, note = retarget(arms[0], args.anims)
            animations = sorted(set(animations) | set(added))
            rig_note = note
        lo, hi = world_bbox(meshes())
        dims = hi - lo

        export_glb(os.path.join(args.out, "lod0.glb"), animations=True)

        lods = []
        current = lod0_triangles
        for i, ratio in enumerate(options.get("lods", [])):
            target = max(32, int(lod0_triangles * ratio))
            if target >= current:
                continue
            decimate(meshes(), target / current)
            current = total_triangles()
            export_glb(os.path.join(args.out, f"lod{i + 1}.glb"), animations=rigged)
            lods.append({"ratio": ratio, "triangles": current})

        report = {
            "inputTriangles": input_triangles,
            "outputTriangles": lod0_triangles,
            "mergedVertices": merged,
            "meshes": len(meshes()),
            "materials": len([m for m in bpy.data.materials if m.users]),
            "textures": textures_report(),
            # Blender is Z-up; report glTF axes: width (X), height (Y), depth (Z).
            "dimensions": [round(dims.x, 4), round(dims.z, 4), round(dims.y, 4)],
            "rigged": rigged,
            "rigNote": rig_note,
            "animations": animations,
            "lods": lods,
            "warnings": WARNINGS,
            "seconds": round(time.time() - STARTED, 2),
        }
    except Exception as error:  # noqa: BLE001
        traceback.print_exc()
        message = str(error) or error.__class__.__name__
        print(f"GS_ERROR: {message}")
        report = {"error": message}
    with open(report_path, "w") as f:
        json.dump(report, f)


main()
