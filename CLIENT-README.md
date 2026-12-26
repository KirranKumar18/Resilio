# Resilio client package

This package runs a shopping website, its API, a PostgreSQL database and a password-protected monitoring dashboard on your machine. Checkout creates demo orders; it does not take payments.

## Requirements

- Docker Desktop with Linux containers on Windows/macOS, or Docker Engine with the Compose plugin on Linux.
- A Linux AMD64 runtime for the included images. ARM hosts can use emulation or rebuild from the included source.
- Enough free disk space for Docker and a database volume. Database data grows separately from the application images.
- Port 3000 available, or choose another `APP_PORT` in `.env`.

## Start

Extract the entire ZIP into a folder before running its setup script. Keep the folder on a local drive.

On Windows, open PowerShell in the extracted folder:

```powershell
.\start.ps1
```

On macOS/Linux:

```sh
sh start.sh
```

The setup loads the supplied Docker images, creates new random credentials in `.secrets`, starts PostgreSQL, initializes eight products, and starts the application. It preserves existing secrets and database data on subsequent runs. There is no need to install Node.js, Python or PostgreSQL on the host. Initial loading may take a few minutes.

- Storefront: http://localhost:3000
- Monitoring: http://localhost:3000/monitor
- Dashboard password: open `.secrets/dashboard` in the extracted folder.

No AWS account is needed for this local deployment. Local monitoring displays measured app-process CPU/memory, API request history and PostgreSQL connection/size readings. It does not claim to measure host-wide or database-process memory. Request history resets when the application restarts. The AWS-hosted dashboard separately reads CloudWatch metrics and alarm history.

## Everyday commands

```sh
docker compose ps
docker compose logs --tail=100 app
docker compose stop
docker compose start
```

`stop` pauses the containers and keeps all data. `down` removes the containers but retains the named database volume. **Do not use `down -v` unless you intend to erase the database.**

For an update, keep the deployment folder and `.secrets`, load the new image archive, and run `docker compose up -d --pull never`. Database migrations must be checked for compatibility before replacing a release. The current initializer only creates missing tables/products and retains existing orders.

## Access and credentials

The app binds to your own computer (`127.0.0.1`) by default. PostgreSQL has no published host port. Each deployment has independent database and dashboard secrets. Never send an existing `.secrets` folder or live database volume to another client.

For access from other machines, an administrator can configure `BIND_ADDRESS` and the port in `.env`. A public deployment should sit behind an HTTPS reverse proxy with appropriate network controls and backups. This demo is not a payment-enabled production store.

## Back up the database

This saves a binary backup inside the database container, then copies it to the host without PowerShell binary redirection:

```sh
docker compose exec -T db pg_dump -U resilio_owner -d resilio -Fc -f /tmp/resilio-backup.dump
docker compose cp db:/tmp/resilio-backup.dump ./resilio-backup.dump
```

Keep backup files private; they contain orders and contact details. To restore into a separately prepared empty database:

```sh
docker compose cp ./resilio-backup.dump db:/tmp/resilio-backup.dump
docker compose exec -T db pg_restore -U resilio_owner -d resilio --no-owner --no-acl /tmp/resilio-backup.dump
```

This restores into an empty target. It is not an in-place overwrite command. Retain the target deployment's own database credentials.

## Build from source

Extract `source.zip`, run `node scripts/setup-client.mjs` if Node.js is installed, then `docker compose up -d --build`. Alternatively create the three `.secrets` files using the supplied start-script procedure and build with Docker. Docker itself installs all build dependencies inside the image. Use the source to rebuild for a different CPU architecture or to customize the site.

The delivery archive includes `images.tar.gz`, `compose.yaml`, start scripts, source, a release manifest and verification records. No real customer database, AWS credentials or deployment passwords are included.
