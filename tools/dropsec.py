import sys
d=open(sys.argv[1],'rb').read(); out=bytearray(d[:8]); i=8
def leb(b,i):
    r=s=0
    while True:
        x=b[i];i+=1;r|=(x&0x7f)<<s;s+=7
        if x<0x80:return r,i
while i<len(d):
    st=i; sid=d[i];i+=1; sz,i=leb(d,i); end=i+sz
    if sid==0:
        nl,j=leb(d,i)
        if d[j:j+nl]==b'target_features': i=end; print('dropped target_features'); continue
    out+=d[st:end]; i=end
open(sys.argv[2],'wb').write(out)
