"""Exercise the unpacked application with developer runtimes removed from PATH."""
import argparse
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import time
import urllib.request
import urllib.error
import zipfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    args = parser.parse_args()
    folder = args.folder.resolve()
    if not (folder / 'CLM Factory.exe').is_file():
        candidates = [child for child in folder.iterdir() if child.is_dir() and (child / 'CLM Factory.exe').is_file()]
        if len(candidates) != 1: parser.error('Expected one unpacked Windows application.')
        folder = candidates[0]
    env = os.environ.copy()
    for key in ('PYTHONPATH', 'PYTHONHOME', 'VIRTUAL_ENV', 'CLM_DATA_DIR', 'CLM_DATABASE_URL'):
        env.pop(key, None)
    env['PATH'] = str(folder / 'bin') + ';' + os.path.join(os.environ['WINDIR'], 'System32')
    python = folder / 'runtime/python.exe'
    subprocess.run([str(python), '-c', 'import sys,fastapi,pymupdf,PIL,fontTools;print(sys.executable)'], env=env, check=True)
    encoded = subprocess.check_output([str(folder / 'bin/ffmpeg.exe'), '-encoders'], env=env, stderr=subprocess.DEVNULL).decode()
    assert 'libx264' in encoded and 'libwebp_anim' in encoded
    api = ctypes.WinDLL('user32', use_last_error=True)
    api.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    api.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    api.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    enum_type = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    api.EnumWindows.argtypes = [enum_type, wintypes.LPARAM]
    startup = subprocess.STARTUPINFO()
    startup.dwFlags = subprocess.STARTF_USESHOWWINDOW
    startup.wShowWindow = 0
    with tempfile.TemporaryDirectory(prefix='CLM portable проверка ') as temporary:
        output = Path(temporary)
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0))
            port = listener.getsockname()[1]
        process = subprocess.Popen([str(folder / 'CLM Factory.exe'), '--no-browser', '--data-dir', str(output / 'data'),
                                    '--port', str(port)],
                                   env=env, startupinfo=startup)
        window = None
        try:
            def windows(handle, _):
                nonlocal window
                pid = wintypes.DWORD()
                api.GetWindowThreadProcessId(handle, ctypes.byref(pid))
                if pid.value == process.pid:
                    title = ctypes.create_unicode_buffer(128)
                    api.GetWindowTextW(handle, title, len(title))
                    if title.value == 'CLM Factory': window = handle
                return True
            callback = enum_type(windows)
            address = None
            for _ in range(300):
                assert process.poll() is None, 'The launcher exited during startup'
                api.EnumWindows(callback, 0)
                log = output / 'data/logs/studio.log'
                if log.exists():
                    match = re.search(r'Uvicorn running on (http://127\.0\.0\.1:\d+)', log.read_text(encoding='utf-8', errors='replace'))
                    if match:
                        address = match.group(1)
                        break
                time.sleep(.2)
            assert address and window, 'Packaged server did not start'
            assert address == f'http://127.0.0.1:{port}', 'The launcher did not use the requested port'

            def request(path, method='GET', value=None):
                data = value if isinstance(value, bytes) else json.dumps(value).encode() if value is not None else None
                req = urllib.request.Request(address + path, data=data, method=method)
                if value is not None and not isinstance(value, bytes): req.add_header('Content-Type', 'application/json')
                try:
                    with urllib.request.urlopen(req, timeout=30) as response:
                        raw = response.read()
                        return json.loads(raw) if response.headers.get_content_type() == 'application/json' else raw
                except urllib.error.HTTPError as error:
                    raise RuntimeError(f'{method} {path}: {error.code}: {error.read().decode("utf-8", errors="replace")}') from error
            assert request('/api/health')['pdf'] is True
            assert b'<!doctype html>' in request('/').lower()
            duplicate = subprocess.run([str(folder / 'CLM Factory.exe'), '--no-browser', '--data-dir', str(output / 'data')], env=env, startupinfo=startup, timeout=5)
            assert duplicate.returncode == 0 and process.poll() is None
            # Run the same import/export pipeline as a user, including GIF, WMF and PDF reference.
            fixture = output / 'fixture.pptx'
            code = '''import io,sys,zipfile,xml.etree.ElementTree as E
from pathlib import Path
sys.path.insert(0,str(Path.cwd()/'tests'))
from make_fixture import make_fixture
from test_metafiles import wmf
from app.metafiles import rasterize
from PIL import Image
import pymupdf
p=Path(sys.argv[1]);make_fixture(p)
with zipfile.ZipFile(p) as z:files={n:z.read(n) for n in z.namelist()}
a='http://schemas.openxmlformats.org/drawingml/2006/main';ns='http://schemas.openxmlformats.org/presentationml/2006/main'
slide=E.fromstring(files['ppt/slides/slide1.xml']);tree=slide.find('.//{'+ns+'}spTree')
for i,ext in enumerate(('gif','wmf'),10):
 pic=E.fromstring('<p:pic xmlns:p="'+ns+'" xmlns:a="'+a+'" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:nvPicPr><p:cNvPr id="'+str(i)+'" name="Media"/></p:nvPicPr><p:blipFill><a:blip r:embed="media'+str(i)+'"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="700000" y="5100000"/><a:ext cx="1500000" cy="1000000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr></p:pic>');tree.append(pic)
files['ppt/slides/slide1.xml']=E.tostring(slide)
files['ppt/slides/_rels/slide1.xml.rels']=b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="media10" Target="../media/test.gif"/><Relationship Id="media11" Target="../media/test.wmf"/></Relationships>'
frames=[Image.new('RGB',(64,64),c) for c in ('red','blue')];buffer=io.BytesIO();frames[0].save(buffer,format='GIF',save_all=True,append_images=frames[1:],duration=200,loop=0)
files['ppt/media/test.gif']=buffer.getvalue();files['ppt/media/test.wmf']=wmf()
with zipfile.ZipFile(p,'w') as z:
 for n,b in files.items():z.writestr(n,b)
document=pymupdf.open()
for i in range(3):document.new_page()
document.save(p.with_suffix('.pdf'))
'''
            subprocess.run([str(python), '-c', code, str(fixture)], cwd=folder, env=env, check=True)
            project = request('/api/projects', 'POST', {'name': 'Portable smoke test'})
            pid = project['id']
            request('/api/projects/' + pid + '/pptx', 'PUT', fixture.read_bytes())
            request('/api/projects/' + pid + '/pdf', 'PUT', fixture.with_suffix('.pdf').read_bytes())
            request('/api/projects/' + pid + '/process', 'POST', {})
            for _ in range(300):
                project = request('/api/projects/' + pid)
                assert project['status'] != 'error', project.get('message')
                if project['status'] == 'ready': break
                time.sleep(.2)
            assert project['status'] == 'ready' and project['hasReference']
            assert any(item['kind'] == 'video' for item in project['mediaReport']['files'])
            mcp_smoke = """
import asyncio
from pathlib import Path
import sys
from mcp import Client, StdioServerParameters

async def main():
    address, project_id, output = sys.argv[1:]
    params = StdioServerParameters(command=sys.executable, args=[
        str(Path('clm_mcp.py').resolve()), '--url', address, '--input-dir', output, '--output-dir', output,
    ])
    async with Client(params, read_timeout_seconds=15) as client:
        tools = await client.list_tools()
        assert {'clm_attach','clm_inspect','clm_validate_plan','clm_build','clm_download'} <= {
            tool.name for tool in tools.tools
        }
        result = await client.call_tool('clm_inspect', {'project_id': project_id, 'slide_id': 's001'})
        assert not result.is_error, result.content
        assert result.structured_content['slides'][0]['objects']

asyncio.run(main())
"""
            subprocess.run([str(python), '-c', mcp_smoke, address, pid, str(output)],
                           cwd=folder, env=env, check=True, timeout=40)
            preview = request('/api/projects/' + pid + '/preview', 'POST', {})
            assert '/runtime/player.js' in preview['html'] and 'studioPreview' in preview['html']
            assert not (output / 'data' / pid / 'builds').exists(), 'Preview created an export'
            portable = request('/api/projects/' + pid + '/archive')
            restored = request('/api/project-file', 'PUT', portable)
            assert restored['id'] != pid
            for _ in range(300):
                imported = request('/api/projects/' + restored['id'])
                assert imported['status'] != 'error', imported.get('message')
                if imported['status'] == 'ready': break
                time.sleep(.2)
            assert imported['status'] == 'ready' and imported['hasReference']
            job = request('/api/projects/' + pid + '/builds', 'POST', {})
            for _ in range(300):
                result = request('/api/jobs/' + job['jobId'])
                assert result['status'] != 'error', result.get('error')
                if result['status'] == 'done': break
                time.sleep(.2)
            assert result['status'] == 'done'
            import io
            with zipfile.ZipFile(io.BytesIO(request(result['result']['download']))) as archive:
                assert 'presentation/LICENSE' in archive.namelist()
                assert any(name.endswith('.mp4') for name in archive.namelist())
            api.PostMessageW(window, 0x0010, 0, 0)
            process.wait(timeout=15)
            assert process.returncode == 0
            try: request('/api/health')
            except OSError: pass
            else: raise AssertionError('The desktop server survived closing its window')
            print('Portable smoke passed: isolated PATH, native launcher, one instance, MCP stdio, GIF, WMF, PDF, fast preview, project transfer, export and shutdown.')
        finally:
            if process.poll() is None:
                if window: api.PostMessageW(window, 0x0010, 0, 0)
                try: process.wait(timeout=15)
                except subprocess.TimeoutExpired: process.kill(); process.wait()


if __name__ == '__main__':
    main()
