import io
from html.parser import HTMLParser
import json
from pathlib import Path
import sys
import tempfile
import unittest
import xml.etree.ElementTree as E
import zipfile
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from app.converter import NS,inspect_pptx,build
from app.native import render_pptx
from make_fixture import make_fixture

class OLETests(unittest.TestCase):
    def test_preview_uses_frame_bounds_and_only_image_relationship(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as directory:
            directory=Path(directory);source=directory/'source.pptx';make_fixture(source)
            with zipfile.ZipFile(source) as z:files={n:z.read(n) for n in z.namelist()}
            slide=E.fromstring(files['ppt/slides/slide1.xml'])
            slide.find('p:cSld/p:spTree',NS).append(E.fromstring(f'''<p:graphicFrame xmlns:p="{NS['p']}" xmlns:a="{NS['a']}" xmlns:r="{NS['r']}"><p:nvGraphicFramePr><p:cNvPr id="80"/></p:nvGraphicFramePr><p:xfrm rot="5400000"><a:off x="1905000" y="952500"/><a:ext cx="952500" cy="571500"/></p:xfrm><a:graphic><a:graphicData><p:oleObj r:id="DO_NOT_READ" progId="Independent.OLE"><p:pic><p:nvPicPr><p:cNvPr id="80"/></p:nvPicPr><p:blipFill><a:blip r:embed="preview"/><a:stretch/></p:blipFill><p:spPr><a:xfrm><a:off x="1905000" y="952500"/><a:ext cx="1" cy="1"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr></p:pic></p:oleObj></a:graphicData></a:graphic></p:graphicFrame>'''))
            files['ppt/slides/slide1.xml']=E.tostring(slide)
            # The OLE target deliberately does not exist: rendering must only
            # inspect the stored preview, not open the embedded document.
            files['ppt/slides/_rels/slide1.xml.rels']=b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="preview" Target="../media/preview.png" Type="image"/><Relationship Id="DO_NOT_READ" Target="../embeddings/missing.bin" Type="oleObject"/></Relationships>'
            stream=io.BytesIO();Image.new('RGB',(100,60),'blue').save(stream,format='PNG');files['ppt/media/preview.png']=stream.getvalue()
            with zipfile.ZipFile(source,'w') as z:
                for name,value in files.items():z.writestr(name,value)
            p={'id':'b'*32,'name':'Independent OLE test','mode':'native','warning':'',**inspect_pptx(source)}
            render_pptx(source,directory,p,lambda *_:None)
            scene=json.loads((directory/'assets/001.scene.json').read_text(encoding='utf8'))
            self.assertEqual(scene['issues'],[])
            class Tags(HTMLParser):
                def __init__(self):super().__init__();self.nodes=[]
                def handle_starttag(self,tag,attrs):self.nodes.append(dict(attrs))
            parsed=Tags();parsed.feed(scene['html'])
            outer=next(n for n in parsed.nodes if n.get('data-ole-preview'))
            self.assertEqual((outer.get('data-x'),outer.get('data-y'),outer.get('data-w'),outer.get('data-h')),('200.0','100.0','100.0','60.0'))
            child=next(n for n in parsed.nodes if '-ole-' in n.get('data-shape-id',''))
            self.assertEqual((child.get('data-x'),child.get('data-y'),child.get('data-w'),child.get('data-h')),('0.0','0.0','100.0','60.0'))
            self.assertNotEqual(child.get('data-shape-id'),outer.get('data-shape-id'))
            self.assertEqual(len(scene['resources']),1)
            destination=build(p,directory,{})/'presentation'
            for resource in scene['resources']:self.assertTrue((destination/'assets'/resource).is_file())

if __name__=='__main__':unittest.main()
