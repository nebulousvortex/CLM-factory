"""Build the portable Windows distribution; no installers run on the user's PC."""
import argparse
import hashlib
import importlib.metadata
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tomllib
import urllib.request
import zipfile

from build_ffmpeg import download

ROOT = Path(__file__).resolve().parents[1]


def archive_tree(folder, target):
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for file in sorted(folder.rglob('*')):
            if file.is_file():
                archive.write(file, file.relative_to(folder.parent))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--media', type=Path, required=True)
    parser.add_argument('--output', type=Path, default=ROOT / 'artifacts')
    args = parser.parse_args()
    if os.name != 'nt':
        parser.error('Build the Windows package on Windows.')
    if sys.version_info[:2] != (3, 14):
        parser.error('Use Python 3.14 to match the bundled runtime and native wheels.')
    metadata = tomllib.loads((ROOT / 'pyproject.toml').read_text(encoding='utf-8'))
    subprocess.run(['git', 'diff', '--quiet'], cwd=ROOT, check=True)
    subprocess.run(['git', 'diff', '--cached', '--quiet'], cwd=ROOT, check=True)
    version = metadata['project']['version']
    base = args.output.resolve()
    folder = base / ('CLM-factory-' + version + '-windows-x64')
    if folder.exists():
        parser.error('Output already exists; choose an empty output directory.')
    folder.mkdir(parents=True)
    files = subprocess.check_output(['git', 'ls-files', '--cached', '-z'], cwd=ROOT).decode().split('\0')
    for name in filter(None, files):
        path = Path(name)
        if any(part in ('storage', 'node_modules', '.git', '.venv', 'output', '.cache', 'artifacts') for part in path.parts) or 'gothampro' in name.lower():
            raise ValueError('Private file in source list: ' + name)
        target = folder / path
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / path, target)
    shutil.copytree(ROOT / 'dist', folder / 'dist')
    runtime = folder / 'runtime'
    runtime.mkdir()
    cache = ROOT / '.cache/portable'
    cache.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((ROOT / 'desktop/dependencies.json').read_text())
    python = download(manifest['python'], cache)
    with zipfile.ZipFile(python) as archive:
        archive.extractall(runtime)
    pth = next(runtime.glob('python*._pth'))
    stdlib = next(runtime.glob('python*.zip')).name
    pth.write_text(stdlib + '\n.\nLib/site-packages\n..\nimport site\n')
    packages = runtime / 'Lib/site-packages'
    subprocess.run([sys.executable, '-m', 'pip', 'install', '--disable-pip-version-check',
                    '--require-hashes', '--only-binary=:all:', '--no-compile', '--target', str(packages),
                    '-r', str(ROOT / 'requirements-windows.txt')], check=True)
    subprocess.run([str(runtime / 'python.exe'), '-c',
                    'import fastapi,sqlalchemy,alembic,PIL,fontTools,pymupdf,mcp,win32api;'
                    'print("Bundled imports ready")'], check=True)
    (folder / 'bin').mkdir()
    shutil.copy2(args.media / 'ffmpeg.exe', folder / 'bin/ffmpeg.exe')
    subprocess.run([str(folder / 'bin/ffmpeg.exe'), '-version'], check=True, stdout=subprocess.DEVNULL)
    (folder / 'BUILD-INFO.json').write_text(json.dumps({
        'version': version,
        'commit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
        'python': manifest['python'],
        'ffmpegSha256': hashlib.sha256((folder / 'bin/ffmpeg.exe').read_bytes()).hexdigest()
    }, indent=2) + '\n')
    (folder / 'licenses').mkdir()
    shutil.copy2(args.media / 'FFmpeg-LICENSE.txt', folder / 'licenses/FFmpeg-LICENSE.txt')
    npm = shutil.which('npm.cmd') or shutil.which('npm')
    installed = subprocess.check_output([npm, 'ls', '--omit=dev', '--all', '--parseable'], cwd=ROOT, text=True)
    frontend = []
    for line in installed.splitlines():
        package = Path(line)
        if package.resolve() == ROOT or not (package / 'package.json').is_file():
            continue
        info = json.loads((package / 'package.json').read_text(encoding='utf-8'))
        destination = folder / 'licenses/npm' / (info['name'].replace('/', '_') + '-' + info['version'])
        destination.mkdir(parents=True, exist_ok=True)
        notices = [file for file in package.iterdir() if file.is_file() and file.name.lower().startswith(('license', 'licence', 'copying', 'notice', 'copyright'))]
        if not notices:
            raise ValueError('Missing frontend license: ' + info['name'])
        for notice in notices:
            shutil.copy2(notice, destination / notice.name)
        frontend.append({'name': info['name'], 'version': info['version'], 'license': info.get('license')})
    (folder / 'licenses/npm/index.json').write_text(json.dumps(frontend, indent=2) + '\n')
    source_folder = base / ('CLM-factory-' + version + '-dependency-sources')
    source_folder.mkdir()
    records = []
    for key in ('ffmpeg', 'x264', 'webp'):
        source = args.media / manifest[key]['file']
        if hashlib.sha256(source.read_bytes()).hexdigest() != manifest[key]['sha256']:
            raise ValueError('Media source checksum mismatch')
        shutil.copy2(source, source_folder / source.name)
        records.append(manifest[key])
        with tarfile.open(source) as archive:
            for entry in archive.getmembers():
                path = Path(entry.name)
                if entry.isfile() and len(path.parts) == 2 and path.name.upper().startswith(('COPYING', 'LICENSE', 'PATENTS', 'AUTHORS')):
                    with archive.extractfile(entry) as input:
                        (folder / 'licenses' / (key + '-' + path.name)).write_bytes(input.read())
    mupdf = download(manifest['mupdf'], cache)
    shutil.copy2(mupdf, source_folder / mupdf.name)
    records.append(manifest['mupdf'])
    # Preserve the source distributions of bundled Python packages alongside the binary release.
    for distribution in importlib.metadata.distributions(path=[str(packages)]):
        name, package_version = distribution.metadata['Name'], distribution.version
        if name.lower() == 'pymupdf' and package_version != manifest['mupdf']['version']:
            raise ValueError('Update the matching MuPDF source before changing PyMuPDF.')
        if name.lower() == 'pywin32':
            record = manifest['pywin32']
            if package_version != record['version']:
                raise ValueError('Update the pinned pywin32 source before changing pywin32.')
        else:
            with urllib.request.urlopen('https://pypi.org/pypi/' + name + '/' + package_version + '/json', timeout=60) as response:
                info = json.load(response)
            sources = [file for file in info['urls'] if file['packagetype'] == 'sdist']
            if not sources:
                raise ValueError('No matching source distribution: ' + name)
            source = sources[0]
            record = {'file': source['filename'], 'url': source['url'], 'sha256': source['digests']['sha256']}
        source_file = download(record, cache)
        shutil.copy2(source_file, source_folder / source_file.name)
        records.append(record)
    shutil.copytree(ROOT / 'tools', source_folder / 'tools', ignore=shutil.ignore_patterns('__pycache__'))
    shutil.copytree(ROOT / 'desktop', source_folder / 'desktop')
    (source_folder / 'sources.json').write_text(json.dumps(records, indent=2) + '\n')
    (folder / 'licenses/sources.json').write_text(json.dumps(records, indent=2) + '\n')
    (source_folder / 'BUILDING.txt').write_text(
        'The application source archive contains the build recipes in tools/ and desktop/.\n'
        'FFmpeg: on Ubuntu install mingw-w64, nasm, cmake and pkg-config, then run\n'
        'python tools/build_ffmpeg.py --output .cache/windows-media\n'
        'Windows package: build the frontend with npm ci and npm run build, then run\n'
        'python tools/build_windows.py --media .cache/windows-media\n'
        'sources.json records the exact source downloads and their SHA-256 digests.\n'
        'MuPDF includes its third-party sources in the matching source archive.\n')
    # Compiler and GUI framework are Windows build/system components, not user-installed Python packages.
    compiler = Path(os.environ['WINDIR']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    assembly = folder / 'desktop/Version.cs'
    assembly.write_text('using System.Reflection;\n[assembly: AssemblyTitle("CLM Factory")]\n'
                        '[assembly: AssemblyProduct("CLM Factory")]\n[assembly: AssemblyCompany("nebulousvortex")]\n'
                        '[assembly: AssemblyVersion("' + version + '.0")]\n'
                        '[assembly: AssemblyInformationalVersion("' + version + '")]\n')
    icon = folder / 'desktop/app.ico'
    subprocess.run([str(runtime / 'python.exe'), '-c',
        'from PIL import Image,ImageDraw,ImageFont;import sys;'
        'im=Image.new("RGBA",(256,256));d=ImageDraw.Draw(im);d.rounded_rectangle((0,0,255,255),radius=36,fill="#213a59");'
        'font=ImageFont.truetype(sys.argv[1],190);d.text((128,128),"C",font=font,anchor="mm",fill="white");'
        'im.save(sys.argv[2],sizes=[(16,16),(32,32),(48,48),(64,64),(256,256)])',
        str(folder / 'assets/fonts/LiberationSans-Regular.ttf'), str(icon)], check=True)
    subprocess.run([str(compiler), '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/debug-',
                    '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll',
                    '/win32manifest:' + str(folder / 'desktop/app.manifest'), '/win32icon:' + str(icon),
                    '/out:' + str(folder / 'CLM Factory.exe'), str(folder / 'desktop/Launcher.cs'), str(assembly)], check=True)
    (folder / 'START-HERE.txt').write_text(
        'CLM Factory ' + version + '\n\nExtract the whole ZIP, then open CLM Factory.exe.\n'
        'The studio opens in your browser. Close its launcher window to stop it.\n'
        'Projects are kept in %LOCALAPPDATA%\\CLMFactory\\storage, outside this folder.\n'
        'Python, the web interface, FFmpeg, PDF and local MCP support are included.\n'
        'For MCP setup, see docs/MCP-PILOT.md.\n'
        'Windows 10/11 x64. No administrator access is required.\n\n'
        'The executable is unsigned; Windows may display a publisher warning.\n'
        'Source code and licenses are included. Dependency sources accompany this release.\n', encoding='utf-8')
    archive_tree(folder, base / (folder.name + '.zip'))
    archive_tree(source_folder, base / (source_folder.name + '.zip'))
    archives = sorted(base.glob('*.zip'))
    (base / 'SHA256SUMS.txt').write_text(''.join(hashlib.sha256(file.read_bytes()).hexdigest() + '  ' + file.name + '\n' for file in archives))
    print('Portable build:', folder)


if __name__ == '__main__':
    main()
