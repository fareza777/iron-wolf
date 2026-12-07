import sys, glob, os
from PIL import Image, ImageDraw

d = sys.argv[1]
pat = sys.argv[2] if len(sys.argv) > 2 else '*.jpg'
cols = int(sys.argv[3]) if len(sys.argv) > 3 else 3
fs = sorted(f for f in glob.glob(f'{d}/{pat}') if 'sheet' not in f)
W, H = 640, 360
rows = (len(fs) + cols - 1) // cols
c = Image.new('RGB', (W * cols, H * rows))
for i, f in enumerate(fs):
    im = Image.open(f).convert('RGB').resize((W, H))
    ImageDraw.Draw(im).text((6, 6), os.path.basename(f), fill=(255, 255, 0))
    c.paste(im, ((i % cols) * W, (i // cols) * H))
out = sys.argv[4] if len(sys.argv) > 4 else f'{d}/sheet.jpg'
c.save(out, quality=85)
print(len(fs), out)
