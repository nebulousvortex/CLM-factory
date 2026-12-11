"""Bounded WMF/EMF rasterization without PowerPoint or LibreOffice."""
import io
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
from .external import background_options

def normalize(raw):
    if len(raw)>=88 and raw[:4]==b'\x01\0\0\0' and raw[40:44]==b' EMF':return raw,'.emf'
    if len(raw)>=40 and raw[:4]==b'\xd7\xcd\xc6\x9a':return raw,'.wmf'
    if len(raw)<18 or struct.unpack_from('<HH',raw)!=(1,9) and struct.unpack_from('<HH',raw)!=(2,9):
        raise ValueError('Не распознан заголовок WMF/EMF.')
    # Standard WMF has no placeable bounds header. Recover logical canvas
    # from validated SETWINDOWEXT records, including files named *.emf.
    offset=18;extents=[]
    while offset+6<=len(raw):
        words,kind=struct.unpack_from('<IH',raw,offset);length=words*2
        if length<6 or offset+length>len(raw):raise ValueError('Повреждённая запись WMF.')
        if kind in (0x020C,0x020E) and length>=10:
            height,width=struct.unpack_from('<hh',raw,offset+6)
            if width and height:extents.append((abs(width),abs(height)))
        offset+=length
        if kind==0:break
    if not extents:raise ValueError('В WMF без рамки не найдены размеры холста.')
    width,height=max(extents,key=lambda size:size[0]*size[1])
    if max(width,height)>32767:raise ValueError('Недопустимые размеры WMF.')
    header=struct.pack('<IHhhhhHI',0x9AC6CDD7,0,0,0,width,height,1440,0);checksum=0
    for word in struct.unpack('<10H',header):checksum^=word
    return header+struct.pack('<H',checksum)+raw,'.wmf'

def rasterize(raw,destination,limit=2560):
    from PIL import Image
    data,ext=normalize(raw)
    with Image.open(io.BytesIO(data)) as header:
        width,height=header.size
        if min(width,height)<=0:raise ValueError('Пустой холст метафайла.')
        scale=min(limit/width,limit/height);size=(max(1,round(width*scale)),max(1,round(height*scale)))
    inkscape=shutil.which('inkscape')
    if inkscape:
        with tempfile.TemporaryDirectory(prefix='clm-metafile-') as folder:
            source=Path(folder)/('source'+ext);source.write_bytes(data);png=Path(folder)/'render.png'
            run=subprocess.run([inkscape,str(source),'--export-type=png',f'--export-filename={png}',f'--export-width={size[0]}',f'--export-height={size[1]}'],capture_output=True,timeout=90,**background_options())
            if run.returncode or not png.exists():raise ValueError('Inkscape не смог преобразовать метафайл: '+run.stderr.decode(errors='replace')[-300:])
            with Image.open(png) as image:
                if image.width>limit+1 or image.height>limit+1:raise ValueError('Превышен размер отрисованного метафайла.')
                size=image.size
                image.convert('RGBA').save(destination,format='WEBP',quality=95,method=6)
        backend='inkscape'
    elif os.name=='nt' and hasattr(Image.core,'drawwmf'):
        with Image.open(io.BytesIO(data)) as image:
            dpi=image.info.get('dpi',72);dpi=tuple(v*scale for v in dpi) if isinstance(dpi,tuple) else dpi*scale
            image.load(dpi=dpi);image.thumbnail((limit,limit));image.save(destination,format='WEBP',quality=95,method=6)
            size=image.size
        backend='pillow-windows-gdi'
    else:
        raise ValueError('Для WMF/EMF установите Inkscape на сервере. PowerPoint и LibreOffice не нужны.')
    return size,ext,backend
