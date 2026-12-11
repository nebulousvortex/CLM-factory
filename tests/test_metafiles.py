import io
import os
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from app.metafiles import normalize,rasterize

def wmf():
    records=struct.pack('<IHhh',5,0x020C,60,100)+struct.pack('<IHhhhh',7,0x041B,50,90,10,10)+struct.pack('<IH',3,0)
    return struct.pack('<HHHIHIH',1,9,0x300,(18+len(records))//2,0,7,0)+records

def emf():
    header=bytearray(88)
    struct.pack_into('<II',header,0,1,88)
    struct.pack_into('<4i',header,8,0,0,100,60)
    struct.pack_into('<4i',header,24,0,0,1000,600)
    struct.pack_into('<IIIIH',header,40,0x464D4520,0x10000,132,3,1)
    struct.pack_into('<4i',header,72,1000,1000,100,100)
    return bytes(header)+struct.pack('<II4i',43,24,10,10,90,50)+struct.pack('<IIIII',14,20,0,0,20)

class MetafileTests(unittest.TestCase):
    def test_standard_wmf_gets_valid_placeable_bounds_and_checksum(self):
        original=wmf();data,ext=normalize(original)
        self.assertEqual(ext,'.wmf');self.assertEqual(data[22:],original)
        self.assertEqual(struct.unpack_from('<hhhh',data,6),(0,0,100,60))
        checksum=0
        for value in struct.unpack('<11H',data[:22]):checksum^=value
        self.assertEqual(checksum,0)
        self.assertEqual(normalize(data),(data,'.wmf'))

    def test_real_emf_identified_by_signature(self):
        self.assertEqual(normalize(emf()),(emf(),'.emf'))

    def test_invalid_and_truncated_records_fail_explicitly(self):
        for data in (b'not a metafile',wmf()[:25],wmf()[:18]+struct.pack('<IH',0,0x020C)):
            with self.assertRaises(ValueError):normalize(data)

    @unittest.skipUnless(os.name=='nt','Native GDI is Windows-only')
    def test_both_metafile_formats_render_bounded_nonempty_pixels(self):
        from PIL import Image,ImageStat
        with tempfile.TemporaryDirectory() as folder,patch('app.metafiles.shutil.which',return_value=None):
            for i,raw in enumerate((wmf(),emf())):
                target=Path(folder)/f'{i}.webp';size,ext,backend=rasterize(raw,target,320)
                self.assertEqual(backend,'pillow-windows-gdi')
                with Image.open(target) as image:
                    self.assertEqual(image.size,size);self.assertLessEqual(max(size),320)
                    self.assertGreater(sum(ImageStat.Stat(image.convert('RGB')).var),1)

    def test_inkscape_receives_normalized_format_and_bounded_dimensions(self):
        from PIL import Image
        def run(args,**kwargs):
            self.assertEqual(Path(args[1]).suffix,'.wmf')
            self.assertEqual(Path(args[1]).read_bytes()[:4],b'\xd7\xcd\xc6\x9a')
            options=dict(arg[2:].split('=',1) for arg in args if arg.startswith('--') and '=' in arg)
            size=(int(options['export-width']),int(options['export-height']))
            self.assertLessEqual(max(size),320)
            Image.new('RGBA',size,(20,40,80,128)).save(options['export-filename'])
            return type('Result',(),{'returncode':0,'stderr':b''})()
        with tempfile.TemporaryDirectory() as folder,patch('app.metafiles.shutil.which',return_value='/bin/inkscape'),patch('app.metafiles.subprocess.run',side_effect=run):
            target=Path(folder)/'out.webp';size,ext,backend=rasterize(wmf(),target,320)
            self.assertEqual(backend,'inkscape')
            with Image.open(target) as image:self.assertEqual(image.getpixel((0,0))[3],128)

if __name__=='__main__':unittest.main()
