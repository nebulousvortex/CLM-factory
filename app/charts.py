"""Cached OOXML chart data -> SVG. Never execute workbook formulas."""
import math
import xml.etree.ElementTree as E
from .chart_text import rich_lines,metrics,render
NS={'c':'http://schemas.openxmlformats.org/drawingml/2006/chart','a':'http://schemas.openxmlformats.org/drawingml/2006/main'}
def f(n,path):return n.find(path,NS) if n is not None else None
def val(n,path,default=None):
    node=f(n,path);return node.get('val',default) if node is not None else default
def cache(n):
    if n is None:return []
    pts=n.findall('.//c:pt',NS);items={int(p.get('idx',0)):p.findtext('c:v','',NS) for p in pts}
    if not items:return []
    return [items.get(i,'') for i in range(max(items)+1)]
def text(n):return ''.join(t.text or '' for t in n.findall('.//a:t',NS)) if n is not None else ''

def chart(painter,parent,doc,w,h):
    from .scene import el,num
    plot=f(doc,'.//c:plotArea');types=[n for n in plot if n.tag.split('}')[-1].endswith('Chart')] if plot is not None else []
    if len(types)!=1 or types[0].tag.split('}')[-1] not in ('barChart','lineChart','pieChart','doughnutChart'):
        painter.issue('chart.type','Не поддержан этот тип или комбинация диаграмм');return
    data=types[0];kind=data.tag.split('}')[-1];series=data.findall('c:ser',NS)
    values=[]
    for s in series:
        try:values.append([float(x or 0) for x in cache(f(s,'c:val'))])
        except ValueError:painter.issue('chart.data','Недопустимые числа в кэше диаграммы');return
    if not values or not any(values):painter.issue('chart.cache','В PPTX нет кэша данных диаграммы');return
    svg=el(parent,'svg',{'class':'clm-chart','xmlns':'http://www.w3.org/2000/svg','width':w,'height':h,'viewBox':f'0 0 {w} {h}'})
    layout=f(plot,'c:layout/c:manualLayout');x=float(val(layout,'c:x',.13))*w;y=float(val(layout,'c:y',.2))*h;pw=float(val(layout,'c:w',.8))*w;ph=float(val(layout,'c:h',.62))*h
    colors=[painter.theme.get(f'accent{i}',default) for i,default in enumerate(['4560DF','239D89','DD7D43','8369BB','AB4B76','708AA4'],1)]
    cats=cache(f(series[0],'c:cat'));count=max(len(v) for v in values);cats=(cats+['']*count)[:count]
    title=f(doc,'.//c:chart/c:title');titletext=text(f(title,'c:tx/c:rich'))
    def label(value,tx,ty,size=13,fill='#33445d',anchor='middle',bold=False):
        for i,line in enumerate(str(value).split('\n')):el(svg,'text',{'x':tx,'y':ty+i*size*1.15,'font-family':'CLM Default','font-size':size,'text-anchor':anchor,'fill':fill,'font-weight':700 if bold else 400},line)
    if titletext:
        layout=f(title,'c:layout/c:manualLayout');lines=rich_lines(painter,f(title,'c:tx/c:rich'),18,'#003a70');tw,th,_=metrics(lines)
        tx=float(val(layout,'c:x',.5))*w;ty=float(val(layout,'c:y',.01))*h
        # xMode=edge is the left of the text box, not the text's centre.
        center=tx+tw/2+3.84 if val(layout,'c:xMode')=='edge' else tx
        render(painter,svg,lines,center,ty+1.92,'middle',role='title')
    if kind in ('pieChart','doughnutChart'):
        total=sum(max(0,v) for v in values[0]);angle=-math.pi/2;radius=min(pw,ph)/2;cx=x+pw/2;cy=y+ph/2
        for i,value in enumerate(values[0]):
            sweep=max(0,value)/max(total,.001)*2*math.pi;end=angle+sweep
            path=f'M {cx} {cy} L {cx+radius*math.cos(angle)} {cy+radius*math.sin(angle)} A {radius} {radius} 0 {1 if sweep>math.pi else 0} 1 {cx+radius*math.cos(end)} {cy+radius*math.sin(end)} Z'
            el(svg,'path',{'d':path,'fill':'#'+colors[i%len(colors)],'stroke':'white'});angle=end
        if kind=='doughnutChart':el(svg,'circle',{'cx':cx,'cy':cy,'r':radius*float(val(data,'c:holeSize',50))/100,'fill':'white'})
        return
    horizontal=val(data,'c:barDir')=='bar';grouping=val(data,'c:grouping','clustered');stacked=grouping in ('stacked','percentStacked')
    axis=f(plot,'c:valAx');flat=[v for vs in values for v in vs];minimum=float(val(axis,'c:scaling/c:min',min(0,min(flat))));maximum=float(val(axis,'c:scaling/c:max',max(flat)*1.1 or 1))
    if stacked:maximum=max(maximum,max(sum(vs[i] if i<len(vs) else 0 for vs in values) for i in range(count)))
    raw=(maximum-minimum)/6 or 1;power=10**math.floor(math.log10(abs(raw)));nice=min((1,2,2.5,5,10),key=lambda n:abs(n-raw/power))*power
    major=float(val(axis,'c:majorUnit',nice))
    if val(axis,'c:scaling/c:max') is None:maximum=math.ceil(maximum/major)*major
    if val(axis,'c:scaling/c:min') is None and minimum<0:minimum=math.floor(minimum/major)*major
    span=maximum-minimum or 1
    ticks_visible=val(axis,'c:delete')!='1' and val(axis,'c:tickLblPos')!='none'
    for i in range(min(50,int(span/major)+1)):
        tick=minimum+i*major;ratio=(tick-minimum)/span
        if horizontal:
            tx=x+ratio*pw;el(svg,'line',{'x1':tx,'y1':y,'x2':tx,'y2':y+ph,'stroke':'#e4e7ec'})
            if ticks_visible:label(f'{tick:g}',tx,y+ph+18,12)
        else:
            ty=y+ph-ratio*ph;el(svg,'line',{'x1':x,'y1':ty,'x2':x+pw,'y2':ty,'stroke':'#e4e7ec'})
            if ticks_visible:label(f'{tick:g}',x-9,ty+4,12,anchor='end')
    axis_title=f(axis,'c:title');axis_rich=f(axis_title,'c:tx/c:rich')
    if axis_rich is not None:
        lines=rich_lines(painter,axis_rich,14,'#003a70');tw,th,_=metrics(lines);layout=f(axis_title,'c:layout/c:manualLayout')
        body=f(axis_rich,'a:bodyPr');rotation=float(body.get('rot','0'))/60000 if body is not None else 0
        tx=float(val(layout,'c:x',(x-th-8)/w))*w;ty=float(val(layout,'c:y',(y+(ph-tw)/2)/h))*h
        render(painter,svg,lines,tx+1.92,ty+1.92,rotation=rotation,role='axis-title')
    gap=float(val(data,'c:gapWidth',150))/100;slot=(ph if horizontal else pw)/max(count,1);barwidth=slot/(len(series)+gap) if not stacked else slot/(1+gap)
    accum=[0]*count
    for si,s in enumerate(series):
        sp=f(s,'c:spPr');fallback='#'+colors[si%len(colors)];seriesfill=painter.fill(svg,sp,None) if sp is not None else fallback
        if seriesfill=='none':seriesfill=fallback
        points=[]
        for i,value in enumerate(values[si]):
            point=next((p for p in s.findall('c:dPt',NS) if int(val(p,'c:idx',-1))==i),None)
            pointprops=f(point,'c:spPr');fill=painter.fill(svg,pointprops,None) if pointprops is not None else seriesfill
            if fill=='none':fill=seriesfill
            center=x+(i+.5)*slot if not horizontal else y+(i+.5)*slot
            offset=(si-(len(series)-1)/2)*barwidth if not stacked else 0
            start=accum[i] if stacked else 0;end=start+value;accum[i]=end if stacked else 0
            if horizontal:
                left=x+(min(start,end)-minimum)/span*pw;top=center+offset-barwidth/2;bw=abs(value)/span*pw;bh=barwidth;tip=(x+(end-minimum)/span*pw,center+offset)
            else:
                left=center+offset-barwidth/2;top=y+ph-(max(start,end)-minimum)/span*ph;bw=barwidth;bh=abs(value)/span*ph;tip=(center+offset,y+ph-(end-minimum)/span*ph)
            points.append(tip)
            if kind=='barChart':el(svg,'rect',{'x':left,'y':top,'width':max(0,bw),'height':max(0,bh),'fill':fill})
            else:el(svg,'circle',{'cx':tip[0],'cy':tip[1],'r':3,'fill':fill})
            labels=f(s,'c:dLbls');custom=next((n for n in labels.findall('c:dLbl',NS) if int(val(n,'c:idx',-1))==i),None) if labels is not None else None
            deleted=val(custom,'c:delete')=='1';rich=f(custom,'c:tx/c:rich')
            annotation='\n'.join(text(p) for p in rich.findall('a:p',NS)) if rich is not None else f'{value:g}' if val(labels,'c:showVal')=='1' else ''
            if annotation and not deleted:
                dx=float(val(f(custom,'c:layout/c:manualLayout'),'c:x',0))*w;dy=float(val(f(custom,'c:layout/c:manualLayout'),'c:y',0))*h
                if rich is not None:
                    lines=rich_lines(painter,rich,13);_,height,_=metrics(lines)
                    position=val(custom,'c:dLblPos',val(labels,'c:dLblPos','outEnd'))
                    top=tip[1]+dy-height-4 if position=='outEnd' and not horizontal else tip[1]+dy+4
                    render(painter,svg,lines,tip[0]+dx+(8 if horizontal else 0),top,'start' if horizontal else 'middle',role='data-label')
                else:label(annotation,tip[0]+dx+(8 if horizontal else 0),tip[1]+dy-(8 if not horizontal else 0),13,anchor='start' if horizontal else 'middle')
        if kind=='lineChart':el(svg,'polyline',{'points':' '.join(f'{a},{b}' for a,b in points),'fill':'none','stroke':seriesfill,'stroke-width':2})
    for i,cat in enumerate(cats):
        if horizontal:label(cat,x-8,y+(i+.5)*slot+4,12,anchor='end')
        else:label(cat,x+(i+.5)*slot,y+ph+20,12)
    legend=f(doc,'.//c:legend')
    if legend is not None:
        for si,s in enumerate(series):
            name=''.join(cache(f(s,'c:tx'))) or text(f(s,'c:tx'))
            lx=x+si*pw/max(len(series),1);ly=h-10;el(svg,'rect',{'x':lx,'y':ly-10,'width':12,'height':8,'fill':'#'+colors[si%len(colors)]});label(name,lx+18,ly,11,anchor='start')
    painter.issue('chart.layout','Диаграмма восстановлена из кэша OOXML; проверьте подписи, оси и оформление.','warning')
