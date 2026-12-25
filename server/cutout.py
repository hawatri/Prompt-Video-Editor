"""Lift the subject of a picture off its background: cutout.py <in> <out.png> <model>"""
import sys
from PIL import Image, ImageOps
from rembg import new_session, remove

src, out, model = sys.argv[1:4]
im = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
if max(im.size) > 2400:
    im.thumbnail((2400, 2400), Image.LANCZOS)
cut = remove(im, session=new_session(model), post_process_mask=True)
box = cut.getchannel("A").point(lambda a: 255 if a > 12 else 0).getbbox()
if not box or (box[2] - box[0]) * (box[3] - box[1]) < 0.003 * im.width * im.height:
    sys.exit("No clear subject was found in that picture")
cut.crop(box).save(out)
