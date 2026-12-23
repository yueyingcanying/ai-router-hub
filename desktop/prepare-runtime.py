import shutil,sys,pathlib
from PIL import Image,ImageDraw
i=Image.new('RGBA',(256,256))
d=ImageDraw.Draw(i)
d.rounded_rectangle((0,0,255,255),54,'#19243a')
for x,y in [(62,128),(188,62),(188,194)]:
 d.line((62,128,x,y),'#58e5c2',17)
 d.ellipse((x-27,y-27,x+27,y+27),'#58e5c2')
i.save('hub.ico')
r=pathlib.Path('runtime')
r.mkdir(exist_ok=True)
base=pathlib.Path(sys.base_prefix)
for f in ['python.exe','LICENSE.txt',*base.glob('*.dll')]:
 shutil.copy(base/f,r)
for name in ['DLLs','Lib','tcl']:
 shutil.copytree(base/name,r/name,dirs_exist_ok=True,ignore=shutil.ignore_patterns('site-packages','__pycache__','test','tests','idlelib','ensurepip'))
