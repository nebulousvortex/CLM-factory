"""Chart text boxes use DrawingML runs and edge-based manual layouts."""
from functools import lru_cache
from pathlib import Path
from PIL import ImageFont
from .converter import NS
from .fonts import default_font

def find(node,path):return node.find(path,NS) if node is not None else None
def number(node,key,default=0):return float(node.get(key,default)) if node is not None else default
@lru_cache(maxsize=64)
def font(size):return ImageFont.truetype(str(default_font()),size=max(1,round(size*64)))
def width(text,size):return font(round(size,3)).getlength(text)/64

def rich_lines(painter,rich,default_size=13,default_color='#33445d'):
    lines=[]
    for para in rich.findall('a:p',NS):
        defaults=find(para,'a:pPr/a:defRPr');line=[]
        for run in para:
            if run.tag.endswith('}br'):lines.append(line);line=[];continue
            if not run.tag.endswith(('}r','}fld')):continue
            props=find(run,'a:rPr');size=number(props,'sz',number(defaults,'sz',default_size*75))/75
            face=find(props,'a:latin');face=face.get('typeface','').lower() if face is not None else ''
            bold=(props.get('b') if props is not None and props.get('b') is not None else defaults.get('b') if defaults is not None else None)=='1' or 'bold' in face
            italic=(props.get('i') if props is not None and props.get('i') is not None else defaults.get('i') if defaults is not None else None)=='1' or 'italic' in face
            style={'font-size':size,'fill':painter.color(props,None) or painter.color(defaults,default_color),'font-weight':700 if bold else 400,'font-style':'italic' if italic else 'normal'}
            value=run.findtext('a:t','',NS)
            for index,part in enumerate(value.split('\n')):
                if index:lines.append(line);line=[]
                if part:line.append((part,style))
        lines.append(line)
    return lines or [[]]

def metrics(lines):
    sizes=[max((s['font-size'] for _,s in line),default=13) for line in lines]
    return max((sum(width(t,s['font-size']) for t,s in line) for line in lines),default=0),sum(s*1.15 for s in sizes),sizes

def render(painter,parent,lines,x,y,anchor='start',rotation=0,role='label'):
    from .scene import el
    w,h,sizes=metrics(lines)
    group=el(parent,'g',{'data-chart-text':role})
    if rotation:
        if rotation==-90:group.set('transform',f'translate({x},{y+w}) rotate(-90)')
        elif rotation==90:group.set('transform',f'translate({x+h},{y}) rotate(90)')
        else:group.set('transform',f'translate({x},{y}) rotate({rotation})')
        x=y=0
    cursor=y
    for line,size in zip(lines,sizes):
        text=el(group,'text',{'x':x,'y':cursor+size*.85,'font-family':'CLM Default','text-anchor':anchor})
        for value,style in line:el(text,'tspan',style,value)
        cursor+=size*1.15
    return group
