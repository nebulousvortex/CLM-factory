import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
import zipfile
import xml.etree.ElementTree as E
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from app.converter import NS,inspect_pptx,build
from app.native import render_pptx
from app.scene import alternate_branch
from make_fixture import make_fixture

DGM='http://schemas.openxmlformats.org/drawingml/2006/diagram'
DSP='http://schemas.microsoft.com/office/drawing/2008/diagram'
MC='http://schemas.openxmlformats.org/markup-compatibility/2006'
REL='http://schemas.openxmlformats.org/package/2006/relationships'

def smartart_fixture(source,missing=False):
    from PIL import Image
    make_fixture(source)
    with zipfile.ZipFile(source) as z:files={n:z.read(n) for n in z.namelist()}
    slide=E.fromstring(files['ppt/slides/slide1.xml']);tree=slide.find('p:cSld/p:spTree',NS)
    rels=E.fromstring(files.get('ppt/slides/_rels/slide1.xml.rels',f'<Relationships xmlns="{REL}"/>'.encode()))
    def relationship(id,type,target):E.SubElement(rels,'{'+REL+'}Relationship',{'Id':id,'Type':'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'+type,'Target':target})
    # Two different caches and repeated internal id=0 must stay distinct.
    for i in [1,2]:
        relationship(f'data{i}','diagramData',f'../diagrams/model-{i}.xml');relationship(f'drawing{i}','diagramDrawing',f'../diagrams/cache-{i}.xml');relationship(f'colors{i}','diagramColors',f'../diagrams/palette-{i}.xml')
        tree.append(E.fromstring(f'''<p:graphicFrame xmlns:p="{NS['p']}" xmlns:a="{NS['a']}" xmlns:d="{DGM}" xmlns:r="{NS['r']}"><p:nvGraphicFramePr><p:cNvPr id="{80+i}" name="Diagram"/></p:nvGraphicFramePr><p:xfrm><a:off x="{i*952500}" y="1905000"/><a:ext cx="1905000" cy="952500"/></p:xfrm><a:graphic><a:graphicData><d:relIds r:dm="data{i}" r:cs="colors{i}"/></a:graphicData></a:graphic></p:graphicFrame>'''))
        extension='' if missing else f'<a:extLst><dsp:dataModelExt relId="drawing{i}"/></a:extLst>'
        files[f'ppt/diagrams/model-{i}.xml']=f'''<d:dataModel xmlns:d="{DGM}" xmlns:a="{NS['a']}" xmlns:dsp="{DSP}"><d:ptLst><d:pt modelId="node"><d:prSet presStyleLbl="label" presStyleIdx="0"/></d:pt></d:ptLst><d:bg><a:solidFill><a:srgbClr val="CCCCCC"/></a:solidFill></d:bg>{extension}</d:dataModel>'''.encode()
        files[f'ppt/diagrams/palette-{i}.xml']=f'<d:colorsDef xmlns:d="{DGM}" xmlns:a="{NS["a"]}"><d:styleLbl name="label"><d:txFillClrLst><a:srgbClr val="000000"/></d:txFillClrLst></d:styleLbl></d:colorsDef>'.encode()
        files[f'ppt/diagrams/cache-{i}.xml']=f'''<dsp:drawing xmlns:dsp="{DSP}" xmlns:a="{NS['a']}" xmlns:r="{NS['r']}"><dsp:spTree><dsp:grpSpPr/><dsp:sp modelId="node"><dsp:nvSpPr><dsp:cNvPr id="0"/></dsp:nvSpPr><dsp:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1905000" cy="952500"/></a:xfrm><a:prstGeom prst="rect"/><a:blipFill><a:blip r:embed="localImage"/><a:stretch/></a:blipFill></dsp:spPr><dsp:style><a:fontRef idx="minor"><a:srgbClr val="FFFFFF"/></a:fontRef></dsp:style><dsp:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="1200"/><a:t>Diagram {i}</a:t></a:r></a:p></dsp:txBody></dsp:sp></dsp:spTree></dsp:drawing>'''.encode()
        files[f'ppt/diagrams/_rels/cache-{i}.xml.rels']=f'<Relationships xmlns="{REL}"><Relationship Id="localImage" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/picture.png"/></Relationships>'.encode()
    files['ppt/slides/slide1.xml']=E.tostring(slide);files['ppt/slides/_rels/slide1.xml.rels']=E.tostring(rels)
    stream=io.BytesIO();Image.new('RGB',(40,20),'orange').save(stream,format='PNG');files['ppt/media/picture.png']=stream.getvalue()
    with zipfile.ZipFile(source,'w') as z:
        for n,v in files.items():z.writestr(n,v)

class SmartArtTests(unittest.TestCase):
    def test_unsupported_choice_uses_picture_fallback(self):
        node=E.fromstring(f'<mc:AlternateContent xmlns:mc="{MC}" xmlns:p="{NS["p"]}"><mc:Choice Requires="p14"><p:contentPart/></mc:Choice><mc:Fallback><p:pic/></mc:Fallback></mc:AlternateContent>')
        self.assertTrue(alternate_branch(node).tag.endswith('}Fallback'))
        node.remove(node[-1]);self.assertIsNone(alternate_branch(node))
    def test_two_caches_color_background_and_picture_fill_export(self):
        with tempfile.TemporaryDirectory() as folder:
            folder=Path(folder);source=folder/'deck.pptx';smartart_fixture(source)
            p={'id':'f'*32,'name':'Independent cache test','mode':'native','warning':'',**inspect_pptx(source)};render_pptx(source,folder,p,lambda *_:None)
            scene=json.loads((folder/'assets/001.scene.json').read_text(encoding='utf8'))
            self.assertEqual(scene['issues'],[]);self.assertEqual(scene['html'].count('class="clm-smartart"'),2)
            self.assertIn('Diagram 1',scene['html']);self.assertIn('Diagram 2',scene['html']);self.assertIn('color:rgba(0,0,0,1.00000)',scene['html']);self.assertIn('rgba(204,204,204,1.00000)',scene['html'])
            self.assertIn('81-smartart-node-',scene['html']);self.assertIn('82-smartart-node-',scene['html']);self.assertIn('<pattern',scene['html'])
            package=build(p,folder,{})/'presentation';self.assertIn('href="assets/media/',(package/'index.html').read_text(encoding='utf8'))
            for resource in scene['resources']:self.assertTrue((package/'assets'/resource).is_file())
    def test_missing_layout_blocks_export(self):
        with tempfile.TemporaryDirectory() as folder:
            folder=Path(folder);source=folder/'deck.pptx';smartart_fixture(source,True)
            p={'id':'a'*32,'name':'Missing cache','mode':'native','warning':'',**inspect_pptx(source)};render_pptx(source,folder,p,lambda *_:None)
            self.assertTrue(any(i['code']=='smartart.layout' for s in p['slides'] for i in s['issues']))
            with self.assertRaises(ValueError):build(p,folder,{})

if __name__=='__main__':
    folder=ROOT/'tests/output/smartart';folder.mkdir(parents=True,exist_ok=True);source=folder/'deck.pptx';smartart_fixture(source)
    p={'id':'f'*32,'name':'SmartArt QA','mode':'native','warning':'',**inspect_pptx(source)};render_pptx(source,folder,p,lambda *_:None);print(build(p,folder,{}))
