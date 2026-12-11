import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from app.portal import validate_portal_package, REQUIRED_API
class PortalPackageTests(unittest.TestCase):
 def package(self,extra=(),api=None):
  folder=tempfile.TemporaryDirectory();self.addCleanup(folder.cleanup);p=Path(folder.name)/'p.zip'
  with zipfile.ZipFile(p,'w') as z:
   z.writestr('presentation/index.html','<!doctype html><head></head><script src="player.js"></script>')
   z.writestr('presentation/player.js',' '.join(REQUIRED_API if api is None else api))
   for name in extra:z.writestr(name,'')
  return p
 def test_valid_package(self):self.assertTrue(validate_portal_package(self.package())['staticValidated'])
 def test_missing_portal_api(self):
  for method in ('setContext','endVisit'):
   with self.subTest(method=method),self.assertRaisesRegex(ValueError,method):validate_portal_package(self.package(api=[n for n in REQUIRED_API if n!=method]))
 def test_entry_paths_and_file_limits(self):
  for extra in [('other/index.html',),('outside.txt',),('presentation/../escape.js',),('presentation/PLAYER.JS',),tuple('presentation/file'+str(i) for i in range(499))]:
   with self.subTest(extra=extra[:2]),self.assertRaises(ValueError):validate_portal_package(self.package(extra))
if __name__=='__main__':unittest.main()
