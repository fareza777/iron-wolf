import numpy as np, sys
from PIL import Image
def read_hdr(path):
    data=open(path,'rb').read(); i=0
    while True:
        j=data.index(b'\n',i); line=data[i:j]; i=j+1
        if line.startswith(b'-Y') or line.startswith(b'+Y'):
            p=line.split(); H=int(p[1]); W=int(p[3]); break
    buf=np.frombuffer(data,dtype=np.uint8,offset=i); out=np.zeros((H,W,4),np.uint8); k=0
    for y in range(H):
        k+=4; row=out[y]
        for c in range(4):
            x=0
            while x<W:
                n=int(buf[k]); k+=1
                if n>128:
                    n-=128; row[x:x+n,c]=buf[k]; k+=1
                else:
                    row[x:x+n,c]=buf[k:k+n]; k+=n
                x+=n
    e=out[...,3].astype(np.float32)
    return out[...,:3].astype(np.float32)*(np.ldexp(1.0,(e-136).astype(np.int32)))[...,None]*(e[...,None]>0)
def aces(x):
    a,b,c,d,e=2.51,0.03,2.43,0.59,0.14
    return np.clip((x*(a*x+b))/(x*(c*x+d)+e),0,1)
img=read_hdr(sys.argv[1]); exp=float(sys.argv[3]) if len(sys.argv)>3 else 1.0
ldr=aces(img*exp); srgb=np.where(ldr<=0.0031308,ldr*12.92,1.055*np.power(ldr,1/2.4)-0.055)
Image.fromarray((srgb*255+0.5).astype(np.uint8)).save(sys.argv[2],quality=88)
print(img.shape, img.max(), img.mean())
