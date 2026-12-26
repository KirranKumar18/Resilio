"""Create a self-contained client release without deployment credentials or databases."""
import datetime
import gzip
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import zipfile

root = Path.cwd()
release = root / 'deliverables' / 'resilio-client-1.0.0'
release.mkdir(parents=True, exist_ok=True)
compose = Path('compose.yaml').read_text(encoding='utf-8').replace('    build: .\n', '')
(release / 'compose.yaml').write_text(compose, encoding='utf-8')
for source, dest in [('CLIENT-README.md', 'README.md'), ('scripts/client-start.ps1', 'start.ps1'),
                     ('scripts/client-start.sh', 'start.sh'), ('.env.example', '.env.example')]:
    shutil.copyfile(source, release / dest)

with zipfile.ZipFile(release / 'source.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
    files = [Path(p) for p in ['Dockerfile', '.dockerignore', 'compose.yaml', 'package.json', 'package-lock.json',
        'index.html', 'vite.config.ts', 'tsconfig.json', 'tsconfig.app.json', '.env.example',
        'scripts/setup-client.mjs', 'scripts/prepare-api.mjs']]
    for directory in ['src', 'public', 'server']:
        files.extend(p for p in Path(directory).rglob('*') if p.is_file() and
                     'node_modules' not in p.parts and '__pycache__' not in p.parts and
                     p.name not in ['products.json', 'bootstrap.mjs'])
    for path in files:
        archive.write(path, path.as_posix())
    archive.write('CLIENT-README.md', 'README.md')
    assert not any('.secrets' in p or '.deploy' in p or p.endswith('/.env') for p in archive.namelist())

reports = release / 'verification'
reports.mkdir(exist_ok=True)
for name in ['docker-smoke.json', 'docker-monitor-test.json', 'outage-test.json', 'persistence-test.json']:
    data = json.loads((Path('.deploy') / name).read_text(encoding='utf-8'))
    if name == 'docker-smoke.json':
        data['checks'][0] = 'local HTTP website'
    (reports / name).write_text(json.dumps(data, indent=2), encoding='utf-8')

images = json.loads(subprocess.check_output(['docker', 'image', 'inspect', 'resilio-app:1.0.0', 'postgres:18-alpine']))
manifest = {'release': '1.0.0', 'createdAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'images': [{'tags': i['RepoTags'], 'id': i['Id'], 'os': i['Os'], 'architecture': i['Architecture']} for i in images],
    'includesCustomerData': False, 'includesCredentials': False,
    'database': 'Fresh PostgreSQL with eight initial products; each recipient creates new credentials.'}
(release / 'release.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')

process = subprocess.Popen(['docker', 'save', 'resilio-app:1.0.0', 'postgres:18-alpine'], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
with gzip.open(release / 'images.tar.gz', 'wb', compresslevel=6) as output:
    shutil.copyfileobj(process.stdout, output)
stderr = process.stderr.read().decode()
if process.wait() != 0:
    raise RuntimeError('Docker image export failed: ' + stderr)

checksums = []
for path in sorted(release.rglob('*')):
    if path.is_file() and path.name != 'SHA256SUMS':
        digest = hashlib.file_digest(path.open('rb'), 'sha256').hexdigest()
        checksums.append(digest + '  ' + path.relative_to(release).as_posix())
(release / 'SHA256SUMS').write_text('\n'.join(checksums) + '\n', encoding='utf-8')
archive_path = release.parent / 'resilio-client-1.0.0.zip'
with zipfile.ZipFile(archive_path, 'w', zipfile.ZIP_STORED) as archive:
    for path in release.rglob('*'):
        if path.is_file():
            archive.write(path, path.relative_to(release).as_posix())
print(json.dumps({'archive': str(archive_path), 'bytes': archive_path.stat().st_size,
                  'images': manifest['images'], 'containsCredentials': False}, indent=2))
