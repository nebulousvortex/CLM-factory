import json
from pathlib import Path
import sys
import tempfile
import unittest
import zipfile
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from app.converter import inspect_pptx,build
from app.native import render_pptx
from make_fixture import make_fixture

def general_fixture(path):
    make_fixture(path)
    with zipfile.ZipFile(path) as z:files={n:z.read(n) for n in z.namelist()}
    files['ppt/presentation.xml']=files['ppt/presentation.xml'].replace(b'12192000',b'9144000')
    p='http://schemas.openxmlformats.org/presentationml/2006/main';a='http://schemas.openxmlformats.org/drawingml/2006/main'
    def behavior(kind,target,body='',attrs='',paragraph=''):
        return f'<p:{kind} {attrs}><p:cBhvr><p:cTn dur="400"/><p:tgtEl><p:spTgt spid="{target}">{paragraph}</p:spTgt></p:tgtEl></p:cBhvr>{body}</p:{kind}>'
    def effect(id,delay,behavior,kind='entr',node='withEffect'):
        return f'<p:par><p:cTn id="{id}" presetClass="{kind}" nodeType="{node}"><p:stCondLst><p:cond delay="{delay}"/></p:stCondLst><p:childTnLst>{behavior}</p:childTnLst></p:cTn></p:par>'
    timeline=effect(10,500,behavior('animEffect',71,attrs='transition="in" filter="fade"',paragraph='<p:txEl><p:pRg st="1" end="1"/></p:txEl>'))
    timeline+=effect(20,1100,behavior('animMotion',72,attrs='path="M 0 0 C .05 .1 .15 .1 .2 0 E"'),'emph')
    timeline+=effect(30,0,behavior('animRot',72,attrs='by="5400000"'),'emph','clickEffect')
    slide=f'''<p:sld xmlns:p="{p}" xmlns:a="{a}"><p:cSld><p:spTree><p:grpSp><p:nvGrpSpPr><p:cNvPr id="70" name="Nested units"/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="914400" y="914400"/><a:ext cx="4572000" cy="3429000"/><a:chOff x="1000" y="2000"/><a:chExt cx="10000" cy="10000"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id="71" name="Rich text"/></p:nvSpPr><p:spPr><a:xfrm><a:off x="1000" y="2000"/><a:ext cx="8000" cy="6000"/></a:xfrm><a:prstGeom prst="rect"/><a:noFill/></p:spPr><p:txBody><a:bodyPr lIns="0" rIns="0" tIns="0" bIns="0"/><a:p><a:r><a:rPr sz="1600"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:rPr><a:t>Red text</a:t></a:r><a:br/><a:r><a:rPr sz="1800" b="1"><a:solidFill><a:srgbClr val="0000FF"/></a:solidFill></a:rPr><a:t>Blue text</a:t></a:r></a:p><a:p><a:r><a:rPr sz="2000"/><a:t>Delayed appearance</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id="72" name="Move and rotate"/></p:nvSpPr><p:spPr><a:xfrm><a:off x="6000" y="8500"/><a:ext cx="2000" cy="2000"/></a:xfrm><a:prstGeom prst="ellipse"/><a:solidFill><a:srgbClr val="239D89"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="003A70"/></a:solidFill></a:ln></p:spPr></p:sp></p:grpSp></p:spTree></p:cSld><p:timing><p:tnLst><p:par><p:cTn id="1" nodeType="tmRoot"><p:childTnLst>{timeline}</p:childTnLst></p:cTn></p:par></p:tnLst></p:timing></p:sld>'''
    files['ppt/slides/slide1.xml']=slide.encode()
    with zipfile.ZipFile(path,'w') as z:
        for name,data in files.items():z.writestr(name,data)

class GeneralDeckTests(unittest.TestCase):
    def test_different_ratio_rich_text_nested_groups_and_motion(self):
        with tempfile.TemporaryDirectory() as folder:
            folder=Path(folder);source=folder/'general.pptx';general_fixture(source)
            p={'id':'b'*32,'mode':'native','name':'General','warning':'',**inspect_pptx(source)}
            render_pptx(source,folder,p,lambda *_:None)
            scene=json.loads((folder/'assets/001.scene.json').read_text(encoding='utf-8'))
            self.assertEqual((scene['width'],scene['height']),(960,720))
            self.assertEqual(scene['issues'],[])
            self.assertIn('<br>',scene['html']);self.assertIn('rgba(255,0,0,1.00000)',scene['html']);self.assertIn('width:384.0px',scene['html'])
            self.assertEqual(scene['timeline']['clickSteps'],1)
            self.assertEqual(scene['timeline']['animations'][0]['paragraphs'],[1,1])
            self.assertEqual(scene['timeline']['animations'][1]['path'],'M 0 0 C .05 .1 .15 .1 .2 0 E')
            self.assertTrue((build(p,folder,{})/'presentation.zip').is_file())

if __name__=='__main__':
    folder=ROOT/'tests/output/general';folder.mkdir(parents=True,exist_ok=True);source=folder/'general.pptx';general_fixture(source)
    p={'id':'b'*32,'mode':'native','name':'General motion test','warning':'',**inspect_pptx(source)}
    render_pptx(source,folder,p,lambda *_:None);print(build(p,folder,{}))
