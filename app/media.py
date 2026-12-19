"""Deduplicated, bounded media optimization shared by every slide."""
from __future__ import annotations
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
from .external import background_options

class MediaStore:
    def __init__(self, directory, archive):
        self.directory=Path(directory);self.archive=archive;self.folder=self.directory/'assets/media';self.folder.mkdir(parents=True,exist_ok=True)
        self.cache={};self.records=[];self.ffmpeg=shutil.which('ffmpeg')
        report=self.directory/'assets/media-report.json'
        try:self.previous={r['hash']:r for r in json.loads(report.read_text(encoding='utf-8'))['files']}
        except (FileNotFoundError,KeyError,json.JSONDecodeError):self.previous={}
    def add(self, target):
        if target in self.cache:return self.cache[target]
        return self.add_bytes(target, self.archive.read(target))

    def add_bytes(self, target, raw, *, attachment=False):
        digest=hashlib.sha256(raw).hexdigest()[:24]
        ext=Path(target).suffix.lower();dest=self.folder/(digest+ext)
        existing=next((r for r in self.records if r['hash']==digest),None)
        if existing:self.cache[target]=existing;return existing
        previous=self.previous.get(digest)
        if previous:
            name=Path(previous['file']);file=self.directory/'assets'/name
            if len(name.parts)==2 and name.parts[0]=='media' and file.is_file() and file.stat().st_size==previous['bytes']:
                poster=previous.get('poster')
                if not poster or (self.directory/'assets'/poster).is_file():self.cache[target]=previous;self.records.append(previous);return previous
        kind='image';notes=[];poster=None;width=height=None;duration=None
        if ext in ('.emf','.wmf'):
            from .metafiles import rasterize
            dest=self.folder/(digest+'.webp');(width,height),actual,backend=rasterize(raw,dest)
            notes.append(f'{actual[1:].upper()} → WebP ({backend})')
        elif ext in ('.gif','.png','.jpg','.jpeg','.bmp','.tif','.tiff','.webp'):
            from PIL import Image
            with Image.open(io.BytesIO(raw)) as image:
                if attachment and image.format != ext[1:].upper():
                    raise ValueError('Формат изображения не соответствует расширению.')
                width,height=image.size
                if width*height>80_000_000:raise ValueError('Изображение превышает 80 мегапикселей')
                animated=getattr(image,'is_animated',False)
                if animated:
                    alpha=False
                    for frame in sorted({0, image.n_frames//2, image.n_frames-1}):
                        image.seek(frame)
                        if image.convert('RGBA').getchannel('A').getextrema()[0]<255:alpha=True
                    image.seek(0);poster=self.folder/(digest+'-poster.webp')
                    preview=image.convert('RGBA');preview.thumbnail((1920,1920));preview.save(poster,quality=88,method=4)
                    if not self.ffmpeg:
                        raise ValueError('Для сохранения и сжатия анимированных GIF нужен FFmpeg на сервере')
                    with tempfile.TemporaryDirectory(prefix='clm-media-') as temporary:
                        source=Path(temporary)/('input'+ext);source.write_bytes(raw)
                        scale="scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"
                        dest=self.folder/(digest+('.webp' if alpha else '.mp4'))
                        command=[self.ffmpeg,'-v','error','-y']
                        if attachment:command+=['-protocol_whitelist','file','-f','gif' if ext=='.gif' else 'apng']
                        command+=['-i',str(source),'-an','-vf',scale]
                        command+=['-c:v','libwebp_anim','-quality','86','-loop','0'] if alpha else ['-c:v','libx264','-preset','medium','-crf','24','-pix_fmt','yuv420p','-movflags','+faststart']
                        command.append(str(dest))
                        run=subprocess.run(command,capture_output=True,timeout=240,**background_options())
                        if run.returncode or not dest.exists():raise ValueError('FFmpeg: '+run.stderr.decode(errors='replace')[-400:])
                        kind='animated-image' if alpha else 'video'
                        # Do not replace an animation with a static frame on encoder failure.
                        if dest.stat().st_size>len(raw) and alpha:
                            dest=self.folder/(digest+ext);dest.write_bytes(raw);notes.append('Оригинальная анимация компактнее WebP; сохранена без перекодирования.')
                else:
                    image=image.convert('RGBA') if image.mode in ('RGBA','P','LA') or 'transparency' in image.info else image.convert('RGB')
                    image.thumbnail((2560,2560))
                    dest=self.folder/(digest+'.webp');image.save(dest,quality=90,method=6)
                    if dest.stat().st_size>len(raw) and ext in ('.png','.jpg','.jpeg','.webp'):
                        dest.unlink();dest=self.folder/(digest+ext);dest.write_bytes(raw)
        elif ext in ('.mp4','.mov','.avi','.wmv','.m4v','.mpeg','.mpg','.webm'):
            if not self.ffmpeg:raise ValueError('Для видео нужен FFmpeg на сервере')
            with tempfile.TemporaryDirectory(prefix='clm-video-') as temporary:
                source=Path(temporary)/('input'+ext);source.write_bytes(raw);dest=self.folder/(digest+'.mp4')
                command=[self.ffmpeg,'-v','error','-y']
                if attachment:command+=['-protocol_whitelist','file','-f','mov']
                command+=['-i',str(source),'-vf',"scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",'-c:v','libx264','-crf','23','-preset','medium','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',str(dest)]
                run=subprocess.run(command,capture_output=True,timeout=300,**background_options())
                if run.returncode:raise ValueError('Не удалось преобразовать видео')
                poster=self.folder/(digest+'-poster.webp')
                subprocess.run([self.ffmpeg,'-v','error','-y','-i',str(dest),'-frames:v','1',str(poster)],capture_output=True,timeout=30,check=True,**background_options())
            kind='video'
        else:
            dest.write_bytes(raw)
        record={'source':target,'hash':digest,'file':'media/'+dest.name,'kind':kind,'originalBytes':len(raw),'bytes':dest.stat().st_size,'width':width,'height':height,'notes':notes}
        if poster and poster.exists():record['poster']='media/'+poster.name
        self.cache[target]=record;self.records.append(record);return record
    def finish(self):
        report={'originalBytes':sum(r['originalBytes'] for r in self.records),'optimizedBytes':sum(r['bytes'] for r in self.records),'files':self.records}
        (self.directory/'assets/media-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
        return report

def prepare_font(directory):
    from .fonts import default_font, FONT_DIR
    from fontTools.ttLib import TTFont
    source = default_font()
    target = Path(directory) / 'assets/fonts'
    target.mkdir(exist_ok=True, parents=True)
    cached = source.with_suffix('.woff2')
    output = target / 'clm-default.woff2'
    if cached.is_file():
        shutil.copy2(cached, output)
    else:
        with TTFont(source) as font:
            font.flavor = 'woff2'
            font.save(output)
    if source.name == 'LiberationSans-Regular.ttf':
        shutil.copy2(FONT_DIR / 'OFL-Liberation.txt', target / 'OFL-Liberation.txt')
