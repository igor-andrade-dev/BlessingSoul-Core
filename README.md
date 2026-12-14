# BlessingSoul-Core

[![CI](https://github.com/igor-andrade-dev/BlessingSoul-Core/actions/workflows/ci.yml/badge.svg)](https://github.com/igor-andrade-dev/BlessingSoul-Core/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

BlessingSoul-Core is the standalone public edition of BlessingSoul, a full-stack online radio and streaming platform for Brazilian Portuguese gospel programming. The Angular player follows a shared schedule and playback clock, and the browser dashboard lets operators manage the library, schedule, and station content. The platform supports optional FFmpeg broadcasting to an RTMP or RTMPS destination. Bring your own audio that you have permission to distribute and broadcast.

![BlessingSoul's original horizon artwork, showing a cross at sunrise](public/horizonte.webp)

## Features

| Status | Features |
| --- | --- |
| Implemented | Web player with now-playing and recent tracks, weekly program grid, consent-based prayer requests, editorial messages and verses, themes, administrator and editor roles, and resource monitoring |
| Optional | Cloudflare R2 storage, a vertical browser scene for OBS, and a single FFmpeg RTMP/RTMPS broadcast |
| Planned | Editable track order and repeat modes, better handling of unavailable sources, and voluntary contributions with Pix as a proposed payment method |

The proposed Pix contribution module has no current payment UI, API, provider integration, or transaction storage.

## Architecture

Angular and TypeScript power the listener site, OBS scene and dashboard. Node.js runs the Fastify API and the scheduler. SQLite stores station state on disk. FFprobe validates uploads. FFmpeg encodes the optional video broadcast. Cloudflare Pages serves the static frontend and Northflank can run the API container on a persistent volume. Docker Compose provides a local Nginx frontend and API alternative.

```mermaid
flowchart LR
    Browser["Listener or operator"] --> Pages["Cloudflare Pages · Angular"]
    Browser -->|"Station state, admin requests, local audio"| API["Northflank · Fastify API"]
    API --> Disk["Persistent volume · SQLite and local audio"]
    API -->|"Optional signed uploads"| R2["Cloudflare R2 · public audio"]
    Browser -->|"Optional direct playback"| R2
    API -->|"Optional shared schedule"| Encoder["FFmpeg"]
    Encoder -->|"RTMP or RTMPS"| Destination["Authorized ingest"]
```

See [Architecture](docs/ARCHITECTURE.md) for data flow and authentication boundaries and [Deployment](docs/DEPLOYMENT.md) for provider configuration, persistence, backups and cost drivers.

## Local development

### Prerequisites

- Node.js 24.21.0 with npm matches the container and CI. The supported Node.js ranges are declared in [package.json](package.json).
- FFmpeg with FFprobe for audio uploads. Optional RTMP encoding also needs FFmpeg with H.264/AAC support and DejaVu fonts. The Docker API image includes these.
- Docker with the Compose plugin if using the container-based setup.

### Install and run

1. Clone the repository and install the locked dependencies.

   ```sh
   git clone https://github.com/igor-andrade-dev/BlessingSoul-Core.git
   cd BlessingSoul-Core
   npm ci --ignore-scripts --no-audit --no-fund
   cp .env.example .env
   ```

2. Start the backend.

   ```sh
   npm run api
   ```

3. In a second terminal, start Angular and open `http://localhost:4200`. Its proxy forwards `/api` to `127.0.0.1:3000`.

   ```sh
   npm run dev
   ```

4. In Bash, create an initial administrator with a password of 14–128 characters. Then sign in at `http://localhost:4200/admin`.

   ```bash
   read -rsp 'Administrator password: ' BS_ADMIN_PASSWORD
   printf '%s\n' "$BS_ADMIN_PASSWORD" | npm run admin -- operator
   unset BS_ADMIN_PASSWORD
   ```

The API and administrator CLI create the SQLite schema on first use. The default data directory contains `data/blessingsoul.sqlite`, its SQLite sidecar files, and `data/audio/`. Keep this directory across restarts. A fresh library shows the radio as offline until you add the first playable track.

For Compose, set `PUBLIC_ORIGIN=http://localhost:8080` in `.env`, run `docker compose up -d --build`, and open `http://localhost:8080`. Use the Bash password prompt above with `docker compose exec -T api node server/create-admin.mjs operator` in place of the npm command. The named `radio` volume stores API data.

### Environment variables

Copy [.env.example](.env.example) for local use. The backend and administrator npm commands load `.env`. Pages reads its build variables from the process environment.

| Variables | Purpose |
| --- | --- |
| `PUBLIC_ORIGIN`, `NODE_ENV` | Exact frontend origin and runtime mode. Production requires HTTPS. |
| `BIND_HOST`, `PORT`, `DATA_DIR` | API bind address, port and data directory. Keep port 3000 for the checked-in Angular proxy. |
| `WEB_PORT` | Compose host port for Nginx. Match it in `PUBLIC_ORIGIN`. |
| `APPROVED_AUDIO_HOSTS` | Comma-separated exact DNS names allowed for manual audio URLs. |
| `MAX_UPLOAD_MIB`, `MAX_LIBRARY_MIB`, `MAX_FILE_CONNECTIONS`, `MONTHLY_EGRESS_MIB` | Limits for uploads, catalog storage, simultaneous local-file readers, and shared local audio and estimated RTMP traffic. |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_HOST`, `R2_CLASS_A_LIMIT` | Optional R2 connection settings and write-operation budget. Supply all five connection settings together. |
| `API_ORIGIN` | Public HTTPS API origin for the Pages build. Its value is visible in the browser. |
| `RTMP_URL`, `RTMP_URL_FILE`, `VIDEO_PRESET`, `VIDEO_FPS`, `VIDEO_BITRATE_KBPS` | Optional ingest destination and video settings. Store the ingest URL as a secret. |

### Split deployment

- **Cloudflare Pages** runs `npm run build:pages` with `API_ORIGIN` set to the HTTPS API origin. Publish `dist/blessingsoul/browser`.
- **Northflank** builds the Dockerfile's `api` target, serves port `3000`, and mounts writable persistent storage at `/data`. Set `PUBLIC_ORIGIN` to the Pages origin and use `/api/health` for the health check.
- **Cloudflare R2** is optional. Use a dedicated Standard bucket, scoped object credentials and a public media hostname with CORS for the frontend. The browser downloads directly from R2. Without R2, uploads and playback use the API volume.

Follow the [deployment guide](docs/DEPLOYMENT.md) for the full setup and verification steps.

## Operate the station

1. In **Acervo**, upload authorized audio or add a direct HTTPS file URL from an approved host. Enter the actual duration for a URL and use a source that supports seeking. Enable the spectrum option when the source sends compatible CORS headers. Treat media URLs as public.
2. Assign each track a playlist. In **Programação**, create weekly slots in the station's fixed Brasília offset (UTC−03:00). Split overnight programs at midnight. Overlapping slots are rejected. Outside active slots the scheduler rotates through the full library.
3. In **Visão geral**, review CPU, memory, storage, available network counters, local media readers and monthly audio, video and R2 write-operation counters. Provider billing and direct public downloads are outside these counters.
4. Use the dashboard to moderate prayer requests and publish editorial content. Administrators can also change visual settings, manage users, tracks and schedules, view the audit trail, and control broadcasting.

To use OBS, add `/live` as a 1080 × 1920 browser source and use **Interact** to enable audio if the browser requires a gesture. For direct broadcasting, configure a private RTMP or RTMPS ingest URL and start the encoder in the dashboard. The encoder supports 480 × 854 and 720 × 1280 vertical presets. Web playback works independently of RTMP.

## Security and validation

Administrative requests require expiring bearer sessions. The server checks active accounts and roles, restricts write requests to the configured browser origin, applies route-specific limits, and validates uploads with FFprobe. Keep runtime secrets, station data and media out of Git. See [Security](SECURITY.md) for responsible disclosure and operator guidance.

```sh
npm test
npm run lint
npm run build
API_ORIGIN=https://api.example.com npm run build:pages
```

The Node test suites cover API behavior, authentication, CORS, scheduling, moderation, resource budgets and encoder configuration. Lint also runs the TypeScript checker. The production backend runs JavaScript modules directly. To validate its packaging locally, run `docker build --target api .`.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Frontend loads but API requests fail | Confirm `curl http://127.0.0.1:3000/api/health` returns `{"ok":true}` in local npm mode. For Pages, verify the generated runtime configuration contains the public backend origin and that `PUBLIC_ORIGIN` matches the page URL's origin. |
| Production API refuses to start | Verify HTTPS `PUBLIC_ORIGIN` and that the API user can write to the mounted `DATA_DIR`. |
| Upload fails | Check that `ffprobe` is available, the file is a supported audio format with one audio stream, and available disk space and upload and library budgets allow it. For R2, check all five connection values and token scope. |
| Player shows no track or cannot seek | Add a playable track and verify the file, the recorded duration, and byte-range support. Check CORS for the spectrum. |
| RTMP does not start | Check the configured ingest secret, the currently playable track, FFmpeg, and the remaining application traffic budget. Inspect the dashboard's broadcast events. |

## Repository structure

```text
src/         Angular listener, live scene and admin UI
public/      Original artwork, icons and static runtime configuration
server/      Fastify API, SQLite schema, scheduler, media and monitoring
broadcast/   Audio sourcing, FFmpeg encoding and RTMP lifecycle
infra/       Local proxy and example Nginx configuration
scripts/     Pages build setup, backups and migration helpers
test/        Automated API and broadcast tests
docs/        Architecture and deployment guides
.github/     Continuous integration and dependency update configuration
```

## Limits and roadmap

BlessingSoul targets a single API instance with SQLite. The weekly schedule uses a fixed UTC−03:00 offset, and the public playback API does not report a live listener count. Browser autoplay rules, remote media availability, and provider capacity affect playback and broadcasting. See the [roadmap](ROADMAP.md) for plans, including improved scheduling, restore and device verification, and voluntary contributions.

## Contributing and credits

See [Contributing](CONTRIBUTING.md) for the development workflow and [Changelog](CHANGELOG.md) for project history.

Created by the BlessingSoul contributors. The project uses Angular, Fastify, SQLite and FFmpeg. The brand and icons were designed for BlessingSoul. The original horizon artwork was created with an image generation tool and optimized for use on the site. The repository retains its [MIT license](LICENSE).
