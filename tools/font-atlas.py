# Builds glyph alpha atlases (2x scale) for the desk's alert cards. Output: fonts.bin (deflated) + fonts.json index.
import json, zlib, struct
from PIL import ImageFont, Image, ImageDraw
CHARS = ''.join(chr(c) for c in range(32,127)) + '·−→•≥…×'
SPECS = {  # name: (file, final px)
  'mono11':('mono.ttf',11),'mono13':('mono.ttf',13),'mono16':('mono.ttf',16),
  'sans14':('sans.ttf',14),'sans16':('sans.ttf',16),'sans20':('sans.ttf',20),
  'bold16':('bold.ttf',16),'bold22':('bold.ttf',22),'bold30':('bold.ttf',30),'bold44':('bold.ttf',44),'bold64':('bold.ttf',64),
}
S=2
index={}; blob=bytearray()
for name,(file,px) in SPECS.items():
  f=ImageFont.truetype(file, px*S)
  asc,desc=f.getmetrics()
  g={}
  for ch in CHARS:
    adv=f.getlength(ch)
    box=f.getbbox(ch)  # relative to origin at ascender top
    w=max(0,box[2]-box[0]); h=max(0,box[3]-box[1])
    off=len(blob)
    if w and h:
      im=Image.new('L',(w,h),0); ImageDraw.Draw(im).text((-box[0],-box[1]),ch,font=f,fill=255)
      blob+=im.tobytes()
    g[ch]=[round(adv,2),box[0],box[1],w,h,off]
  index[name]={'asc':asc,'desc':desc,'size':px*S,'g':g}
open('fonts.bin','wb').write(zlib.compress(bytes(blob),9))
json.dump(index,open('fonts.json','w'),separators=(',',':'),ensure_ascii=False)
print(len(blob), len(zlib.compress(bytes(blob),9)))
