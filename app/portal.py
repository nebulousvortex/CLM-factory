"""Static ZIP acceptance checks for the portal; runtime is tested separately."""
import zipfile
from pathlib import PurePosixPath

REQUIRED_API = ('CLMEvents', 'getPendingEvents', 'acknowledgeEvents', 'setContext', 'endVisit')


def validate_portal_package(path):
    with zipfile.ZipFile(path) as archive:
        files = [f for f in archive.infolist() if not f.is_dir()]
        if len(files) > 500:
            raise ValueError(f'Портал принимает до 500 файлов в CLM ZIP; в сборке {len(files)}.')
        if path.stat().st_size >= 99_000_000:
            raise ValueError('CLM ZIP превышает лимит загрузки портала (99 МБ с запасом на запрос).')
        if any(f.file_size > 100_000_000 for f in files) or sum(f.file_size for f in files) > 500_000_000:
            raise ValueError('CLM ZIP превышает лимиты портала после распаковки.')
        names = [f.filename for f in files]
        if len(set(n.lower() for n in names)) != len(names) or any('\\' in n or n.startswith('/') or ':' in n or '..' in PurePosixPath(n).parts for n in names):
            raise ValueError('Недопустимые или повторяющиеся пути в CLM ZIP.')
        entries = [n for n in names if n.lower() == 'index.html' or n.count('/') == 1 and n.lower().endswith('/index.html')]
        if len(entries) != 1:
            raise ValueError('В CLM ZIP должна быть одна точка входа index.html.')
        root = entries[0].split('/')[0] + '/' if '/' in entries[0] else ''
        if root and any(not n.startswith(root) for n in names):
            raise ValueError('В CLM ZIP должна быть одна корневая папка.')
        text = archive.read(entries[0]).decode('utf-8'); budget = 0
        for file in [f for f in files if f.filename.endswith('.js') and f.file_size <= 2_000_000][:100]:
            if budget + file.file_size > 8_000_000:
                break
            text += '\n' + archive.read(file).decode('utf-8'); budget += file.file_size
        missing = [name for name in REQUIRED_API if name not in text]
        if missing:
            raise ValueError('CLM API не совместим с порталом: отсутствуют ' + ', '.join(missing))
        return {'staticValidated': True, 'files': len(files), 'uncompressedBytes': sum(f.file_size for f in files)}
