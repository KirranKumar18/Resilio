#!/bin/sh
set -eu
cd "$(dirname "$0")"
docker info >/dev/null
if [ -f images.tar.gz ]; then docker load --input images.tar.gz; fi
mkdir -p .secrets
chmod 700 .secrets
docker run --rm --network none --user "$(id -u):$(id -g)" -v "$(pwd)/.secrets:/secrets" --entrypoint node resilio-app:1.0.0 -e '
const fs=require("fs"),crypto=require("crypto");
for(const name of ["db_owner","db_app","dashboard"]){const p="/secrets/"+name;if(!fs.existsSync(p))fs.writeFileSync(p,crypto.randomBytes(24).toString("hex"),{mode:0o644,flag:"wx"});}'
docker compose up -d --pull never --wait --wait-timeout 120
printf '%s\n' 'Store: http://localhost:3000' 'Dashboard: http://localhost:3000/monitor' 'Dashboard password: .secrets/dashboard'
