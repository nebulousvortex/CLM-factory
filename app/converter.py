"""Local PPTX inspection, PDF rendering, and offline reveal.js packaging."""
from __future__ import annotations
import html
import json
from pathlib import Path
import shutil
import uuid
import zipfile
import xml.etree.ElementTree as ET
from .navigation import validate_navigation
from .attachments import layer_markup, media_slide_layer, project_slides, validate_layers, validate_media_slides
from .portal import validate_portal_package

ROOT = Path(__file__).resolve().parents[1]
NS = {'p': 'http://schemas.openxmlformats.org/presentationml/2006/main',
      'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
      'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}

def inspect_pptx(path: Path) -> dict:
    with zipfile.ZipFile(path) as archive:
        members = archive.infolist()
        if len(members) > 30000 or sum(x.file_size for x in members) > 2_000_000_000:
            raise ValueError('PPTX слишком большой после распаковки (лимит 2 ГБ / 30 000 файлов).')
        presentation = ET.fromstring(archive.read('ppt/presentation.xml'))
        rels = ET.fromstring(archive.read('ppt/_rels/presentation.xml.rels'))
        targets = {r.get('Id'): r.get('Target') for r in rels}
        size = presentation.find('p:sldSz', NS)
        slides = []
        for index, slide_id in enumerate(presentation.findall('p:sldIdLst/p:sldId', NS), 1):
            target = targets[slide_id.get('{%s}id' % NS['r'])]
            import posixpath
            source = posixpath.normpath(posixpath.join('ppt', target)) if not target.startswith('/') else target.lstrip('/')
            doc = ET.fromstring(archive.read(source))
            texts = [t.text for t in doc.findall('.//a:t', NS) if t.text]
            effects = len(doc.findall('.//p:anim', NS)) + len(doc.findall('.//p:animEffect', NS)) + len(doc.findall('.//p:animMotion', NS))
            media = len(doc.findall('.//a:videoFile', NS)) + len(doc.findall('.//a:audioFile', NS))
            rel_name = posixpath.join(posixpath.dirname(source), '_rels', posixpath.basename(source) + '.rels')
            links = []
            if rel_name in archive.namelist():
                for rel in ET.fromstring(archive.read(rel_name)):
                    if rel.get('Type', '').endswith('/hyperlink'):
                        links.append(rel.get('Target', ''))
                    if rel.get('Type', '').endswith('/image') and rel.get('Target', '').lower().endswith('.gif'):
                        media += 1
            slides.append({'id': f's{index:03}', 'number': index, 'title': (texts[0][:120] if texts else f'Слайд {index}'),
                           'text': '\n'.join(texts), 'effects': effects, 'timing': doc.find('p:timing', NS) is not None,
                           'media': media, 'links': len(links), 'source': source})
        if not slides or len(slides) > 500:
            raise ValueError('Поддерживается от 1 до 500 слайдов.')
        width, height = int(size.get('cx')), int(size.get('cy'))
        return {'slides': slides, 'width': width, 'height': height}

def render_pdf(pdf: Path, project: Path, count: int, progress) -> None:
    import fitz
    assets = project / 'assets'
    assets.mkdir(exist_ok=True)
    with fitz.open(pdf) as document:
        if document.needs_pass:
            raise ValueError('PDF защищён паролем. Загрузите PDF без пароля.')
        if len(document) != count:
            raise ValueError(f'В PPTX {count} слайдов, в PDF {len(document)} страниц. Нужен PDF из той же версии PPTX.')
        # An image element isolates SVG IDs and embedded markup from the player DOM.
        for i, page in enumerate(document):
            if not 0 < page.rect.width <= 15000 or not 0 < page.rect.height <= 15000:
                raise ValueError('Недопустимый размер страницы PDF.')
            (assets / f'{i+1:03}.svg').write_text(page.get_svg_image(text_as_path=True), encoding='utf-8')
            page.get_pixmap(matrix=fitz.Matrix(320 / page.rect.width, 320 / page.rect.width), alpha=False).save(assets / f'{i+1:03}.png')
            progress(i + 1, count)

def validate_settings(raw: dict, project: dict) -> dict:
    title = str(raw.get('title', project['name'])).strip()[:150] or project['name']
    transition = raw.get('transition', 'slide')
    if transition not in {'none', 'fade', 'slide', 'convex', 'concave', 'zoom'}:
        raise ValueError('Неизвестный переход.')
    media_slides = validate_media_slides(raw.get('mediaSlides', []), project)
    slide_ids = [s['id'] for s in project_slides(project, media_slides)]
    order = raw.get('order', slide_ids)
    available = set(slide_ids)
    if not isinstance(order, list) or not 1 <= len(order) <= 500 or any(not isinstance(x, str) or x not in available for x in order) or len(set(order)) != len(order):
        raise ValueError('Выберите хотя бы один слайд без повторов.')
    settings = {'title': title, 'transition': transition, 'order': order, 'analytics': bool(raw.get('analytics', True)), 'allowPartial':raw.get('allowPartial') is True,'navigation':validate_navigation(raw.get('navigation'),order)}
    if media_slides:
        settings['mediaSlides'] = media_slides
    if layers := validate_layers(raw.get('layers', []), project, available):
        settings['layers'] = layers
    return settings

def presentation_data(project: dict, directory: Path, settings: dict, asset_base="assets/") -> dict:
    settings = validate_settings(settings, project)
    slides = project_slides(project, settings.get('mediaSlides', []))
    selected=[s for s in slides if s['id'] in settings['order']]
    if project.get('mode')=='native' and project.get('engineVersion',0)<2:
        raise ValueError('Этот проект создан старым импортёром. Нажмите «Обновить импорт» перед сборкой.')
    errors=[i for s in selected for i in s.get('issues',[]) if i['severity']=='error']
    if errors and not settings['allowPartial']:
        raise ValueError(f'Импорт содержит {len(errors)} неподдержанных элементов. Изучите отчёт совместимости; экспорт с потерями требует явного выбора.')
    slides_by_id = {s['id']: s for s in slides}
    sections = []
    manifest = []
    resources=set()
    width, height = project['width'] / 9525, project['height'] / 9525
    layers = {}
    for layer in settings.get('layers', []):
        layers.setdefault(layer['slideId'], []).append(layer)
    for slide_id in settings['order']:
        slide = slides_by_id[slide_id]
        record={'id':slide_id,'number':len(manifest)+1,'sourceNumber':slide['number'],'source':slide['source'],'title':slide['title']}
        if slide.get('mediaAssetId'):
            overlay = layer_markup(
                [media_slide_layer(slide), *layers.get(slide_id, [])],
                project['attachments'], asset_base, resources, width, height,
            )
            sections.append(
                f'<section data-slide-id="{slide_id}"><div class="clm-scene clm-media-slide" '
                f'style="width:{width}px;height:{height}px">{overlay}</div></section>'
            )
            record.update(sourceNumber=None, mediaAssetId=slide['mediaAssetId'])
        elif slide.get('sceneVersion')==2:
            scene=json.loads((directory/'assets'/f"{slide['number']:03}.scene.json").read_text(encoding='utf-8'))
            markup=scene['html'].replace('"media/', '"' + asset_base + 'media/')
            if slide_id in layers:
                overlay = layer_markup(layers[slide_id], project['attachments'], asset_base, resources, width, height)
                markup = markup.removesuffix('</div>') + overlay + '</div>'
            sections.append(f'<section data-slide-id="{slide_id}">'+markup+'</section>')
            record['timeline']=scene['timeline'];record['issues']=scene['issues'];resources.update(scene['resources'])
        else:
            if slide_id in layers:
                raise ValueError('Обновите импорт слайда для добавления медиаслоёв.')
            filename=f"{slide['number']:03}.svg";resources.add(filename)
            sections.append(f'<section data-slide-id="{slide_id}"><img class="slide-art" data-src="{asset_base}{filename}" alt="{html.escape(slide["title"],quote=True)}"></section>')
        manifest.append(record)
    config = {'id': project['id'], **settings, 'engineVersion': project.get('engineVersion', 1),
              'width': width, 'height': height, 'slides': manifest}
    return {'settings': settings, 'selected': selected, 'errors': errors, 'sections': sections,
            'config': config, 'resources': resources}


def preview_document(project: dict, directory: Path, settings: dict) -> str:
    asset_base = f"/files/{project['id']}/assets/"
    data = presentation_data(project, directory, settings, asset_base)
    config = {**data['config'], 'analytics': False, 'studioPreview': True}
    template = (ROOT / 'app/player.html').read_text(encoding='utf-8')
    template = template.replace('src="config.js"', 'data-config="inline"')
    for name in ('vendor/reset.css', 'vendor/reveal.css', 'player.css', 'vendor/reveal.js',
                 'scene-runtime.js', 'navigation.js', 'player.js'):
        template = template.replace(f'"{name}"', f'"/runtime/{name}"')
    font = 'clm-default.woff2' if (directory/'assets/fonts/clm-default.woff2').is_file() else 'GothamPro.woff2'
    css = (ROOT/'app/player/scene.css').read_text(encoding='utf-8')
    css = css.replace("url('fonts/clm-default.woff2')", f"url('{asset_base}fonts/{font}')")
    template = template.replace('<link rel="stylesheet" href="scene.css">', '<style>'+css+'</style>')
    encoded = json.dumps(config, ensure_ascii=True).replace('<', '\\u003c')
    template = template.replace('<script data-config="inline"></script>', '<script>window.CLM_CONFIG='+encoded+';</script>')
    return template.replace('{{TITLE}}', html.escape(data['settings']['title'])).replace('{{SLIDES}}', '\n'.join(data['sections']))


def build(project: dict, directory: Path, settings: dict) -> Path:
    data = presentation_data(project, directory, settings)
    settings, selected, errors = data['settings'], data['selected'], data['errors']
    sections, resources = data['sections'], data['resources']
    build_id = uuid.uuid4().hex[:12]
    destination = directory / 'builds' / build_id
    package = destination / 'presentation'
    package.mkdir(parents=True)
    shutil.copytree(ROOT / 'vendor' / 'reveal', package / 'vendor')
    shutil.copytree(ROOT / 'app' / 'player', package, dirs_exist_ok=True)
    (package / 'assets').mkdir()
    for resource in resources:
        source=(directory/'assets'/resource).resolve()
        if not source.is_relative_to((directory/'assets').resolve()):raise ValueError('Недопустимый путь ресурса')
        target=package/'assets'/resource;target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(source,target)
    # Keep the font used during import: switching local fonts must not change an existing deck.
    fonts = directory / 'assets/fonts'
    imported = fonts / 'clm-default.woff2'
    if not imported.is_file():
        imported = fonts / 'GothamPro.woff2'
    if imported.is_file():
        target = package / 'assets/fonts'
        target.mkdir(parents=True, exist_ok=True)
        shutil.copy2(imported, target / 'clm-default.woff2')
        notice = fonts / 'OFL-Liberation.txt'
        if notice.is_file():
            shutil.copy2(notice, target / notice.name)
    else:
        from .media import prepare_font
        prepare_font(package)
    css=package/'scene.css';css.write_text(css.read_text(encoding='utf-8').replace("url('fonts/","url('assets/fonts/"),encoding='utf-8')
    config = data['config']
    (package / 'config.js').write_text('window.CLM_CONFIG=' + json.dumps(config, ensure_ascii=True).replace('<', '\\u003c') + ';', encoding='utf-8')
    template = (ROOT / 'app' / 'player.html').read_text(encoding='utf-8')
    (package / 'index.html').write_text(template.replace('{{TITLE}}', html.escape(settings['title'])).replace('{{SLIDES}}', '\n'.join(sections)), encoding='utf-8')
    (package / 'manifest.json').write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding='utf-8')
    (package/'IMPORT-REPORT.json').write_text(json.dumps({'engineVersion':project.get('engineVersion',1),'slides':[{'id':s['id'],'source':s['source'],'issues':s.get('issues',[]),'animationBehaviors':s.get('animationCount',0)} for s in selected],'media':project.get('mediaReport',{}),'partialExport':bool(errors)},ensure_ascii=False,indent=2),encoding='utf-8')
    (package / 'IMPORT-REPORT.txt').write_text(project['warning'] + '\n\n' + '\n'.join(f"{s['number']}: " + '; '.join(s.get('warnings', [])) for s in selected if s.get('warnings')), encoding='utf-8')
    (package/'licenses').mkdir()
    for name in ('LICENSE','NOTICE'):shutil.copy2(ROOT/'vendor/drawingml'/name,package/'licenses'/('drawingml-'+name))
    shutil.copy2(ROOT / 'docs' / 'CLMEvents.md', package / 'CLMEvents.md')
    shutil.copy2(ROOT / 'docs' / 'PORTAL-INTEGRATION.md', package / 'PORTAL-INTEGRATION.md')
    zip_path = destination / 'presentation.zip'
    with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as archive:
        for file in package.rglob('*'):
            if file.is_file():
                archive.write(file, file.relative_to(destination))
    portal_report=validate_portal_package(zip_path)
    (destination/'build-report.json').write_text(json.dumps({'portal':portal_report,'zipBytes':zip_path.stat().st_size,'assetBytes':sum((package/'assets'/r).stat().st_size for r in resources),'uniqueResources':len(resources),'animationBehaviors':sum(s.get('animationCount',0) for s in selected),'issues':len(errors)},indent=2),encoding='utf-8')
    return destination
