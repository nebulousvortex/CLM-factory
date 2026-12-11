"""Small OOXML input generated without PowerPoint or third party libraries."""
from pathlib import Path
import zipfile
from itertools import count

def make_fixture(path):
    ns = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
    colors = ['4560DF','239D89','DD7D43']
    with zipfile.ZipFile(path,'w') as z:
        z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
        ids=''.join(f'<p:sldId id="{255+i}" r:id="rId{i}"/>' for i in range(1,4))
        z.writestr('ppt/presentation.xml',f'<p:presentation {ns}><p:sldIdLst>{ids}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>')
        z.writestr('ppt/_rels/presentation.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+''.join(f'<Relationship Id="rId{i}" Target="slides/slide{i}.xml"/>' for i in range(1,4))+'</Relationships>')
        for i,c in enumerate(colors,1):
            shape_ids=count(2)
            title=['From a deck to a digital story','Every slide, in its place','Ready for offline playback'][i-1]
            shape = lambda x,y,w,h,fill,text,size: f'<p:sp><p:nvSpPr><p:cNvPr id="{next(shape_ids)}" name="Box"/></p:nvSpPr><p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{w}" cy="{h}"/></a:xfrm><a:prstGeom prst="roundRect"/><a:solidFill><a:srgbClr val="{fill}"/></a:solidFill></p:spPr><p:txBody><a:bodyPr lIns="250000" tIns="100000"/><a:p><a:r><a:rPr sz="{size}"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:latin typeface="Arial"/></a:rPr><a:t>{text}</a:t></a:r></a:p></p:txBody></p:sp>'
            z.writestr(f'ppt/slides/slide{i}.xml',f'<p:sld {ns}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="F4F6FB"/></a:solidFill></p:bgPr></p:bg><p:spTree>'+shape(700000,700000,10800000,2100000,c,title,3600)+shape(700000,3300000,7300000,1600000,'28334A','CLM Studio / Native PPTX import',2200)+shape(9000000,4300000,2000000,1300000,c,f'0{i}',4200)+'</p:spTree></p:cSld><p:timing><p:animEffect transition="in"/></p:timing></p:sld>')
    return Path(path)

if __name__ == '__main__':
    target=Path(__file__).parent/'output';target.mkdir(exist_ok=True)
    print(make_fixture(target/'sample.pptx'))
