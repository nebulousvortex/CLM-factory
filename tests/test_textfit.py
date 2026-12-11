import json
from pathlib import Path
import shutil
import sys
import unittest
import xml.etree.ElementTree as E
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from app.converter import NS
from app.scene import Painter,U,prepare_font
from app.smartart import DSP,text_clearance

def fixture():
    def shape(id,x,y,w,h,text,body='<a:spAutoFit/>',extra=''):
        return f'<p:sp {extra}><p:nvSpPr><p:cNvPr id="{id}"/></p:nvSpPr><p:spPr><a:xfrm><a:off x="{x*U}" y="{y*U}"/><a:ext cx="{w*U}" cy="{h*U}"/></a:xfrm><a:prstGeom prst="rect"/><a:noFill/></p:spPr><p:txBody><a:bodyPr>{body}</a:bodyPr><a:p><a:r><a:rPr sz="2400"/><a:t>{text}</a:t></a:r></a:p></p:txBody></p:sp>'
    items=[shape('title',20,20,500,50,'A wider replacement font heading'),shape('label',20,120,200,100,'Several words in a narrow label above decoration','<a:noAutofit/>','data-text-safe-bottom="35"'),shape('explicit',300,120,100,40,'Deliberate overflow preserved','<a:noAutofit/>'),shape('stable',20,280,450,100,'Fits without any change')]
    tree=E.fromstring(f'<p:spTree xmlns:p="{NS["p"]}" xmlns:a="{NS["a"]}">'+''.join(items)+'</p:spTree>')
    tree.append(E.fromstring(f'<p:graphicFrame xmlns:p="{NS["p"]}" xmlns:a="{NS["a"]}" xmlns:r="{NS["r"]}"><p:nvGraphicFramePr><p:cNvPr id="logo"/></p:nvGraphicFramePr><p:xfrm><a:off x="{480*U}" y="{20*U}"/><a:ext cx="{70*U}" cy="{50*U}"/></p:xfrm><a:graphic><a:graphicData><p:oleObj><p:pic><p:nvPicPr><p:cNvPr id="1"/></p:nvPicPr><p:blipFill><a:blip r:embed="image"/></p:blipFill><p:spPr/></p:pic></p:oleObj></a:graphicData></a:graphic></p:graphicFrame>'))
    root=E.Element('div',{'class':'clm-scene','style':'width:800px;height:480px;'})
    class Media:
        def add(self,_):return {'file':'logo.png','kind':'image'}
    p=Painter(None,Media(),{'id':'independent'},{});p.color_map={};p.shapes(tree,root,{'image':{'target':'logo.png','external':False}},[],None)
    return root

class TextFitTests(unittest.TestCase):
    def test_auto_fit_is_explicit_and_no_autofit_survives(self):
        root=fixture()
        text=lambda id:root.find(f'.//*[@data-shape-id="{id}"]/div[@class="clm-text"]')
        self.assertEqual(text('title').get('data-fit-text'),'frame')
        self.assertEqual(float(text('title').get('data-safe-right')),40)
        self.assertIsNone(text('explicit').get('data-fit-text'))
        self.assertEqual(text('label').get('data-safe-bottom'),'35.0')

    def test_smartart_reserves_small_foreground_but_not_background(self):
        def sp(x,y,w,h,body='',paint='<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>'):
            return f'<dsp:sp><dsp:spPr><a:xfrm><a:off x="{x*U}" y="{y*U}"/><a:ext cx="{w*U}" cy="{h*U}"/></a:xfrm>{paint}</dsp:spPr>{body}</dsp:sp>'
        label='<dsp:txBody><a:bodyPr anchor="b"/></dsp:txBody>'
        tree=E.fromstring(f'<tree xmlns:dsp="{DSP}" xmlns:a="{NS["a"]}">'+sp(0,0,200,100,label,'<a:noFill/>')+sp(80,20,30,30)+sp(0,0,200,100)+'</tree>')
        text_clearance(tree)
        self.assertEqual(float(tree[0].get('data-text-safe-top')),50)
        self.assertIsNone(tree[0].get('data-text-safe-bottom'))

if __name__=='__main__':
    from PIL import Image
    folder=ROOT/'tests/output/textfit';prepare_font(folder);assets=folder/'assets';root=fixture()
    Image.new('RGB',(70,50),'red').save(assets/'logo.png')
    for name in ['scene.css','scene-runtime.js']:shutil.copy2(ROOT/'app/player'/name,assets/name)
    (assets/'index.html').write_text('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="scene.css">'+E.tostring(root,encoding='unicode',method='html')+'<script src="scene-runtime.js"></script><script>document.fonts.ready.then(()=>CLMScene.activate(document.querySelector(".clm-scene"),{animations:[]},true))</script>',encoding='utf8')
    print(folder)
