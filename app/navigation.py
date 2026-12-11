"""Validate user-authored routes. All references use stable slide IDs."""
import math

def validate_navigation(raw, order):
    if raw is None:return {'enabled':False}
    if not isinstance(raw,dict) or not isinstance(raw.get('enabled',False),bool):
        raise ValueError('Некорректный сценарий переходов.')
    if not raw.get('enabled'):
        if not raw.get('main'):return {'enabled':False}
        draft=validate_navigation({**raw,'enabled':True},order)
        return {**draft,'enabled':False}
    mode=raw.get('mode')
    version=raw.get('schemaVersion')
    if version is not None and (isinstance(version,bool) or version!=2):raise ValueError('Неизвестная версия карты переходов.')
    if mode not in (None,'graph'):raise ValueError('Неизвестный режим карты переходов.')
    available=set(order);main=order[:] if mode=='graph' else raw.get('main',[])
    if not isinstance(main,list) or not main or any(not isinstance(x,str) or x not in available for x in main) or len(set(main))!=len(main):
        raise ValueError('Основной маршрут должен содержать включённые слайды без повторов.')
    routes=raw.get('slides',{})
    if not isinstance(routes,dict) or len(routes)>500:raise ValueError('Некорректные переходы слайдов.')
    clean={}
    for source,route in routes.items():
        if source not in available:raise ValueError(f'Слайд {source} в сценарии исключён из показа. Удалите его переходы или включите слайд.')
        if not isinstance(route,dict):raise ValueError('Некорректные параметры слайда.')
        item={}
        links={}
        if version==2:
            outgoing=route.get('links',[])
            if not isinstance(outgoing,list) or len(outgoing)>500:raise ValueError('Некорректный список исходящих переходов.')
            for link in outgoing:
                if not isinstance(link,dict):raise ValueError('Некорректный переход.')
                lid=link.get('id');target=link.get('target')
                if not isinstance(lid,str) or not lid or len(lid)>80 or lid in links:raise ValueError('У переходов должны быть уникальные ID.')
                if not isinstance(target,str) or target not in available or target==source:raise ValueError('Переход должен вести на другой включённый слайд.')
                links[lid]={'id':lid,'target':target,'label':str(link.get('label',''))[:120]}
            default=next(iter(links)) if len(links)==1 else route.get('defaultLink')
            if links and (not isinstance(default,str) or default not in links):raise ValueError('Выберите один переход по умолчанию.')
            if not links and default is not None:raise ValueError('Не найден переход по умолчанию.')
            item.update(links=list(links.values()),defaultLink=default,next=links[default]['target'] if default else None)
        for direction in ('next','back'):
            if version==2:continue
            if direction not in route:continue
            target=route[direction]
            if target is not None and (not isinstance(target,str) or target not in available or target==source):
                raise ValueError(f'Переход {source}: выберите другой включённый слайд.')
            item[direction]=target
        if version!=2 and 'backAutomatic' in route:
            if not isinstance(route['backAutomatic'],bool):raise ValueError('Некорректный признак обратного перехода.')
            item['backAutomatic']=route['backAutomatic']
        zones=route.get('hotspots',[])
        if not isinstance(zones,list) or len(zones)>100:raise ValueError('На слайде допускается до 100 зон перехода.')
        item['hotspots']=[];ids=set()
        for zone in zones:
            if not isinstance(zone,dict):raise ValueError('Некорректная зона перехода.')
            identifier=zone.get('id');target=zone.get('target');lid=zone.get('linkId')
            if version==2:
                if not isinstance(lid,str) or lid not in links:raise ValueError('Область должна ссылаться на существующий переход.')
                if lid==item['defaultLink']:raise ValueError('Переход по умолчанию не требует области.')
                target=links[lid]['target']
            if not isinstance(identifier,str) or not identifier or len(identifier)>80 or identifier in ids:raise ValueError('У зоны должен быть уникальный ID.')
            ids.add(identifier)
            if not isinstance(target,str) or target not in available or target==source:raise ValueError(f'Зона на {source} ссылается на исключённый или текущий слайд.')
            rect={}
            for key in ('x','y','w','h'):
                value=zone.get(key)
                if isinstance(value,bool) or not isinstance(value,(float,int)) or not math.isfinite(value) or not 0<=value<=1:raise ValueError('Координаты зоны должны находиться в пределах слайда.')
                rect[key]=round(value,6)
            if rect['w']<.005 or rect['h']<.005 or rect['x']+rect['w']>1.000001 or rect['y']+rect['h']>1.000001:raise ValueError('Зона выходит за границы слайда или слишком мала.')
            item['hotspots'].append({'id':identifier,'target':target,'label':str(zone.get('label','Переход'))[:120], 'visible':zone.get('visible') is True,**rect})
            if version==2:item['hotspots'][-1]['linkId']=lid
        clean[source]=item
    result={'enabled':True,'main':main,'slides':clean}
    if mode=='graph':result['mode']='graph'
    if version==2:result['schemaVersion']=2
    if 'canvas' in raw:
        canvas=raw['canvas']
        if not isinstance(canvas,dict) or not isinstance(canvas.get('positions'),dict) or len(canvas['positions'])>500:raise ValueError('Некорректное расположение слайдов.')
        positions={}
        for sid,point in canvas['positions'].items():
            if sid not in available or not isinstance(point,dict):raise ValueError('Позиция ссылается на отсутствующий слайд.')
            coords={}
            for key in ('x','y'):
                value=point.get(key)
                if isinstance(value,bool) or not isinstance(value,(int,float)) or not math.isfinite(value) or abs(value)>1000000:raise ValueError('Недопустимые координаты слайда.')
                coords[key]=round(value,3)
            positions[sid]=coords
        if order:positions[order[0]]={'x':80,'y':240}
        result['canvas']={'positions':positions}
        if 'mode' in canvas:
            if canvas['mode'] not in ('auto','manual'):raise ValueError('Некорректный режим расположения слайдов.')
            result['canvas']['mode']=canvas['mode']
    if 'branches' in raw:
        branches=raw['branches']
        if mode=='graph' and branches:raise ValueError('В свободной карте ветвления определяются переходами.')
        if not isinstance(branches,list) or len(branches)>500:raise ValueError('Некорректный список веток.')
        groups={};members=set(main);normalized=[]
        for branch in branches:
            if not isinstance(branch,dict):raise ValueError('Некорректная ветка.')
            bid=branch.get('id');sequence=branch.get('slides')
            if not isinstance(bid,str) or not bid or len(bid)>80 or bid in groups or bid=='main' or bid.startswith('auto-'):raise ValueError('У ветки должен быть уникальный ID.')
            if not isinstance(sequence,list) or not sequence or any(not isinstance(s,str) or s not in available or s in members for s in sequence) or len(set(sequence))!=len(sequence):raise ValueError('Слайд может входить только в один путь: основной или дополнительную ветку.')
            parent=branch.get('parent')
            if parent is not None and not isinstance(parent,str):raise ValueError('Некорректная родительская ветка.')
            item={'id':bid,'name':str(branch.get('name','Дополнительная ветка'))[:120],'slides':sequence[:],'parent':parent}
            if 'entryFrom' in branch:
                entry=branch['entryFrom']
                if entry is not None and (not isinstance(entry,str) or entry not in available):raise ValueError('Точка ветвления должна ссылаться на включённый слайд.')
                item['entryFrom']=entry
            if 'returnTo' in branch:
                target=branch['returnTo']
                if target is not None and (not isinstance(target,str) or target not in available or target in sequence):raise ValueError('Выберите другой слайд для возврата из ветки.')
                item['returnTo']=target
            groups[bid]=item;members.update(sequence);normalized.append(item)
        for branch in normalized:
            if branch.get('entryFrom') is not None:
                owner=groups.get(branch['parent']) if branch['parent'] else None
                if branch['entryFrom'] not in (owner['slides'] if owner else main):raise ValueError('Точка ветвления должна оставаться в родительском пути.')
            seen={branch['id']};parent=branch['parent']
            while parent is not None:
                if parent not in groups:raise ValueError('Родительская ветка не найдена.')
                if parent in seen:raise ValueError('Ветка не может быть вложена в себя или своего потомка.')
                seen.add(parent);parent=groups[parent]['parent']
        result['branches']=normalized
    return result
