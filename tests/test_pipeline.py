import json
from pathlib import Path
import sys
import tempfile
import unittest
import zipfile
import xml.etree.ElementTree as E

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from app.converter import inspect_pptx, build, validate_settings
from app.native import render_pptx
from make_fixture import make_fixture

class ConversionTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.directory=Path(self.temp.name)
        self.pptx=make_fixture(self.directory/'source.pptx')
        self.project={'id':'a'*32,'name':'Fixture','warning':'Static conversion',**inspect_pptx(self.pptx)}
    def tearDown(self):self.temp.cleanup()
    def test_native_render_and_offline_package(self):
        calls=[]
        render_pptx(self.pptx,self.directory,self.project,lambda a,b:calls.append((a,b)))
        self.assertEqual(calls,[(1,3),(2,3),(3,3)])
        scene=json.loads((self.directory/'assets/001.scene.json').read_text(encoding='utf-8'))
        self.assertIn('From a deck',scene['html'])
        self.assertNotIn('data:image',scene['html'])
        output=build(self.project,self.directory,{'order':['s003','s001'],'title':'<unsafe>','transition':'zoom'})
        with zipfile.ZipFile(output/'presentation.zip') as z:
            self.assertEqual({n.split('/')[0] for n in z.namelist()},{'presentation'})
            manifest=json.loads(z.read('presentation/manifest.json'))
            self.assertEqual([s['sourceNumber'] for s in manifest['slides']],[3,1])
            html=z.read('presentation/index.html').decode()
            self.assertIn('&lt;unsafe&gt;',html)
            self.assertEqual(html.count('<section '),2)
            self.assertIn('presentation/vendor/reveal.js',z.namelist())
            self.assertIn('presentation/vendor/LICENSE',z.namelist())
            self.assertEqual(z.read('presentation/LICENSE'), (Path(__file__).resolve().parents[1] / 'app/player/LICENSE').read_bytes())
            self.assertIn('MIT License', z.read('presentation/LICENSE').decode())
            self.assertNotIn('GNU AFFERO', z.read('presentation/LICENSE').decode())
            self.assertIn('CLM Factory does not grant rights to that content.', z.read('presentation/LICENSING.txt').decode())
            self.assertIn('SPDX-License-Identifier: MIT', z.read('presentation/index.html').decode())
            self.assertIn('presentation/assets/fonts/clm-default.woff2',z.namelist())
            self.assertNotIn('presentation/assets/002.svg',z.namelist())
            self.assertFalse(any(n.endswith('.pptx') for n in z.namelist()))
    def test_clean_installation_exports_open_font_and_license(self):
        from unittest.mock import patch
        from app import fonts, chart_text
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            for name in ('LiberationSans-Regular.ttf', 'OFL-Liberation.txt'):
                (folder / name).write_bytes((fonts.FONT_DIR / name).read_bytes())
            chart_text.font.cache_clear()
            try:
                with patch.object(fonts, 'FONT_DIR', folder):
                    self.assertEqual(fonts.default_font().name, 'LiberationSans-Regular.ttf')
                    render_pptx(self.pptx, self.directory, self.project, lambda *_: None)
                    output = build(self.project, self.directory, {})
                    with zipfile.ZipFile(output / 'presentation.zip') as archive:
                        self.assertIn('presentation/assets/fonts/clm-default.woff2', archive.namelist())
                        self.assertIn('SIL OPEN FONT LICENSE', archive.read('presentation/assets/fonts/OFL-Liberation.txt').decode())
                        self.assertNotIn('GothamPro.woff2', ' '.join(archive.namelist()))
                # Export uses the imported font even if this server's font selection changes.
                with patch.object(fonts, 'default_font', side_effect=AssertionError('Must use imported font')):
                    rebuilt = build(self.project, self.directory, {})
                    self.assertEqual((output / 'presentation/assets/fonts/clm-default.woff2').read_bytes(),
                                     (rebuilt / 'presentation/assets/fonts/clm-default.woff2').read_bytes())
            finally:
                chart_text.font.cache_clear()

    def test_bad_order_and_transition(self):
        for settings in [{'order':[]},{'order':['s001','s001']},{'order':['../../evil']},{'transition':'<script>'}]:
            with self.assertRaises(ValueError):validate_settings(settings,self.project)
    def test_actual_source_order_and_timing(self):
        self.assertEqual([s['number'] for s in self.project['slides']],[1,2,3])
        self.assertEqual(self.project['width']/self.project['height'],16/9)
        self.assertTrue(all(s['timing'] for s in self.project['slides']))
    def test_pdf_count_mismatch(self):
        try:import fitz
        except ImportError:self.skipTest('PDF optional dependency not installed')
        from app.converter import render_pdf
        pdf=self.directory/'source.pdf'
        doc=fitz.open();doc.new_page();doc.save(pdf);doc.close()
        with self.assertRaisesRegex(ValueError,'PPTX 3'):
            render_pdf(pdf,self.directory,3,lambda *_:None)
    def test_pdf_svg_success(self):
        try:import fitz
        except ImportError:self.skipTest('PDF optional dependency not installed')
        from app.converter import render_pdf
        pdf=self.directory/'source.pdf'
        doc=fitz.open()
        for i in range(3):doc.new_page(width=1280,height=720).insert_text((50,80),f'Slide {i+1}')
        doc.save(pdf);doc.close()
        render_pdf(pdf,self.directory,3,lambda *_:None)
        self.assertEqual(len(list((self.directory/'assets').glob('*.svg'))),3)
        self.assertIn('<svg', (self.directory/'assets/001.svg').read_text())
    def test_bad_zip(self):
        self.pptx.write_text('invalid')
        with self.assertRaises(zipfile.BadZipFile):inspect_pptx(self.pptx)
    def test_unknown_content_blocks_default_export(self):
        self.project.update(mode='native',engineVersion=2)
        self.project['slides'][0]['issues']=[{'severity':'error','code':'unsupported','detail':'unknown'}]
        with self.assertRaisesRegex(ValueError,'1 '):build(self.project,self.directory,{})

if __name__=='__main__':unittest.main()
