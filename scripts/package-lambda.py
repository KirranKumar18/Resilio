from pathlib import Path
import sys
import zipfile

Path('.deploy').mkdir(exist_ok=True)
destination = sys.argv[1] if len(sys.argv) > 1 else '.deploy/site-api.zip'
with zipfile.ZipFile(destination, 'w', zipfile.ZIP_DEFLATED) as archive:
    for name in ['index.mjs', 'experiments.mjs', 'drills.mjs', 'db.mjs', 'order.mjs', 'checkout.mjs', 'static.mjs', 'monitor.mjs', 'secrets.mjs',
                 'diagnostic.mjs', 'demo.mjs', 'cluster.mjs', 'cloud-router.mjs', 'database-recovery.mjs', 'package.json', 'global-bundle.pem']:
        archive.write(Path('server') / name, name)
    for path in Path('server/node_modules').rglob('*'):
        if path.is_file():
            archive.write(path, path.relative_to('server').as_posix())
    for path in Path('dist').rglob('*'):
        if path.is_file():
            archive.write(path, 'site/' + path.relative_to('dist').as_posix())
print(f'Lambda package ready: {destination}')
