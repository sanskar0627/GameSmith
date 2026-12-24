"""Builds a test animation library from a rigged CC0 GLB: bones get a
`mixamorig:` prefix and actions a `lib_` prefix, so a retarget onto the
original character has to normalize names to match.

    blender -b --factory-startup -P make_anim_library.py -- <in.glb> <out.glb>
"""
import sys

import bpy

src, dst = sys.argv[sys.argv.index("--") + 1 :][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
for bone in arm.data.bones:
    bone.name = "mixamorig:" + bone.name
for action in list(bpy.data.actions):
    action.name = "lib_" + action.name.split("|")[-1]
bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_animations=True)
print("library actions:", [a.name for a in bpy.data.actions])
