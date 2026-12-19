"""Optional kit rendering. Requires NumPy and Pillow."""
from pathlib import Path
from types import SimpleNamespace
import json,sys,numpy as np
from PIL import Image
def rgb(s):return np.array(list(bytes.fromhex(s)),dtype=float)/255
def lin(c):return np.where(c<=.04045,c/12.92,((c+.055)/1.055)**2.4)
def srgb(c):return np.where(c<=.0031308,c*12.92,1.055*c**(1/2.4)-.055)
digits=['7555557','2622227','7117447','7117117','5557111','7447117','7447557','7111222','7557557','7557117']
def atlas(s,female):
 a,b,t,h,l,n=[srgb(np.array(getattr(s,'k13_c'+str(i)))) for i in range(6)]
 size=1024
 z,x=np.ogrid[.5:size,.5:size]
 z=z*.9/size
 back=x>=512
 x=(x%512-256)*.9/size
 u=abs(x)
 v=z+(.025 if female else 0)
 w=u*(1.16 if female else 1)
 g=s.k13_role=='Goalkeeper'
 out=np.ones((size,size,4),np.float32)
 def paint(mask,c):out[:,:,:3][np.broadcast_to(mask,(size,size))]=c
 paint(True,a)
 k=s.k13_style
 if k=='Stripes':paint((w+.018)%.072>.036,b)
 if k=='Hoops':paint((v-.48)%.072<.035,b)
 if k=='Halves':paint(x>0,b)
 if k=='Sash':
  off=abs(v-.602+1.05*x)
  paint(off<.048,t);paint(off<.04,b)
 if k=='Chevron':
  paint(abs(v-.627-w*.57)<.033,b);paint(abs(v-.593-w*.57)<.005,t)
 if k=='Checks':paint((np.floor(x/.036)+np.floor(v/.036))%2==0,b)
 if k=='Pinstripes':paint((w+.002)%.025<.004,b)
 paint(w>.114,b if k in ('Solid','Pinstripes') else a)
 paint((w>.169)&(w<.176),t);paint(w>.183,t)
 if g:
  paint((w>.114)&((w+v*.55)%.022<.01),b)
  paint((v>.706)&(w>.071),t)
 neck=.709+np.minimum(w*.57,.036) if s.k13_neck=='V' else .706+np.minimum(w*w*14,.037)
 if s.k13_neck!='Plain':paint((w<.058)&(v>np.where(back,.729,neck-.014)),t)
 paint((z<(.476 if female else .468)),h)
 paint((z<.462)&(u>.099),t)
 paint((z<(.366 if female else .35)),t)
 paint(z<.31,l)
 top=.26 if female else .28
 paint((z<.31)&(z>top-.026),t);paint((z<top-.009)&(z>top-.017),a)
 # Glove swatches
 paint(z>.8,t);paint(z>.85,h)
 # Shield and two diagonal marks
 badge=(~back)&(abs(x-.054)<.014)&(v<.665)&(v>.63+.52*abs(x-.054))
 paint(badge,t);paint(badge&(abs(x-.054)<.01)&(v<.661)&(v>.635+.52*abs(x-.054)),h)
 paint(badge&(abs(v-.648-.54*(x-.054))<.003),t)
 for j in range(2):paint((~back)&(abs(x+.055-j*.009-(v-.65)*.55)<.003)&(abs(v-.65)<.006),n)
 def number(X,Y,unit,side):
  seq=str(s.k13_no)
  X=X/unit+(len(seq)*4-1)/2
  Y=3.5+(Y-v)/unit
  ink=np.zeros((size,size),bool)
  for i,d in enumerate(seq):
   for row,bits in enumerate(digits[int(d)]):
    for j in range(3):
     if int(bits)&(4>>j):ink|=(X>=4*i+j)&(X<4*i+j+1)&(Y>=row)&(Y<row+1)&side
  r=round(unit*190)
  border=ink.copy()
  for axis in (0,1):border|=np.roll(border,r,axis)|np.roll(border,-r,axis)
  paint(border,np.array([.048,.06,.106]) if n.mean()>.52 else np.ones(3))
  paint(ink,n)
 number(x,.574,.011,~back);number(-x,.609,.018,back)
 if abs(h.mean()-n.mean())<.28:n=np.array([.06,.09,.155]) if h.mean()>.5 else np.ones(3)
 number(x-.063,.406 if not female else .43,.005,~back)
 return out

def render(body,preset,number):
 if body not in ('male','female') or not 0<=number<=99:raise ValueError('Invalid body or number')
 s=SimpleNamespace(k13_style=preset[0],k13_neck=preset[1],k13_role=preset[2],k13_no=number)
 for i,c in enumerate(preset[4:]):setattr(s,'k13_c'+str(i),lin(rgb(c)))
 return Image.fromarray(np.rint(atlas(s,body=='female')[::-1,:,:3]*255).astype('uint8'))
if __name__=='__main__':
 body,kit,number,out=sys.argv[1:]
 presets=json.loads((Path(__file__).resolve().parents[1]/'assets/Kits.json').read_text())
 render(body,list(presets.values())[int(kit)],int(number)).save(out)
