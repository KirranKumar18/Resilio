$ErrorActionPreference = 'Stop'
npm.cmd run prepare:api
if ($LASTEXITCODE -ne 0) { throw 'Product preparation failed' }
New-Item -ItemType Directory -Force .deploy\package | Out-Null
Copy-Item -LiteralPath server\index.mjs,server\db.mjs,server\order.mjs,server\checkout.mjs,server\static.mjs,server\diagnostic.mjs,server\monitor.mjs,server\secrets.mjs,server\package.json,server\global-bundle.pem -Destination .deploy\package -Force
New-Item -ItemType Directory -Force .deploy\package\site | Out-Null
Copy-Item -Path dist\* -Destination .deploy\package\site -Recurse -Force
Copy-Item -LiteralPath server\node_modules -Destination .deploy\package -Recurse -Force
Remove-Item -LiteralPath .deploy\package\bootstrap.mjs,.deploy\package\products.json -ErrorAction SilentlyContinue
Compress-Archive -Path .deploy\package\* -DestinationPath .deploy\api.zip -Force
Copy-Item -LiteralPath server\bootstrap.mjs,server\products.json -Destination .deploy\package -Force
Compress-Archive -Path .deploy\package\* -DestinationPath .deploy\bootstrap.zip -Force
