import datetime
import hashlib
import json
from pathlib import Path
import zipfile

release = Path('deliverables/resilio-client-1.0.0')
for name in ['delivery-smoke.json', 'delivery-monitor-test.json']:
    (release / 'verification' / name).write_bytes((Path('.deploy') / name).read_bytes())
summary = {
    'verifiedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'unitTestsPassed': 7,
    'freshInstallFromExportedImages': True,
    'freshInstallPort': 3002,
    'startupScriptTested': 'Windows PowerShell start.ps1',
    'linuxStartScript': 'Included; not executed on this Windows host',
    'credentialsIndependent': True,
    'noDeploymentCredentialsInImage': True,
    'databaseOutageReported': True,
    'ordersPreservedAfterDatabaseRestart': True,
    'applicationImagePlatform': 'linux/amd64',
    'notes': 'The same application image and database image were loaded from the delivery ZIP. The test used its own Docker Compose project and fresh database volume. Only synthetic demo orders were created.',
}
(release / 'verification' / 'summary.json').write_text(json.dumps(summary, indent=2), encoding='utf-8')
checksums = []
for path in sorted(release.rglob('*')):
    if path.is_file() and path.name != 'SHA256SUMS':
        with path.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        checksums.append(digest + '  ' + path.relative_to(release).as_posix())
(release / 'SHA256SUMS').write_text('\n'.join(checksums) + '\n', encoding='utf-8')
archive_path = release.parent / 'resilio-client-1.0.0.zip'
with zipfile.ZipFile(archive_path, 'w', zipfile.ZIP_STORED) as archive:
    for path in release.rglob('*'):
        if path.is_file():
            archive.write(path, path.relative_to(release).as_posix())
with archive_path.open('rb') as stream:
    digest = hashlib.file_digest(stream, 'sha256').hexdigest()
archive_path.with_suffix('.zip.sha256').write_text(digest + '  ' + archive_path.name + '\n', encoding='utf-8')
with zipfile.ZipFile(archive_path) as archive:
    assert archive.testzip() is None
    assert not any(p.startswith('.secrets/') or p.startswith('.deploy/') or p == '.env' for p in archive.namelist())
print(json.dumps({'archive': str(archive_path.resolve()), 'bytes': archive_path.stat().st_size, 'zipIntegrity': 'passed', 'sha256': digest}, indent=2))
