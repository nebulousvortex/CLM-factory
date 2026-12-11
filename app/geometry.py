"""DrawingML guide evaluator and preset/custom paths. No shape-specific slide fixes."""
import math
from pathlib import Path
import xml.etree.ElementTree as E

NS = {'a':'http://schemas.openxmlformats.org/drawingml/2006/main'}
PRESETS = E.parse(Path(__file__).resolve().parents[1]/'vendor/drawingml/presetShapeDefinitions.xml').getroot()

def paths(geometry, width, height):
    if geometry is None: return [], None
    preset = geometry.get('prst')
    definition = PRESETS.find(preset) if preset else geometry
    if definition is None: raise ValueError('Неизвестная фигура: '+str(preset))
    v={'w':width,'h':height,'l':0,'t':0,'r':width,'b':height,'hc':width/2,'vc':height/2,'ss':min(width,height),'ls':max(width,height)}
    for name, value in [('wd',width),('hd',height),('ssd',min(width,height))]:
        for d in [2,3,4,5,6,8,10,12,16,32]:v[name+str(d)]=value/d
    for name,value in {'cd2':10800000,'cd4':5400000,'cd8':2700000,'3cd4':16200000,'3cd8':8100000,'5cd8':13500000,'7cd8':18900000}.items():v[name]=value
    def val(s):
        if s in v:return v[s]
        try:return float(s)
        except (ValueError,TypeError):raise ValueError('Неизвестная геометрическая переменная: '+str(s))
    def formula(s):
        parts=s.split();op=parts[0];a=[val(x) for x in parts[1:]]
        def div(x,y):return x/y if y else 0
        rad=lambda n:n/60000*math.pi/180
        if op=='val':return a[0]
        if op=='*/':return div(a[0]*a[1],a[2])
        if op=='+-':return a[0]+a[1]-a[2]
        if op=='+/':return div(a[0]+a[1],a[2])
        if op=='?:':return a[1] if a[0]>0 else a[2]
        if op=='abs':return abs(a[0])
        if op=='min':return min(a)
        if op=='max':return max(a)
        if op=='pin':return max(a[0],min(a[1],a[2]))
        if op=='sqrt':return math.sqrt(max(a[0],0))
        if op=='mod':return math.sqrt(sum(x*x for x in a))
        if op=='at2':return math.degrees(math.atan2(a[1],a[0]))*60000
        if op=='sin':return a[0]*math.sin(rad(a[1]))
        if op=='cos':return a[0]*math.cos(rad(a[1]))
        if op=='tan':return a[0]*math.tan(rad(a[1]))
        if op=='cat2':return a[0]*math.cos(math.atan2(a[2],a[1]))
        if op=='sat2':return a[0]*math.sin(math.atan2(a[2],a[1]))
        raise ValueError('Неизвестная формула '+op)
    for guide in definition.findall('a:avLst/a:gd',NS):v[guide.get('name')]=formula(guide.get('fmla'))
    if preset:
        for guide in geometry.findall('a:avLst/a:gd',NS):v[guide.get('name')]=formula(guide.get('fmla'))
    for guide in definition.findall('a:gdLst/a:gd',NS):v[guide.get('name')]=formula(guide.get('fmla'))
    result=[]
    for path in definition.findall('a:pathLst/a:path',NS):
        pw,ph=float(path.get('w',width)),float(path.get('h',height));sx,sy=width/max(pw,.0001),height/max(ph,.0001)
        commands=[];current=(0,0)
        def point(p):return val(p.get('x')),val(p.get('y'))
        for cmd in path:
            name=cmd.tag.split('}')[-1];pts=[point(p) for p in cmd.findall('a:pt',NS)]
            if name in ('moveTo','lnTo','cubicBezTo','quadBezTo'):
                commands.append({'moveTo':'M','lnTo':'L','cubicBezTo':'C','quadBezTo':'Q'}[name]+' '.join(f'{x*sx:.5f},{y*sy:.5f}' for x,y in pts));current=pts[-1]
            elif name=='close':commands.append('Z')
            elif name=='arcTo':
                rx,ry=val(cmd.get('wR')),val(cmd.get('hR'));start,sweep=val(cmd.get('stAng'))/60000,val(cmd.get('swAng'))/60000
                # DrawingML angles are measured on the ellipse ray, not parametric t.
                def on_ellipse(deg):
                    a=math.radians(deg);t=math.atan2(rx*math.sin(a),ry*math.cos(a));return rx*math.cos(t),ry*math.sin(t)
                ox,oy=on_ellipse(start);cx,cy=current[0]-ox,current[1]-oy
                segments=max(1,math.ceil(abs(sweep)/179.99))
                for k in range(1,segments+1):
                    ex,ey=on_ellipse(start+sweep*k/segments);current=(cx+ex,cy+ey)
                    commands.append(f'A {rx*sx:.5f},{ry*sy:.5f} 0 0 {1 if sweep>=0 else 0} {current[0]*sx:.5f},{current[1]*sy:.5f}')
        result.append({'d':' '.join(commands),'fill':path.get('fill','norm'),'stroke':path.get('stroke','true') not in ('false','0')})
    rect=definition.find('a:rect',NS)
    return result, [val(rect.get(n)) for n in ('l','t','r','b')] if rect is not None else None
