"""Translate the PresentationML timing tree into a declarative browser timeline."""
from __future__ import annotations
import xml.etree.ElementTree as E
from .converter import NS

def local(node):return node.tag.split('}')[-1]
def ms(value,default=0):
    try:return max(0,float(value))
    except (ValueError,TypeError):return default

def parse_timing(document):
    timing=document.find('p:timing',NS)
    if timing is None:return {'animations':[],'issues':[],'clickSteps':0}
    animations=[];issues=[];click_step=0;node_starts={};previous_start=previous_end=0
    parent={c:p for p in timing.iter() for c in p}
    def ancestry(n):
        result=[]
        while n in parent:n=parent[n];result.append(n)
        return list(reversed(result))
    known={'set','anim','animEffect','animMotion','animRot','animScale','animClr'}
    effects=[n for n in timing.iter() if local(n)=='cTn' and n.get('presetClass')]
    # Some authoring tools emit raw behaviors without an effect wrapper.
    if not effects:effects=[timing]
    for effect in effects:
        chain=[n for n in ancestry(effect)+[effect] if local(n)=='cTn']
        delay=0;trigger=None;click=False
        for node in chain:
            conditions=node.findall('p:stCondLst/p:cond',NS)
            finite=[c for c in conditions if c.get('delay','0')!='indefinite']
            node_delay=min((ms(c.get('delay')) for c in finite),default=0)
            delay+=node_delay
            for c in conditions:
                event=c.get('evt');target=c.find('p:tgtEl/p:spTgt',NS)
                if event in ('onClick','onDblClick'):
                    if target is not None:trigger=target.get('spid')
                    else:click=True
            if any(c.get('delay')=='indefinite' for c in conditions) and not finite:click=True
        node_type=effect.get('nodeType','')
        if node_type=='clickEffect':click=True
        if click and not trigger:click_step+=1
        # Authored parent delays are authoritative; only infer relative sequencing
        # when a file has no absolute delay wrapper.
        if not delay and node_type=='afterEffect':delay=previous_end
        elif not delay and node_type=='withEffect':delay=previous_start
        current_end=delay
        for behavior in effect.iter():
            name=local(behavior)
            common=behavior.find('p:cBhvr',NS)
            if common is None:continue
            if name not in known:
                issues.append({'severity':'error','code':'animation.behavior','detail':name});continue
            target=common.find('p:tgtEl/p:spTgt',NS)
            if target is None:
                issues.append({'severity':'error','code':'animation.target','detail':name});continue
            ctn=common.find('p:cTn',NS)
            duration=ms(ctn.get('dur') if ctn is not None else None,1 if name=='set' else 500)
            child_delay=sum(ms(c.get('delay')) for c in (ctn.findall('p:stCondLst/p:cond',NS) if ctn is not None else []))
            start=delay+child_delay
            event={'target':target.get('spid'),'kind':name,'start':start,'duration':duration,'step':click_step,'trigger':trigger,'class':effect.get('presetClass',''),'preset':effect.get('presetID'),'attributes':dict(behavior.attrib)}
            iterate=effect.find('p:iterate',NS)
            if iterate is not None:
                absolute=iterate.find('p:tmAbs',NS);percentage=iterate.find('p:tmPct',NS)
                event['iterate']={'type':iterate.get('type','el'),'interval':ms(absolute.get('val')) if absolute is not None else duration*ms(percentage.get('val'))/100000 if percentage is not None else 0}
            for ancestor in chain:
                for condition in ancestor.findall('p:stCondLst/p:cond',NS):
                    reference=condition.find('p:tn',NS)
                    if reference is not None and reference.get('val') not in {n.get('id') for n in chain}:
                        issues.append({'severity':'error','code':'animation.condition','detail':'Межобъектная зависимость тайминга требует отдельной обработки: '+str(reference.get('val'))})
            paragraph=target.find('p:txEl/p:pRg',NS)
            if paragraph is not None:event['paragraphs']=[int(paragraph.get('st',0)),int(paragraph.get('end',paragraph.get('st',0)))]
            chars=target.find('p:txEl/p:charRg',NS)
            if chars is not None:event['chars']=[int(chars.get('st',0)),int(chars.get('end',0))]
            event['properties']=[n.text for n in common.findall('p:attrNameLst/p:attrName',NS)]
            supported_properties={'style.visibility','ppt_x','ppt_y','ppt_w','ppt_h','style.opacity','r','num.show'}
            for prop in event['properties']:
                if prop not in supported_properties:issues.append({'severity':'error','code':'animation.property','detail':str(prop)})
            if name=='set':
                value=behavior.find('p:to',NS);event['value']=next(iter(value)).get('val') if value is not None and len(value) else None
            elif name=='anim':
                event['values']=[]
                for tav in behavior.findall('p:tavLst/p:tav',NS):
                    value=tav.find('p:val',NS)
                    if value is not None and len(value):event['values'].append({'offset':ms(tav.get('tm'))/100000,'value':next(iter(value)).get('val'),'formula':tav.get('fmla')})
                for key in ('from','to','by'):
                    v=behavior.find('p:'+key,NS)
                    if v is not None and len(v):event[key]=next(iter(v)).get('val')
            elif name=='animEffect':
                event['filter']=behavior.get('filter','fade');event['transition']=behavior.get('transition','in')
                if not event['filter'].split('(')[0] in {'fade','wipe','barn','circle','box','diamond'}:
                    issues.append({'severity':'error','code':'animation.filter','detail':event['filter']})
            elif name=='animMotion':
                event['path']=behavior.get('path','')
                for key in ('from','to','by'):
                    v=behavior.find('p:'+key,NS)
                    if v is not None:event[key]={k:float(v.get(k,0))/100000 for k in ('x','y')}
            elif name=='animScale':
                for key in ('from','to','by'):
                    v=behavior.find('p:'+key,NS)
                    if v is not None:event[key]={k:float(v.get(k,100000))/100000 for k in ('x','y')}
            elif name=='animClr':
                for key in ('from','to','by'):
                    v=behavior.find('p:'+key+'/a:srgbClr',NS)
                    if v is not None:event[key]='#'+v.get('val')
            for attr in ('autoRev','repeatCount','repeatDur','accel','decel','spd'):
                value=ctn.get(attr) if ctn is not None else None
                if value is None:value=effect.get(attr)
                if value is not None:event[attr]=value
            animations.append(event);current_end=max(current_end,start+duration)
        previous_start,previous_end=delay,current_end
        node_starts[effect.get('id')]=delay
    # Raw media timing and audio need explicit handling instead of being dropped.
    for kind in ('audio','cmd'):
        if timing.find('.//p:'+kind,NS) is not None:issues.append({'severity':'error','code':'animation.'+kind,'detail':'Требуется отдельная реализация '+kind})
    return {'animations':animations,'issues':issues,'clickSteps':click_step}
