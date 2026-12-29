from pathlib import Path
import sys,shutil,json,hashlib
from PIL import Image,ImageOps
src=Path(sys.argv[1])
files=sorted(src.glob('*.jpg'),key=lambda p:p.name.casefold())
assert len(files)==215
root=Path('public/media')
root.mkdir(exist_ok=True)
names=[]
for i,p in enumerate(files):
 names.append(p.name)
 dest=root/f'o{i}.jpg'
 shutil.copyfile(p,dest)
 assert hashlib.sha256(dest.read_bytes()).digest()==hashlib.sha256(p.read_bytes()).digest()
 with Image.open(p) as im:
  img=ImageOps.exif_transpose(im).convert('RGB')
  for kind,size in [('p',1440),('t',320)]:
   img.thumbnail((size,size))
   img.save(root/f'{kind}{i}.jpg',quality=81)
(root/'names.json').write_text(json.dumps(names,ensure_ascii=False),'utf8')
print(len(names),'verified')
