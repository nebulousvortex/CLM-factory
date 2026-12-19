"""DrawingML -> object-preserving HTML/SVG. Shared implementation for every deck."""
from __future__ import annotations
import colorsys
import copy
import html
import json
import math
import posixpath
from pathlib import Path
import shutil
import uuid
import xml.etree.ElementTree as E
import zipfile
from .converter import NS, ROOT
from .catalog import object_catalog
from .geometry import paths
from .media import MediaStore, prepare_font
from .timing import parse_timing

U=9525;R=NS['r']
def local(n):return n.tag.split('}')[-1]
def num(n,k,d=0):
    try:return float(n.get(k,d)) if n is not None else d
    except ValueError:return d
def f(n,path):return n.find(path,NS) if n is not None else None
def first(*items):return next((x for x in items if x is not None),None)

def flag(node,key):return node is not None and node.get(key) in ('1','true')

def alternate_branch(node):
    supported={'sp','grpSp','pic','cxnSp','graphicFrame'}
    def usable(branch):
        return len(branch)>0 and all(local(child) in supported or local(child)=='AlternateContent' and alternate_branch(child) is not None for child in branch)
    return next((branch for branch in node if local(branch)=='Choice' and usable(branch)),next((branch for branch in node if local(branch)=='Fallback' and usable(branch)),None))
def el(parent,name,attrs=None,text=None):
    n=E.SubElement(parent,name,{k:str(v) for k,v in (attrs or {}).items()});n.text=text;return n
def relationships(z,source):
    filename=posixpath.join(posixpath.dirname(source),'_rels',posixpath.basename(source)+'.rels')
    if filename not in z.namelist():return {}
    result={}
    for r in E.fromstring(z.read(filename)):
        target=r.get('Target','');external=r.get('TargetMode')=='External'
        result[r.get('Id')]={'target':target if external else posixpath.normpath(posixpath.join(posixpath.dirname(source),target)).lstrip('/'),'external':external,'type':r.get('Type','').split('/')[-1]}
    return result

class Painter:
    def __init__(self,z,media,slide,project):
        self.z=z;self.media=media;self.slide=slide;self.project=project;self.issues=[];self.resources=set();self.serial=0;self.theme={};self.format=None;self.scope=slide['id']
        self.objects = {}
    def issue(self,code,detail,severity='error'):
        item={'code':code,'detail':detail,'severity':severity}
        if item not in self.issues:self.issues.append(item)
    def theme_load(self,path):
        if not path or path not in self.z.namelist():return
        theme=E.fromstring(self.z.read(path));self.format=f(theme,'a:themeElements/a:fmtScheme')
        for color in theme.findall('.//a:clrScheme/*',NS):
            n=next(iter(color),None)
            if n is not None:self.theme[local(color)]=n.get('val') if local(n)=='srgbClr' else n.get('lastClr','000000')
    def color(self,node,default='#000000',ph=None):
        if node is None:return default
        colors=('srgbClr','schemeClr','sysClr','prstClr','scrgbClr')
        n=next((c for c in node if local(c) in colors),None)
        if n is None:
            fill=f(node,'a:solidFill')
            n=next((c for c in fill if local(c) in colors),None) if fill is not None else None
        if n is None:return default
        kind=local(n);value=n.get('val','')
        if kind=='schemeClr':value=ph.lstrip('#') if value=='phClr' and ph and ph.startswith('#') else self.theme.get(self.color_map.get(value,value),'000000')
        elif kind=='sysClr':value=n.get('lastClr','000000')
        elif kind=='prstClr':
            from PIL import ImageColor
            try:value=''.join(f'{v:02x}' for v in ImageColor.getrgb(value))
            except ValueError:value='000000'
        elif kind=='scrgbClr':value=''.join(f'{round(num(n,k)/100000*255):02x}' for k in ('r','g','b'))
        if len(value)!=6:return default
        try:r,g,b=[int(value[i:i+2],16)/255 for i in (0,2,4)]
        except ValueError:return default
        alpha=1
        for t in n:
            key=local(t);v=num(t,'val')/100000
            if key=='alpha':alpha=v
            elif key=='alphaMod':alpha*=v
            elif key=='alphaOff':alpha+=v
            elif key=='tint':r,g,b=[x+(1-x)*v for x in (r,g,b)]
            elif key=='shade':r,g,b=[x*v for x in (r,g,b)]
            elif key in ('lumMod','lumOff','satMod','satOff'):
                hue,l,s=colorsys.rgb_to_hls(r,g,b)
                if key=='lumMod':l*=v
                elif key=='lumOff':l+=v
                elif key=='satMod':s*=v
                else:s+=v
                r,g,b=colorsys.hls_to_rgb(hue,max(0,min(l,1)),max(0,min(s,1)))
        return f'rgba({round(r*255)},{round(g*255)},{round(b*255)},{max(0,min(alpha,1)):.5f})'
    def placeholders(self,shape,layers):
        ph=f(shape,'.//p:ph');result=[]
        if ph is None:return result
        for layer in reversed(layers):
            candidates=[s for s in layer.findall('p:cSld/p:spTree/p:sp',NS) if f(s,'.//p:ph') is not None and (f(s,'.//p:ph').get('idx','0')==ph.get('idx','0') or f(s,'.//p:ph').get('type','body')==ph.get('type','body'))]
            candidates.sort(key=lambda s:f(s,'.//p:ph').get('idx','0')!=ph.get('idx','0'))
            if candidates:result.append(candidates[0])
        return result
    def fill(self,parent,props,style):
        paint=next((c for c in props if local(c) in ('solidFill','noFill','gradFill','blipFill','pattFill','grpFill')),None) if props is not None else None
        ref=f(style,'a:fillRef');ph=self.color(ref) if ref is not None else None
        if paint is None and ref is not None:
            fills=f(self.format,'a:fillStyleLst');idx=int(num(ref,'idx'))-1
            if fills is not None and 0<=idx<len(fills):paint=fills[idx]
        if paint is None or local(paint)=='noFill':return 'none'
        if local(paint)=='solidFill':
            wrapper=E.Element('wrapper');wrapper.append(copy.deepcopy(paint));return self.color(wrapper,ph=ph)
        if local(paint)=='blipFill':
            blip=f(paint,'a:blip');rel=getattr(self,'current_rels',{}).get(blip.get('{'+R+'}embed')) if blip is not None else None
            if not rel or rel['external']:self.issue('fill.image','Отсутствующая или внешняя картинка заливки');return 'none'
            try:media=self.media.add(rel['target'])
            except Exception as error:self.issue('media.convert',str(error));return 'none'
            if media['kind']=='video' or f(paint,'a:tile') is not None:
                self.issue('fill.image-layout','Видео или мозаичная заливка фигуры пока не поддерживается');return 'none'
            self.resources.add(media['file']);self.serial+=1;identifier=f'{self.scope}-picture-fill-{self.serial}'
            pattern=el(el(parent,'defs'),'pattern',{'id':identifier,'width':1,'height':1,'patternUnits':'objectBoundingBox','patternContentUnits':'objectBoundingBox'})
            crop=f(paint,'a:srcRect');l,t,r,b=[num(crop,k)/100000 for k in ('l','t','r','b')];iw,ih=1/max(1-l-r,.0001),1/max(1-t-b,.0001)
            el(pattern,'image',{'href':media['file'],'x':-l*iw,'y':-t*ih,'width':iw,'height':ih,'preserveAspectRatio':'none'})
            return 'url(#'+identifier+')'
        if local(paint)=='pattFill':
            if paint.get('prst') not in ('wdUpDiag','ltUpDiag','dkUpDiag'):self.issue('fill.pattern','Узор заливки адаптирован: '+str(paint.get('prst')),'warning')
            self.serial+=1;identifier=f'{self.scope}-pattern-{self.serial}';pattern=el(el(parent,'defs'),'pattern',{'id':identifier,'patternUnits':'userSpaceOnUse','width':6,'height':6})
            el(pattern,'rect',{'width':6,'height':6,'fill':self.color(f(paint,'a:bgClr'),'white')})
            el(pattern,'path',{'d':'M -1 1 L 1 -1 M 0 6 L 6 0 M 5 7 L 7 5','stroke':self.color(f(paint,'a:fgClr'),'#888'),'stroke-width':1})
            return 'url(#'+identifier+')'
        if local(paint)=='gradFill':
            self.serial+=1;identifier=f'{self.scope}-gradient-{self.serial}';defs=el(parent,'defs');linear=f(paint,'a:lin');radial=f(paint,'a:path')
            if radial is not None:gradient=el(defs,'radialGradient',{'id':identifier})
            else:
                angle=num(linear,'ang')/60000*math.pi/180;dx,dy=math.cos(angle)/2,math.sin(angle)/2
                gradient=el(defs,'linearGradient',{'id':identifier,'x1':.5-dx,'y1':.5-dy,'x2':.5+dx,'y2':.5+dy})
            for stop in paint.findall('a:gsLst/a:gs',NS):el(gradient,'stop',{'offset':num(stop,'pos')/100000,'stop-color':self.color(stop,ph=ph)})
            return 'url(#'+identifier+')'
        self.issue('fill.'+local(paint),'Не поддержана заливка '+local(paint));return 'none'
    def text(self,shape,defaults,parent,master,sx=1,sy=1):
        body=f(shape,'p:txBody')
        if body is None:return
        inherited=[f(s,'p:txBody') for s in defaults];bodypr=E.Element('bodyPr')
        for b in list(reversed(inherited))+[body]:
            n=f(b,'a:bodyPr')
            if n is not None:bodypr.attrib.update(n.attrib)
        norm=f(body,'a:bodyPr/a:normAutofit');scale=num(norm,'fontScale',100000)/100000
        padding=[num(bodypr,k,d)/U for k,d in [('tIns',45720),('rIns',91440),('bIns',45720),('lIns',91440)]]
        style='padding:'+' '.join(f'{v}px' for v in padding)+';justify-content:'+{'t':'flex-start','ctr':'center','b':'flex-end','just':'space-between','dist':'space-around'}.get(bodypr.get('anchor'),'flex-start')+';'
        if bodypr.get('wrap')=='none':style+='white-space:pre;'
        if bodypr.get('vert') in ('vert','vert270','eaVert'):style+='writing-mode:vertical-rl;'+('transform:rotate(180deg);' if bodypr.get('vert')=='vert270' else '')
        if abs(sx-1)>.00001 or abs(sy-1)>.00001:
            style+=f'width:{num(parent,"data-w")*abs(sx)}px;height:{num(parent,"data-h")*abs(sy)}px;transform:scale({1/max(abs(sx),.00001)},{1/max(abs(sy),.00001)});transform-origin:0 0;'
        # DrawingML flips a shape's geometry, not the glyphs in its text body.
        # Undo the accumulated shape/group reflections in a separate plane so
        # animations, paragraph transforms, padding and writing-mode still work.
        fx,fy=num(parent,'data-text-flip-x',1),num(parent,'data-text-flip-y',1)
        textparent=parent
        if fx!=1 or fy!=1:
            textparent=el(parent,'div',{'class':'clm-text-plane','style':f'position:absolute;inset:0;transform:scale({fx:g},{fy:g});transform-origin:50% 50%;'})
        text=el(textparent,'div',{'class':'clm-text','style':style})
        # Keep the authored box when substituting fonts. Shape-auto-fit cannot
        # expand into neighbouring objects in the fixed slide coordinate space.
        autofit=next((local(n) for n in bodypr if local(n) in ('noAutofit','normAutofit','spAutoFit')),None)
        direct_bodypr=f(body,'a:bodyPr')
        if direct_bodypr is not None:
            autofit=next((local(n) for n in direct_bodypr if local(n) in ('noAutofit','normAutofit','spAutoFit')),autofit)
        if autofit!='noAutofit':text.set('data-fit-text','frame')
        for edge in ('top','bottom','left','right'):
            if shape.get('data-text-safe-'+edge):
                factor=abs(sy) if edge in ('top','bottom') else abs(sx)
                text.set('data-safe-'+edge,str(float(shape.get('data-text-safe-'+edge))*factor));text.set('data-fit-text','frame')
        ph=f(shape,'.//p:ph');texttype='titleStyle' if ph is not None and ph.get('type') in ('title','ctrTitle') else 'bodyStyle' if ph is not None else 'otherStyle'
        for index,para in enumerate(body.findall('a:p',NS)):
            directp=f(para,'a:pPr');level=int(num(directp,'lvl'))+1;ppr=E.Element('pPr')
            sources=[f(master,f'p:txStyles/p:{texttype}/a:lvl{level}pPr')]
            for b in reversed(inherited):sources.extend([f(b,'a:lstStyle/a:defPPr'),f(b,f'a:lstStyle/a:lvl{level}pPr')])
            sources.extend([f(body,'a:lstStyle/a:defPPr'),f(body,f'a:lstStyle/a:lvl{level}pPr'),directp])
            for n in sources:
                if n is None:continue
                ppr.attrib.update(n.attrib)
                for c in n:
                    old=next((o for o in ppr if o.tag==c.tag),None)
                    if old is not None:ppr.remove(old)
                    ppr.append(copy.deepcopy(c))
            defr=f(ppr,'a:defRPr');base_size=num(defr,'sz',1800)/100*96/72*scale
            # CSS's paragraph strut must follow the visible run sizes. Keeping
            # an inherited 18pt strut around 12pt runs adds space to every line
            # and moves vertically centred multi-paragraph text off its frame.
            run_sizes=[num(r,'sz') for r in para.findall('a:r/a:rPr',NS)+para.findall('a:fld/a:rPr',NS) if r.get('sz')]
            end_properties=f(para,'a:endParaRPr')
            if end_properties is not None and end_properties.get('sz'):run_sizes.append(num(end_properties,'sz'))
            if run_sizes:base_size=max(run_sizes)/100*96/72*scale
            pstyle='text-align:'+{'ctr':'center','r':'right','just':'justify','dist':'justify'}.get(ppr.get('algn'),'left')+f';font-size:{base_size}px;'
            line,points=f(ppr,'a:lnSpc/a:spcPct'),f(ppr,'a:lnSpc/a:spcPts')
            # DrawingML percentage spacing uses the font's normal line box
            # (120% of em), whereas CSS numeric line-height multiplies em.
            pstyle+=f'line-height:{num(line,"val",100000)/100000*1.2};' if line is not None else f'line-height:{num(points,"val")/100*96/72}px;' if points is not None else 'line-height:1.1;'
            for key,css in [('spcBef','margin-top'),('spcAft','margin-bottom')]:
                spacing,pct=f(ppr,f'a:{key}/a:spcPts'),f(ppr,f'a:{key}/a:spcPct');pstyle+=f'{css}:{num(spacing,"val")/100*96/72 if spacing is not None else num(pct,"val")/100000*base_size}px;'
            pstyle+=f'padding-left:{num(ppr,"marL")/U}px;padding-right:{num(ppr,"marR")/U}px;text-indent:{num(ppr,"indent")/U}px;'
            p=el(text,'p',{'data-paragraph':index,'style':pstyle});bullet=f(ppr,'a:buChar')
            if bullet is not None:el(p,'span',{'class':'clm-bullet'},bullet.get('char','•')+' ')
            for run in para:
                kind=local(run)
                if kind=='br':el(p,'br');continue
                if kind not in ('r','fld'):continue
                rp=E.Element('rPr')
                for n in (defr,f(run,'a:rPr')):
                    if n is None:continue
                    rp.attrib.update(n.attrib)
                    for c in n:
                        old=next((o for o in rp if o.tag==c.tag),None)
                        if old is not None:rp.remove(old)
                        rp.append(copy.deepcopy(c))
                size=num(rp,'sz',base_size/max(scale,.001)*100*72/96)/100*96/72*scale
                ink=self.color(f(run,'a:rPr'),None) or self.color(f(shape,'p:style/a:fontRef'),None) or self.color(rp,'#000000')
                latin=f(rp,'a:latin');face=latin.get('typeface','').lower() if latin is not None else ''
                bold=rp.get('b')=='1' or any(word in face for word in ('bold','black','heavy','demi'))
                italic=rp.get('i')=='1' or any(word in face for word in ('italic','oblique'))
                style=f'font-size:{size}px;font-weight:{700 if bold else 400};font-style:{"italic" if italic else "normal"};color:{ink};'
                if rp.get('u') not in (None,'none'):style+='text-decoration:underline;'
                if rp.get('strike') not in (None,'noStrike'):style+='text-decoration:line-through;'
                if rp.get('baseline'):style+=f'vertical-align:{num(rp,"baseline")/1000}%;'
                if rp.get('spc'):style+=f'letter-spacing:{num(rp,"spc")/100*96/72}px;'
                if rp.get('cap')=='all':style+='text-transform:uppercase;'
                attrs={'style':style};link=f(rp,'a:hlinkClick')
                if link is not None:
                    rel=self.current_rels.get(link.get('{'+R+'}id'))
                    if rel and not rel['external'] and rel['type']=='slide':attrs['data-slide-source']=rel['target']
                    elif rel and rel['external'] and rel['target'].startswith(('https://','http://','mailto:')):attrs['data-external-link']=rel['target']
                el(p,'span',attrs,run.findtext('a:t','',NS))
            if not len(p):el(p,'br')
        if not flag(bodypr,'spcFirstLastPara') and bodypr.get('spcFirstLastPara') is not None and len(text):
            text[0].set('style',text[0].get('style')+'margin-top:0;')
            text[-1].set('style',text[-1].get('style')+'margin-bottom:0;')
    def shapes(self,tree,parent,rels,layers,master,scope='',sx=1,sy=1,ox=0,oy=0,text_flip_x=1,text_flip_y=1):
        if tree is None:return
        # A replacement font can fill an oversized text frame up to a logo
        # whose edge intersects it. Reserve only shallow side intrusions from
        # separate pictures; full backgrounds remain authored backgrounds.
        def bounds(node):
            xf=first(f(node,'p:spPr/a:xfrm'),f(node,'p:xfrm'))
            if xf is None or num(xf,'rot') or flag(xf,'flipH') or flag(xf,'flipV'):return None
            off,ext=first(f(xf,'a:off'),f(xf,'p:off')),first(f(xf,'a:ext'),f(xf,'p:ext'))
            return num(off,'x')/U,num(off,'y')/U,num(ext,'cx')/U,num(ext,'cy')/U
        def picture(n):return local(n)=='pic' or local(n)=='graphicFrame' and f(n,'.//p:oleObj/p:pic') is not None
        pictures=[bounds(n) for n in tree if picture(n)]
        if layers and getattr(self,'master_shapes_visible',True):
            for layer in layers:
                layer_tree=f(layer,'p:cSld/p:spTree')
                if layer_tree is not None:pictures.extend(bounds(n) for n in layer_tree if picture(n))
        for node in tree:
            if local(node)!='sp' or f(node,'p:txBody') is None:continue
            box=bounds(node)
            if box is None:continue
            x,y,w,h=box
            if min(w,h)<=0:continue
            for picture in pictures:
                if picture is None:continue
                a,b,c,d=picture
                if min(y+h,b+d)-max(y,b)<min(h,d)*.6:continue
                if x+w*.75<a<x+w and a+c>=x+w:
                    node.set('data-text-safe-right',str(max(float(node.get('data-text-safe-right','0')),x+w-a)))
                elif a<=x<a+c<x+w*.25:
                    node.set('data-text-safe-left',str(max(float(node.get('data-text-safe-left','0')),a+c-x)))
        self.current_rels=rels
        for shape in tree:
            self.current_rels=rels
            kind=local(shape)
            if kind in ('nvGrpSpPr','grpSpPr','extLst'):continue
            if kind=='AlternateContent':
                branch=alternate_branch(shape)
                if branch is None:self.issue('object.alternate-content','Нет поддерживаемого представления объекта и резервной картинки.')
                else:self.shapes(branch,parent,rels,layers,master,scope,sx,sy,ox,oy,text_flip_x,text_flip_y)
                continue
            defaults=self.placeholders(shape,layers)
            props=first(f(shape,'p:grpSpPr') if kind=='grpSp' else f(shape,'p:spPr'),f(shape,'p:xfrm'))
            xf=first(f(props,'a:xfrm'),props if props is not None and local(props)=='xfrm' else None,*(f(s,'p:spPr/a:xfrm') for s in defaults))
            if xf is None:self.issue('object.transform','Не определены координаты '+kind);continue
            off,ext=first(f(xf,'a:off'),f(xf,'p:off')),first(f(xf,'a:ext'),f(xf,'p:ext'))
            x,y=(num(off,'x')/U-ox)*sx,(num(off,'y')/U-oy)*sy;w,h=num(ext,'cx')/U*abs(sx),num(ext,'cy')/U*abs(sy)
            nv=f(shape,'.//p:cNvPr');identifier=scope+(nv.get('id') if nv is not None else str(self.serial));self.serial+=1
            position=el(parent,'div',{'class':'clm-position','style':f'left:{x}px;top:{y}px;width:{w}px;height:{h}px;transform:rotate({num(xf,"rot")/60000}deg);'})
            flip_x,flip_y=(-1 if flag(xf,'flipH') else 1),(-1 if flag(xf,'flipV') else 1)
            fx,fy=text_flip_x*flip_x,text_flip_y*flip_y
            mirror=el(position,'div',{'class':'clm-mirror','style':f'transform:scale({flip_x},{flip_y});'})
            obj=el(mirror,'div',{'class':'clm-object','data-shape-id':identifier,'data-x':x,'data-y':y,'data-w':w,'data-h':h,'data-scale-x':1,'data-scale-y':1})
            info = {'kind': {'sp': 'shape', 'grpSp': 'group', 'pic': 'image', 'cxnSp': 'connector',
                             'graphicFrame': 'graphicFrame'}.get(kind, kind)}
            if nv is not None:
                info.update(name=nv.get('name', ''), description=nv.get('descr', ''))
            self.objects[obj] = (info, math.radians(num(xf, 'rot') / 60000), flip_x, flip_y, h)
            if fx!=1:obj.set('data-text-flip-x',str(fx))
            if fy!=1:obj.set('data-text-flip-y',str(fy))
            if kind=='grpSp':
                co,ce=f(xf,'a:chOff'),f(xf,'a:chExt');gsx=w/max(num(ce,'cx')/U,.00001);gsy=h/max(num(ce,'cy')/U,.00001)
                child=el(obj,'div',{'class':'clm-group-space'})
                self.shapes(shape,child,rels,layers,master,scope,gsx,gsy,num(co,'x')/U,num(co,'y')/U,fx,fy);continue
            if kind=='graphicFrame':
                ole=next((n for n in shape.iter() if local(n)=='oleObj' and f(n,'p:pic') is not None),None)
                if ole is not None:
                    info['kind'] = 'olePreview'
                    obj.set('data-ole-preview','true')
                    # Only render the stored preview; never activate/read the
                    # embedded OLE document, macros, or an external application.
                    picture=copy.deepcopy(f(ole,'p:pic'));preview_xf=f(picture,'p:spPr/a:xfrm')
                    if preview_xf is None:
                        props=f(picture,'p:spPr')
                        if props is None:props=E.SubElement(picture,'{'+NS['p']+'}spPr')
                        preview_xf=E.SubElement(props,'{'+NS['a']+'}xfrm')
                    preview_xf.clear();E.SubElement(preview_xf,'{'+NS['a']+'}off',{'x':'0','y':'0'});E.SubElement(preview_xf,'{'+NS['a']+'}ext',{'cx':str(round(w/max(abs(sx),.00001)*U)),'cy':str(round(h/max(abs(sy),.00001)*U))})
                    preview=E.Element('tree');preview.append(picture);self.shapes(preview,obj,rels,[],master,identifier+'-ole-',abs(sx),abs(sy),0,0,fx,fy);continue
                table=f(shape,'.//a:tbl')
                if table is not None:
                    info['kind'] = 'table'
                    self.table(table,obj,w,h,master);continue
                chartnode=next((n for n in shape.iter() if local(n)=='chart'),None)
                if chartnode is not None:
                    rel=rels.get(chartnode.get('{'+R+'}id'))
                    if rel and not rel['external']:
                        info['kind'] = 'chart'
                        from .charts import chart
                        chart(self,obj,E.fromstring(self.z.read(rel['target'])),w,h);continue
                diagram=next((n for n in shape.iter() if n.tag=='{http://schemas.openxmlformats.org/drawingml/2006/diagram}relIds'),None)
                if diagram is not None:
                    from .smartart import cached_drawing
                    try:
                        source,tree,drawing_rels=cached_drawing(self.z,shape,rels)
                        stack=getattr(self,'smartart_stack',set())
                        if source in stack or len(stack)>=8:raise ValueError('Циклическая или слишком глубокая схема SmartArt.')
                        self.smartart_stack=stack;stack.add(source)
                        try:
                            host=el(obj,'div',{'class':'clm-smartart','data-smartart-source':source,'style':f'position:absolute;inset:0;width:{w}px;height:{h}px;overflow:hidden;'})
                            self.shapes(tree,host,drawing_rels,[],master,identifier+'-smartart-',abs(sx),abs(sy),0,0,fx,fy)
                            info['kind'] = 'smartart'
                        finally:stack.remove(source)
                    except (KeyError,ValueError,E.ParseError) as error:self.issue('smartart.layout',str(error))
                    continue
                self.issue('object.graphicFrame','Не поддержан этот тип SmartArt или графического объекта');continue
            if kind=='pic':
                blip=f(shape,'.//a:blip');embed=blip.get('{'+R+'}embed') if blip is not None else None
                video=next((n for n in shape.iter() if local(n) in ('videoFile','media')),None)
                if video is not None:embed=first(video.get('{'+R+'}link'),video.get('{'+R+'}embed'),embed)
                svgblip=next((n for n in shape.iter() if local(n)=='svgBlip'),None)
                if svgblip is not None and video is None:embed=svgblip.get('{'+R+'}embed',embed)
                rel=rels.get(embed)
                if not rel or rel['external']:self.issue('media.external','Отсутствующее или внешнее медиа');continue
                try:media=self.media.add(rel['target'])
                except Exception as error:self.issue('media.convert',str(error));continue
                info.update(kind=media['kind'], resource=media['file'])
                self.resources.add(media['file'])
                if media.get('poster'):self.resources.add(media['poster'])
                src=f(shape,'.//a:srcRect');l,t,r,b=[num(src,k)/100000 for k in ('l','t','r','b')];iw,ih=w/max(1-l-r,.0001),h/max(1-t-b,.0001)
                crop=el(obj,'div',{'class':'clm-crop','style':f'width:{w}px;height:{h}px;'})
                geometry=f(shape,'p:spPr/a:prstGeom')
                if geometry is not None:
                    try:
                        outline,_=paths(geometry,w,h)
                        if outline:crop.set('style',crop.get('style')+f'clip-path:path("{outline[0]["d"]}");')
                    except ValueError:self.issue('media.mask','Не перенесена маска изображения')
                attrs={'class':'clm-media','style':f'left:{-l*iw}px;top:{-t*ih}px;width:{iw}px;height:{ih}px;','data-source':media['file'],'alt':nv.get('descr','') if nv is not None else ''}
                if media['kind']=='video':attrs.update({'data-video':media['file'],'data-poster':media.get('poster',''),'data-loop':'1' if video is None else '0'});el(crop,'canvas',attrs)
                else:attrs['src']=media['file'];el(crop,'img',attrs)
                continue
            if kind not in ('sp','cxnSp'):self.issue('object.'+kind,'Не поддержан '+kind+' (таблица, диаграмма или SmartArt)');continue
            style=first(f(shape,'p:style'),*(f(s,'p:style') for s in defaults))
            geom=first(f(props,'a:custGeom'),f(props,'a:prstGeom'),*(first(f(s,'p:spPr/a:custGeom'),f(s,'p:spPr/a:prstGeom')) for s in defaults))
            # A horizontal/vertical connector can have a zero extent. Subpixel
            # SVG viewports round to zero in browsers and discard its stroke.
            svg=el(obj,'svg',{'class':'clm-geometry','xmlns':'http://www.w3.org/2000/svg','width':max(w,1),'height':max(h,1),'viewBox':f'0 0 {max(w,1)} {max(h,1)}','overflow':'visible'})
            fill=self.fill(svg,props,style);line=f(props,'a:ln');ref=f(style,'a:lnRef')
            if line is None and ref is not None:
                lines=f(self.format,'a:lnStyleLst');idx=int(num(ref,'idx'))-1
                if lines is not None and 0<=idx<len(lines):line=lines[idx]
            stroke='none' if line is None or f(line,'a:noFill') is not None else self.color(line,self.color(ref,'none'))
            attrs={'fill':fill,'stroke':stroke,'stroke-width':num(line,'w',9525)/U,'stroke-linejoin':'round'}
            dash=f(line,'a:prstDash')
            if dash is not None and dash.get('val')!='solid':attrs['stroke-dasharray']='6 4' if 'dash' in dash.get('val','').lower() else '1 3'
            for end,attribute in [('headEnd','marker-start'),('tailEnd','marker-end')]:
                arrow=f(line,'a:'+end)
                if arrow is None or arrow.get('type','none')=='none':continue
                self.serial+=1;identifier=f'{self.scope}-arrow-{self.serial}'
                marker=el(el(svg,'defs'),'marker',{'id':identifier,'viewBox':'0 0 10 10','refX':9,'refY':5,'markerWidth':4,'markerHeight':4,'orient':'auto-start-reverse','markerUnits':'strokeWidth'})
                kind=arrow.get('type')
                if kind=='oval':el(marker,'circle',{'cx':5,'cy':5,'r':4,'fill':stroke})
                elif kind=='diamond':el(marker,'path',{'d':'M 0 5 L 5 0 L 10 5 L 5 10 Z','fill':stroke})
                else:el(marker,'path',{'d':'M 0 0 L 10 5 L 0 10' if kind=='arrow' else 'M 0 0 L 10 5 L 0 10 Z','fill':'none' if kind=='arrow' else stroke,'stroke':stroke,'stroke-width':1.5})
                attrs[attribute]='url(#'+identifier+')'
            try:
                outlines,_=paths(geom,w,h)
                for outline in outlines:
                    a=dict(attrs)
                    if outline['fill']=='none':a['fill']='none'
                    if not outline['stroke']:a['stroke']='none'
                    a['d']=outline['d'];el(svg,'path',a)
            except (ValueError,ZeroDivisionError) as error:self.issue('shape.geometry',str(error))
            shadow=f(props,'a:effectLst/a:outerShdw')
            if shadow is not None:
                angle=num(shadow,'dir')/60000*math.pi/180;distance=num(shadow,'dist')/U
                svg.set('style',f'filter:drop-shadow({distance*math.cos(angle)}px {distance*math.sin(angle)}px {num(shadow,"blurRad")/U/2}px {self.color(shadow)});')
            self.current_rels=rels;self.text(shape,defaults,obj,master)
    def table(self,table,parent,w,h,master):
        columns=[num(c,'w')/U for c in table.findall('a:tblGrid/a:gridCol',NS)];rows=table.findall('a:tr',NS);heights=[num(row,'h')/U for row in rows]
        if not columns:return
        # The row heights are authoritative. graphicFrame/ext.cy is often stale
        # after PowerPoint edits and must not stretch the table off the slide.
        parent.set('data-h',str(sum(heights)))
        host=el(parent,'div',{'class':'clm-group-space','style':f'transform:scale({w/max(sum(columns),.001)},1);'})
        y=0
        for ri,row in enumerate(rows):
            x=0
            for ci,cell in enumerate(row.findall('a:tc',NS)):
                if ci>=len(columns):break
                if cell.get('hMerge') in ('1','true') or cell.get('vMerge') in ('1','true'):x+=columns[ci];continue
                cw=sum(columns[ci:ci+int(cell.get('gridSpan',1))]);ch=sum(heights[ri:ri+int(cell.get('rowSpan',1))]);props=f(cell,'a:tcPr')
                node=el(host,'div',{'class':'clm-position','style':f'left:{x}px;top:{y}px;width:{cw}px;height:{ch}px;'})
                for key in ('data-text-flip-x','data-text-flip-y'):
                    if parent.get(key) is not None:node.set(key,parent.get(key))
                svg=el(node,'svg',{'class':'clm-geometry','xmlns':'http://www.w3.org/2000/svg','width':cw,'height':ch});el(svg,'rect',{'width':cw,'height':ch,'fill':self.fill(svg,props,None)})
                for side,xy in [('L',(0,0,0,ch)),('R',(cw,0,cw,ch)),('T',(0,0,cw,0)),('B',(0,ch,cw,ch))]:
                    line=f(props,'a:ln'+side)
                    if line is not None and f(line,'a:noFill') is None:el(svg,'line',dict(zip(('x1','y1','x2','y2'),xy))|{'stroke':self.color(line),'stroke-width':num(line,'w',9525)/U})
                fake=E.Element('{'+NS['p']+'}sp');body=f(cell,'a:txBody')
                if body is not None:
                    body=copy.deepcopy(body);body.tag='{'+NS['p']+'}txBody';fake.append(body);bodypr=f(body,'a:bodyPr')
                    if bodypr is not None:
                        for source,target in [('marL','lIns'),('marR','rIns'),('marT','tIns'),('marB','bIns'),('anchor','anchor')]:
                            if props is not None and props.get(source) is not None:bodypr.set(target,props.get(source))
                    self.text(fake,[],node,master)
                    if f(body,'a:bodyPr/a:noAutofit') is None:
                        celltext=next((n for n in node.iter() if n.get('class')=='clm-text'),None)
                        if celltext is not None:celltext.set('data-fit-cell','true')
                x+=columns[ci]
            y+=heights[ri]
    def render(self):
        source=self.slide['source'];doc=E.fromstring(self.z.read(source));rels=relationships(self.z,source)
        self.master_shapes_visible=doc.get('showMasterSp')!='0'
        lp=next((r['target'] for r in rels.values() if r['type']=='slideLayout'),None);layout=E.fromstring(self.z.read(lp)) if lp else None;lr=relationships(self.z,lp) if lp else {}
        mp=next((r['target'] for r in lr.values() if r['type']=='slideMaster'),None);master=E.fromstring(self.z.read(mp)) if mp else None;mr=relationships(self.z,mp) if mp else {}
        self.theme_load(next((r['target'] for r in mr.values() if r['type']=='theme'),'ppt/theme/theme1.xml'))
        self.color_map={'bg1':'lt1','tx1':'dk1','bg2':'lt2','tx2':'dk2'}
        for layer in (master,layout,doc):
            cm=first(f(layer,'p:clrMap'),f(layer,'p:clrMapOvr/a:overrideClrMapping'))
            if cm is not None:self.color_map.update(cm.attrib)
        width,height=self.project['width']/U,self.project['height']/U
        root=E.Element('div',{'class':'clm-scene','data-scene-id':self.slide['id'],'style':f'width:{width}px;height:{height}px;'})
        background=None
        for layer,layerrels in ((doc,rels),(layout,lr),(master,mr)):
            candidate=f(layer,'p:cSld/p:bg')
            if candidate is not None:background=candidate;self.current_rels=layerrels;break
        bgsvg=el(root,'svg',{'class':'clm-background','xmlns':'http://www.w3.org/2000/svg','width':width,'height':height});bgprops=f(background,'p:bgPr')
        el(bgsvg,'rect',{'width':width,'height':height,'fill':self.fill(bgsvg,bgprops,None) if bgprops is not None else '#fff'})
        for layer,layerrels,scope in [(master,mr,'master-'),(layout,lr,'layout-')]:
            if layer is None or doc.get('showMasterSp')=='0':continue
            tree=f(layer,'p:cSld/p:spTree');filtered=E.Element('tree')
            if tree is not None:
                for shape in tree:
                    if f(shape,'.//p:ph') is None:filtered.append(shape)
            self.shapes(filtered,root,layerrels,[],master,scope)
        self.shapes(f(doc,'p:cSld/p:spTree'),root,rels,[n for n in (master,layout) if n is not None],master)
        timeline=parse_timing(doc);self.issues.extend(timeline['issues']);rendered={n.get('data-shape-id') for n in root.iter() if n.get('data-shape-id')}
        for event in timeline['animations']:
            if event['target'] not in rendered:self.issue('animation.missing-target','Не перенесена цель анимации: '+event['target'])
        self.catalog = object_catalog(root, self.objects, timeline, width, height)
        self.slide.update(warnings=[i['detail'] for i in self.issues],issues=self.issues,animationCount=len(timeline['animations']),sceneVersion=2,preview=f'{self.slide["number"]:03}.html',compatibility='review' if self.issues else 'supported')
        return {'version':2,'id':self.slide['id'],'width':width,'height':height,'html':E.tostring(root,encoding='unicode',method='html'),'timeline':timeline,'resources':sorted(self.resources),'issues':self.issues}

def render_deck(path,directory,project,progress):
    assets=Path(directory)/'assets';assets.mkdir(parents=True,exist_ok=True);prepare_font(directory)
    import_id = uuid.uuid4().hex
    for name in ('scene.css','scene-runtime.js'):shutil.copy2(ROOT/'app/player'/name,assets/name)
    with zipfile.ZipFile(path) as z:
        media=MediaStore(directory,z)
        for slide in project['slides']:
            painter=Painter(z,media,slide,project)
            scene=painter.render();stem=f'{slide["number"]:03}'
            catalog = {'importId': import_id, 'objects': painter.catalog}
            (assets/(stem+'.objects.json')).write_text(json.dumps(catalog,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
            (assets/(stem+'.scene.json')).write_text(json.dumps(scene,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
            data=json.dumps(scene['timeline'],ensure_ascii=True).replace('<','\\u003c');title=html.escape(slide['title'])
            preview=f'''<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>{title}</title><link rel="stylesheet" href="scene.css"><style>html,body{{margin:0;width:100%;height:100%;overflow:hidden;background:#edf0f6}}.clm-scene{{position:absolute;transform-origin:0 0}}</style>{scene['html']}<script src="scene-runtime.js"></script><script>const stage=document.querySelector('.clm-scene');const timeline={data};function resize(){{const s=Math.min(innerWidth/{scene['width']},innerHeight/{scene['height']});stage.style.transform='translate('+((innerWidth-{scene['width']}*s)/2)+'px,'+((innerHeight-{scene['height']}*s)/2)+'px) scale('+s+')'}};addEventListener('resize',resize);resize();document.fonts.ready.then(()=>CLMScene.activate(stage,timeline,location.search.includes('static=1')));</script></html>'''
            (assets/(stem+'.html')).write_text(preview,encoding='utf-8');progress(slide['number'],len(project['slides']))
        project['mediaReport']=media.finish()
    project['engineVersion']=2
    project['importId']=import_id
