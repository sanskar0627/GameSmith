# Palette-quantizes the library thumbnails (keeps alpha). 4x smaller, same look.
#   python3 -I scripts/assets/shrink_thumbs.py sandbox/template/assets/library/thumbs
import pathlib
import sys

from PIL import Image

root = pathlib.Path(sys.argv[1])
for path in root.rglob("*.png"):
    im = Image.open(path).convert("RGBA")
    q = im.quantize(colors=96, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
    q.save(path, optimize=True)
