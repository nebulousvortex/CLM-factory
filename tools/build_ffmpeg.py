"""Cross-build the Windows media helper from pinned, redistributable sources."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]


def download(record, cache):
    target = cache / record['file']
    if not target.exists():
        request = urllib.request.Request(record['url'], headers={'User-Agent': 'CLM-Factory-build'})
        with urllib.request.urlopen(request, timeout=180) as response, target.open('wb') as output:
            shutil.copyfileobj(response, output)
    if hashlib.sha256(target.read_bytes()).hexdigest() != record['sha256']:
        raise ValueError('Checksum mismatch: ' + target.name)
    return target


def main():
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    work = ROOT / '.cache/ffmpeg-build'
    cache = ROOT / '.cache/portable'
    cache.mkdir(parents=True, exist_ok=True)
    work.mkdir(parents=True, exist_ok=True)
    prefix = work / 'prefix'
    manifest = json.loads((ROOT / 'desktop/dependencies.json').read_text())
    sources = {}
    for key in ('x264', 'webp', 'ffmpeg'):
        archive = download(manifest[key], cache)
        target = work / key
        if not target.exists():
            with tarfile.open(archive) as source:
                names = {Path(member.name).parts[0] for member in source.getmembers()}
                if len(names) != 1:
                    raise ValueError('Expected one source directory')
                extract = work / ('extract-' + key)
                extract.mkdir(exist_ok=True)
                source.extractall(extract, filter='data')
            shutil.move(str(extract / next(iter(names))), str(target))
        sources[key] = target
    jobs = str(min(os.cpu_count() or 2, 4))
    env = os.environ.copy()
    env['PKG_CONFIG_LIBDIR'] = str(prefix / 'lib/pkgconfig')
    env['PKG_CONFIG_PATH'] = env['PKG_CONFIG_LIBDIR']

    def run(arguments, directory):
        subprocess.run(arguments, cwd=directory, env=env, check=True)

    run(['./configure', '--host=x86_64-w64-mingw32', '--cross-prefix=x86_64-w64-mingw32-',
         '--prefix=' + str(prefix), '--enable-static', '--disable-cli', '--disable-opencl'], sources['x264'])
    run(['make', '-j' + jobs], sources['x264'])
    run(['make', 'install'], sources['x264'])
    build = sources['webp'] / 'build'
    run(['cmake', '-S', '.', '-B', str(build), '-DCMAKE_SYSTEM_NAME=Windows',
         '-DCMAKE_C_COMPILER=x86_64-w64-mingw32-gcc', '-DCMAKE_CXX_COMPILER=x86_64-w64-mingw32-g++',
         '-DCMAKE_RC_COMPILER=x86_64-w64-mingw32-windres', '-DCMAKE_INSTALL_PREFIX=' + str(prefix),
         '-DBUILD_SHARED_LIBS=OFF', '-DWEBP_BUILD_ANIM_UTILS=OFF', '-DWEBP_BUILD_CWEBP=OFF',
         '-DWEBP_BUILD_DWEBP=OFF', '-DWEBP_BUILD_GIF2WEBP=OFF', '-DWEBP_BUILD_IMG2WEBP=OFF',
         '-DWEBP_BUILD_VWEBP=OFF', '-DWEBP_BUILD_WEBPINFO=OFF', '-DWEBP_BUILD_WEBPMUX=OFF'], sources['webp'])
    run(['cmake', '--build', str(build), '--target', 'install', '-j', jobs], sources['webp'])
    run(['./configure', '--target-os=mingw32', '--arch=x86_64', '--enable-cross-compile',
         '--cross-prefix=x86_64-w64-mingw32-', '--pkg-config=pkg-config', '--pkg-config-flags=--static',
         '--extra-cflags=-I' + str(prefix / 'include'), '--extra-ldflags=-L' + str(prefix / 'lib') + ' -static',
         '--disable-autodetect', '--disable-network', '--disable-debug', '--disable-doc',
         '--disable-ffplay', '--disable-ffprobe', '--enable-gpl', '--enable-version3',
         '--enable-libx264', '--enable-libwebp'], sources['ffmpeg'])
    run(['make', '-j' + jobs], sources['ffmpeg'])
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    shutil.copy2(sources['ffmpeg'] / 'ffmpeg.exe', output / 'ffmpeg.exe')
    for key in sources:
        shutil.copy2(cache / manifest[key]['file'], output / manifest[key]['file'])
    shutil.copy2(sources['ffmpeg'] / 'COPYING.GPLv3', output / 'FFmpeg-LICENSE.txt')
    print('Windows FFmpeg and matching sources:', output)


if __name__ == '__main__':
    main()
