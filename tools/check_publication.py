"""Check the exact Git index before publishing; never print secret values."""
from pathlib import PurePosixPath
import re
import subprocess
import sys


def git(*args):
    return subprocess.check_output(['git', *args])


def main():
    files = git('ls-files', '--cached', '-z').decode().split('\0')
    files = [name for name in files if name]
    if not files:
        print('No staged files. Add the source files before running this check.')
        return 1
    patterns = {
        'private-key': rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',
        'github-token': rb'(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})',
        'api-key': rb'\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}',
        'aws-access-key': rb'\b(?:AKIA|ASIA)[A-Z0-9]{16}\b',
        'credential-url': rb'https?://[^\s/:]+:[^\s/@]+@',
        'private-home-path': rb'(?:[A-Za-z]:[\\/]Users[\\/]|/home/|/Users/)[A-Za-z0-9_-]+',
    }
    forbidden = {'storage', '.venv', 'node_modules', 'dist', '__pycache__', '.cache', '.vendor', '.ruff_cache', '.pytest_cache'}
    findings = []
    total = 0
    for name in files:
        path = PurePosixPath(name)
        if (forbidden.intersection(path.parts)
                or ('tests' in path.parts and 'output' in path.parts)
                or path.name.startswith('.env') and path.name != '.env.example'
                or path.suffix.lower() in {'.pptx', '.ppt', '.pdf', '.zip', '.clmproj', '.sqlite3', '.log', '.pem', '.key'}
                or 'gothampro' in path.name.lower()):
            findings.append((name, 'local or private file'))
        content = git('show', ':' + name)
        total += len(content)
        if len(content) > 10_000_000:
            findings.append((name, 'file exceeds the source size budget'))
        if b'\0' in content[:8192]:
            continue
        for label, pattern in patterns.items():
            match = re.search(pattern, content)
            if match:
                findings.append((name + ':' + str(content[:match.start()].count(b'\n') + 1), label))
    for name, category in findings:
        print(f'{name}: {category}')
    print(f'Checked {len(files)} indexed files, {total:,} bytes; findings: {len(findings)}.')
    return int(bool(findings))


if __name__ == '__main__':
    sys.exit(main())
