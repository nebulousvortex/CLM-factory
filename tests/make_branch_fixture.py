"""Independent nine-slide input for nested-route UI and offline tests."""
from pathlib import Path
import zipfile
import sys
import xml.etree.ElementTree as E
from make_fixture import make_fixture
NS={'p':'http://schemas.openxmlformats.org/presentationml/2006/main','r':'http://schemas.openxmlformats.org/officeDocument/2006/relationships','a':'http://schemas.openxmlformats.org/drawingml/2006/main'}
REL='http://schemas.openxmlformats.org/package/2006/relationships'
folder=Path(__file__).parent/'output';folder.mkdir(exist_ok=True);count=int(sys.argv[1]) if len(sys.argv)>1 else 9;target=folder/('fanout-input.pptx' if count!=9 else 'nested-input.pptx');make_fixture(target)
with zipfile.ZipFile(target) as z:files={n:z.read(n) for n in z.namelist()}
doc=E.fromstring(files['ppt/presentation.xml']);ids=doc.find('p:sldIdLst',NS);ids.clear();rels=E.Element('{'+REL+'}Relationships')
for i in range(1,count+1):
    E.SubElement(ids,'{'+NS['p']+'}sldId',{'id':str(256+i),'{'+NS['r']+'}id':'path'+str(i)})
    E.SubElement(rels,'{'+REL+'}Relationship',{'Id':'path'+str(i),'Target':f'slides/slide{i}.xml'})
    slide=E.fromstring(files['ppt/slides/slide1.xml'])
    for text in slide.findall('.//a:t',NS):text.text=f'Independent route slide {i}'
    files[f'ppt/slides/slide{i}.xml']=E.tostring(slide)
files['ppt/presentation.xml']=E.tostring(doc);files['ppt/_rels/presentation.xml.rels']=E.tostring(rels)
with zipfile.ZipFile(target,'w') as z:
    for name,value in files.items():z.writestr(name,value)
print(target)
