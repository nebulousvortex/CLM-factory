"""Synthetic DrawingML cases, independent of the user's deck and shape IDs."""
import json
from pathlib import Path
import shutil
import sys
import unittest
import xml.etree.ElementTree as E
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from app.scene import Painter,U,flag
from app.converter import NS
from app.media import prepare_font

def xfrm(x=0,y=0,w=240,h=70,flip='',rot=0,group=False):
    return f'<a:xfrm {flip} rot="{rot*60000}"><a:off x="{x*U}" y="{y*U}"/><a:ext cx="{w*U}" cy="{h*U}"/>'+ (f'<a:chOff x="0" y="0"/><a:chExt cx="{w*U}" cy="{h*U}"/>' if group else '')+'</a:xfrm>'

def shape(identifier,x=0,y=0,flip='',rot=0):
    return f'''<p:sp><p:nvSpPr><p:cNvPr id="{identifier}" name="Fixture"/></p:nvSpPr><p:spPr>{xfrm(x,y,flip=flip,rot=rot)}<a:prstGeom prst="rightArrow"/><a:solidFill><a:srgbClr val="CEE4FF"/></a:solidFill></p:spPr><p:txBody><a:bodyPr lIns="95250" rIns="285750" tIns="0" bIns="0" anchor="ctr"/><a:p><a:pPr algn="r"/><a:r><a:rPr sz="1800"/><a:t>Readable ABC</a:t></a:r></a:p></p:txBody></p:sp>'''

def group(identifier,child,x=0,y=0,flip='',rot=0):
    return f'<p:grpSp><p:nvGrpSpPr><p:cNvPr id="{identifier}" name="Group"/></p:nvGrpSpPr><p:grpSpPr>{xfrm(x,y,w=300,h=140,flip=flip,rot=rot,group=True)}</p:grpSpPr>{child}</p:grpSp>'

def fixture():
    items=[];expect={}
    for i,(flip,angle) in enumerate([('',0),('flipH="1"',0),('flipV="1"',0),('flipH="1" flipV="1"',0),('flipH="true"',0),('flipH="true" flipV="false"',35)]):
        identifier=str(201+i);items.append(shape(identifier,40+(i%3)*350,40+(i//3)*190,flip,angle));expect[identifier]=angle
    items.append(group(300,shape(301,20,30,rot=20),40,450,'flipH="1"',30));expect['301']=10
    items.append(group(400,shape(401,20,30,'flipH="1"',20),390,450,'flipH="1"',30));expect['401']=10
    items.append(group(500,group(501,shape(502,20,30,'flipH="1"',10),flip='flipV="1"',rot=15),740,450,'flipH="1"',25));expect['502']=20
    for i,flip in enumerate(['','flipH="1"','flipV="true"']):
        items.append(f'<p:pic><p:nvPicPr><p:cNvPr id="{601+i}" name="Asymmetric image"/></p:nvPicPr><p:blipFill><a:blip r:embed="image"/></p:blipFill><p:spPr>{xfrm(40+i*350,720,flip=flip)}<a:prstGeom prst="rect"/></p:spPr></p:pic>')
    # A cell text body must also undo the frame's reflection, without losing autofit.
    items.append(f'''<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="701" name="Table"/></p:nvGraphicFramePr><p:xfrm flipH="true"><p:off x="{40*U}" y="{880*U}"/><p:ext cx="{240*U}" cy="{70*U}"/></p:xfrm><a:graphic><a:graphicData><a:tbl><a:tblGrid><a:gridCol w="{240*U}"/></a:tblGrid><a:tr h="{70*U}"><a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="1800"/><a:t>Table text</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>''');expect['701']=0
    tree=E.fromstring(f'<p:spTree xmlns:p="{NS["p"]}" xmlns:a="{NS["a"]}" xmlns:r="{NS["r"]}">'+''.join(items)+'</p:spTree>')
    class Media:
        def add(self,_):return {'file':'pattern.png','kind':'image'}
    painter=Painter(None,Media(),{'id':'fixture'},{});painter.color_map={}
    root=E.Element('div',{'class':'clm-scene','style':'width:1120px;height:1000px;'})
    painter.shapes(tree,root,{'image':{'target':'pattern.png','external':False}},[],None)
    return root,expect,painter

class ReflectionTests(unittest.TestCase):
    def test_boolean_tokens(self):
        for value in ['1','true']:self.assertTrue(flag(E.Element('x',{'flipH':value}),'flipH'))
        for value in ['0','false','']:self.assertFalse(flag(E.Element('x',{'flipH':value}),'flipH'))
    def test_text_planes_and_nested_parity(self):
        root,_,painter=fixture();self.assertEqual(painter.issues,[])
        obj=lambda id:root.find(f'.//*[@data-shape-id="{id}"]')
        self.assertIsNone(obj(201).find('.//*[@class="clm-text-plane"]'))
        for id,xy in [(202,(-1,1)),(203,(1,-1)),(204,(-1,-1)),(301,(-1,1)),(502,(1,-1))]:
            self.assertIn(f'scale({xy[0]},{xy[1]})',obj(id).find('.//*[@class="clm-text-plane"]').get('style'))
        self.assertIsNone(obj(401).find('.//*[@class="clm-text-plane"]'))
        self.assertIsNone(obj(602).find('.//*[@class="clm-text-plane"]'))
        self.assertIsNotNone(obj(701).find('.//*[@data-fit-cell="true"]'))

if __name__=='__main__':
    from PIL import Image
    folder=ROOT/'tests/output/reflections';prepare_font(folder);assets=folder/'assets'
    root,expect,painter=fixture();assert not painter.issues
    shutil.copy2(ROOT/'app/player/scene.css',assets/'scene.css')
    im=Image.new('RGB',(240,70),'red');im.paste('blue',(120,0,240,70));im.save(assets/'pattern.png')
    (assets/'index.html').write_text('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="scene.css"><style>body{margin:0}</style>'+E.tostring(root,encoding='unicode',method='html'),encoding='utf8')
    (folder/'expected.json').write_text(json.dumps(expect),encoding='utf8');print(folder)
