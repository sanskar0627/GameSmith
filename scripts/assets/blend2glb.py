import os
import sys

import bpy

argv = sys.argv[sys.argv.index("--") + 1 :]
out_dir, files = argv[0], argv[1:]
os.makedirs(out_dir, exist_ok=True)
for path in files:
    bpy.ops.wm.open_mainfile(filepath=path)
    for obj in list(bpy.data.objects):
        if obj.type in {"CAMERA", "LIGHT"}:
            bpy.data.objects.remove(obj, do_unlink=True)
    name = os.path.splitext(os.path.basename(path))[0]
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(out_dir, name + ".glb"),
        export_format="GLB",
        export_animations=True,
        export_animation_mode="ACTIONS",
        export_force_sampling=True,
        export_anim_single_armature=True,
        export_apply=False,
        export_yup=True,
        export_cameras=False,
        export_lights=False,
    )
    print("exported", name)
