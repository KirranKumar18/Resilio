"""Build the dashboard update without the staged billing code or archives."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import subprocess
import sys

deploy = Path('.deploy')
deploy.mkdir(exist_ok=True)
subprocess.run([sys.executable, 'scripts/package-lambda.py', str(deploy / 'dashboard-update-site.zip')], check=True)
source = Path('infra/monitor-api.py').read_text(encoding='utf-8')
start = source.index("    if method == 'GET' and event.get('rawPath') == '/api/billing':")
end = source.index("    if event.get('rawPath') == '/api/lab'", start)
monitor = source[:start] + source[end:]
compile(monitor, 'index.py', 'exec')
with ZipFile(deploy / 'dashboard-update-monitor.zip', 'w', ZIP_DEFLATED) as archive:
    archive.writestr('index.py', monitor)
    archive.write('infra/audit_history.py','audit_history.py')
with ZipFile(deploy / 'dashboard-update-controller.zip', 'w', ZIP_DEFLATED) as archive:
    archive.write('infra/lab-controller.py', 'index.py')
    archive.write('infra/database_recovery.py', 'database_recovery.py')
print('Dashboard update archives prepared. Staged billing archives remain separate.')
