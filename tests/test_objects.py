import io
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
import xml.etree.ElementTree as E
import zipfile
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from app.converter import NS
from app.geometry import PRESETS,paths
from app.media import MediaStore
from app.scene import Painter
from app.timing import parse_timing

class ObjectTests(unittest.TestCase):
    def painter(self):
        p=Painter(None,None,{'id':'s99'},{});p.color_map={};return p
    def test_solid_color_and_alpha(self):
        p=self.painter();node=E.fromstring(f'<p xmlns:a="{NS["a"]}"><a:solidFill><a:srgbClr val="0077CF"><a:alpha val="50000"/></a:srgbClr></a:solidFill></p>')
        self.assertEqual(p.color(node),'rgba(0,119,207,0.50000)')
        self.assertEqual(p.fill(E.Element('svg'),node,None),'rgba(0,119,207,0.50000)')
    def test_all_preset_definitions(self):
        for shape in PRESETS:
            with self.subTest(shape=shape.tag):self.assertTrue(paths(E.Element('g',{'prst':shape.tag}),240,160)[0])
    def test_custom_cubic_geometry(self):
        geometry=E.fromstring(f'<a:custGeom xmlns:a="{NS["a"]}"><a:pathLst><a:path w="100" h="100"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:cubicBezTo><a:pt x="0" y="100"/><a:pt x="100" y="100"/><a:pt x="100" y="0"/></a:cubicBezTo></a:path></a:pathLst></a:custGeom>')
        self.assertIn('C0.00000,200.00000 300.00000,200.00000 300.00000,0.00000',paths(geometry,300,200)[0][0]['d'])
    def test_timing_target_delay_and_click(self):
        doc=E.fromstring(f'''<p:sld xmlns:p="{NS['p']}"><p:timing><p:tnLst><p:par><p:cTn id="1" nodeType="tmRoot"><p:childTnLst><p:par><p:cTn id="2"><p:stCondLst><p:cond delay="240"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="3" presetClass="entr" nodeType="withEffect"><p:childTnLst><p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn dur="600"/><p:tgtEl><p:spTgt spid="97"><p:txEl><p:pRg st="1" end="2"/></p:txEl></p:spTgt></p:tgtEl></p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par><p:par><p:cTn id="4" presetClass="emph" nodeType="clickEffect"><p:childTnLst><p:animRot by="5400000"><p:cBhvr><p:cTn dur="300"/><p:tgtEl><p:spTgt spid="98"/></p:tgtEl></p:cBhvr></p:animRot></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing></p:sld>''')
        timeline=parse_timing(doc);a,b=timeline['animations']
        self.assertEqual((a['target'],a['start'],a['duration'],a['paragraphs']),('97',240,600,[1,2]))
        self.assertEqual((b['kind'],b['step'],b['attributes']['by']),('animRot',1,'5400000'))
    def test_table_uses_row_heights_instead_of_stale_frame_extent(self):
        p=self.painter();table=E.fromstring(f'<a:tbl xmlns:a="{NS["a"]}"><a:tblGrid><a:gridCol w="952500"/></a:tblGrid><a:tr h="190500"><a:tc><a:tcPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:tcPr></a:tc></a:tr></a:tbl>')
        parent=E.Element('div');p.table(table,parent,100,400,None)
        self.assertEqual(parent.get('data-h'),'20.0')
        self.assertIn('scale(1.0,1)',parent[0].get('style'))
    def test_media_dedup_and_animated_transparency(self):
        if not shutil.which('ffmpeg'):self.skipTest('FFmpeg not installed')
        from PIL import Image,ImageDraw
        with tempfile.TemporaryDirectory() as folder:
            folder=Path(folder);stream=io.BytesIO();frames=[]
            for x in (3,13,23):
                image=Image.new('RGBA',(48,48));ImageDraw.Draw(image).rectangle((x,4,x+12,30),fill='red');frames.append(image)
            frames[0].save(stream,format='GIF',save_all=True,append_images=frames[1:],duration=100,loop=0,disposal=2)
            archive=folder/'a.zip'
            with zipfile.ZipFile(archive,'w') as z:z.writestr('a.gif',stream.getvalue());z.writestr('b.gif',stream.getvalue())
            with zipfile.ZipFile(archive) as z:
                store=MediaStore(folder,z);a=store.add('a.gif');b=store.add('b.gif');report=store.finish()
            self.assertEqual(a['file'],b['file']);self.assertEqual(len(report['files']),1);self.assertEqual(a['kind'],'animated-image')
            with Image.open(folder/'assets'/a['file']) as image:
                self.assertTrue(image.is_animated);self.assertLess(image.convert('RGBA').getchannel('A').getextrema()[0],255)

if __name__=='__main__':unittest.main()
