"""Read persisted SmartArt layout; never guess diagram filenames or regenerate it."""
import copy
import xml.etree.ElementTree as E
from .converter import NS

DGM='http://schemas.openxmlformats.org/drawingml/2006/diagram'
DSP='http://schemas.microsoft.com/office/drawing/2008/diagram'

def text_clearance(tree):
    """Reserve occupied edges of transparent label boxes in persisted diagrams.

    Only later, small, filled, text-free decorations can obscure a label.
    Large backgrounds and intentional text-bearing nodes are not obstacles.
    Coordinates remain those of the authored diagram; no shapes are moved.
    """
    def bounds(shape):
        xf=shape.find('{'+DSP+'}spPr/{'+NS['a']+'}xfrm')
        if xf is None or xf.get('rot','0')!='0':return None
        off=xf.find('{'+NS['a']+'}off');ext=xf.find('{'+NS['a']+'}ext')
        if off is None or ext is None:return None
        return tuple(float(n.get(k,'0')) for n,k in ((off,'x'),(off,'y'),(ext,'cx'),(ext,'cy')))
    shapes=list(tree)
    for index,shape in enumerate(shapes):
        body=shape.find('{'+DSP+'}txBody');props=shape.find('{'+DSP+'}spPr');box=bounds(shape)
        if body is None or props is None or box is None or props.find('{'+NS['a']+'}noFill') is None:continue
        bp=body.find('{'+NS['a']+'}bodyPr');anchor=bp.get('anchor','t') if bp is not None else 't'
        if anchor not in ('t','b'):continue
        x,y,w,h=box
        if min(w,h)<=0:continue
        for other in shapes[index+1:]:
            if other.find('{'+DSP+'}txBody') is not None:continue
            rect=bounds(other);paint=other.find('{'+DSP+'}spPr/{'+NS['a']+'}solidFill')
            if rect is None or paint is None:continue
            a,b,c,d=rect
            if not (0<c<=w/2 and 0<d<=h/2 and x<=a and a+c<=x+w and y<=b and b+d<=y+h):continue
            if not (x+w*.25<a+c/2<x+w*.75):continue
            if anchor=='b' and b+d/2<=y+h/2:
                shape.set('data-text-safe-top',str(max(float(shape.get('data-text-safe-top','0')),(b+d-y)/9525)))
            elif anchor=='t' and b>=y+h/2:
                shape.set('data-text-safe-bottom',str(max(float(shape.get('data-text-safe-bottom','0')),(y+h-b)/9525)))

def cached_drawing(archive,frame,slide_rels):
    from .scene import relationships
    ids=frame.find('.//{'+DGM+'}relIds')
    if ids is None:return None
    data=slide_rels.get(ids.get('{'+NS['r']+'}dm'))
    if not data or data['external']:raise ValueError('Отсутствуют встроенные данные SmartArt.')
    doc=E.fromstring(archive.read(data['target']))
    ext=doc.find('.//{'+DSP+'}dataModelExt')
    if ext is None or not ext.get('relId'):raise ValueError('В SmartArt нет сохранённого представления. Нужен импорт схемы с готовой раскладкой.')
    # Office stores this relationship on the containing slide. Some producers
    # put it on the data part; resolve only an explicit, correctly typed edge.
    rid=ext.get('relId');drawing=slide_rels.get(rid)
    if not drawing or drawing.get('type')!='diagramDrawing':drawing=relationships(archive,data['target']).get(rid)
    if not drawing or drawing['external'] or drawing.get('type')!='diagramDrawing':raise ValueError('Не найдено сохранённое представление SmartArt по его связи.')
    root=E.fromstring(archive.read(drawing['target']));tree=root.find('{'+DSP+'}spTree')
    if tree is None or not len(tree):raise ValueError('Сохранённое представление SmartArt пусто.')
    tree=copy.deepcopy(tree)
    text_clearance(tree)
    points={p.get('modelId'):p for p in doc.findall('{'+DGM+'}ptLst/{'+DGM+'}pt')}
    colors_rel=slide_rels.get(ids.get('{'+NS['r']+'}cs'))
    colors=E.fromstring(archive.read(colors_rel['target'])) if colors_rel and not colors_rel['external'] else None
    labels={p.get('name'):p for p in colors.findall('{'+DGM+'}styleLbl')} if colors is not None else {}
    for shape in tree.iter('{'+DSP+'}sp'):
        point=points.get(shape.get('modelId'));pr=point.find('{'+DGM+'}prSet') if point is not None else None
        label=labels.get(pr.get('presStyleLbl')) if pr is not None else None
        fills=label.find('{'+DGM+'}txFillClrLst') if label is not None else None
        if fills is not None and len(fills):
            index=int(pr.get('presStyleIdx','0'));color=fills[index%len(fills)]
            ref=shape.find('{'+DSP+'}style/{'+NS['a']+'}fontRef')
            if ref is not None:
                for old in list(ref):ref.remove(old)
                ref.append(copy.deepcopy(color))
    # The background and whole-diagram border live in the data part, not in
    # the persisted shape tree. Recreate them at the frame's native extent.
    bg=doc.find('{'+DGM+'}bg');whole=doc.find('{'+DGM+'}whole')
    extent=frame.find('p:xfrm/a:ext',NS)
    if extent is None:extent=frame.find('p:xfrm/p:ext',NS)
    if extent is not None and (bg is not None or whole is not None):
        sp=E.Element('{'+DSP+'}sp');nv=E.SubElement(sp,'{'+DSP+'}nvSpPr');E.SubElement(nv,'{'+DSP+'}cNvPr',{'id':'background'})
        props=E.SubElement(sp,'{'+DSP+'}spPr');xf=E.SubElement(props,'{'+NS['a']+'}xfrm');E.SubElement(xf,'{'+NS['a']+'}off',{'x':'0','y':'0'});E.SubElement(xf,'{'+NS['a']+'}ext',dict(extent.attrib));E.SubElement(props,'{'+NS['a']+'}prstGeom',{'prst':'rect'})
        for source in (bg,whole):
            if source is not None:
                for node in source:props.append(copy.deepcopy(node))
        tree.insert(0,sp)
    for index,node in enumerate(tree.iter()):
        if index>50000:raise ValueError('SmartArt содержит слишком много элементов.')
        if node.tag.startswith('{'+DSP+'}'):node.tag='{'+NS['p']+'}'+node.tag.split('}')[-1]
        # Cached SmartArt routinely repeats cNvPr id=0 for every node.
        if node.tag=='{'+NS['p']+'}cNvPr':node.set('id',f'node-{index}')
    return drawing['target'],tree,relationships(archive,drawing['target'])
