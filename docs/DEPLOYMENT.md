# Deployment

The repository includes a multi-stage Dockerfile, a local Compose configuration, and a static Pages build. The split production topology uses Pages for Angular and Northflank for the Fastify API. R2 and RTMP are optional. The examples use reserved `example.com` domains.

## Cloudflare Pages

1. Use the repository root and Node.js `24.21.0` for the Pages build environment.
2. Set `API_ORIGIN=https://api.example.com` to the public HTTPS backend origin. Use a bare origin with no route, query string or fragment.
3. Set the build command to `npm run build:pages` and the output directory to `dist/blessingsoul/browser`. The script writes a public `runtime-config.json` and a Pages `_headers` file covering CSP and cache behavior.
4. Use the frontend's exact HTTPS origin as the API's `PUBLIC_ORIGIN`. A preview hosted at another origin requires a matching API environment for write requests.
5. Verify the site's home page, deep links and `/runtime-config.json`. Check that the API health endpoint is reachable and browser writes use the expected origin.

To reproduce the artifacts locally, run `API_ORIGIN=https://api.example.com npm run build:pages`. [Cloudflare Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/)

## Northflank API

1. Use the root build context and `Dockerfile` with target `api`. The image installs FFmpeg, FFprobe and DejaVu fonts, then starts `node server/index.mjs` as the `node` user.
2. Configure one instance and mount a writable volume at `/data`. Check that the container user can write to the mount. The production application verifies that `DATA_DIR` is a mount point on Linux.
3. Set `NODE_ENV=production`, `BIND_HOST=0.0.0.0`, `PORT=3000`, `DATA_DIR=/data` and `PUBLIC_ORIGIN=https://radio.example.com` in runtime configuration. Apply the library and traffic limits appropriate for that service. Store R2 and RTMP values in backend runtime secrets if those features are enabled.
4. Expose HTTP port 3000 behind HTTPS ingress. Configure a health check on `/api/health` and verify the trusted proxy path preserves the intended client address.
5. In an authorized operator shell with access to the API environment and volume, run `node server/create-admin.mjs operator` with the new password supplied through stdin. Use the Bash prompt from the [README](../README.md#install-and-run) on hosts with Bash. Verify sign-in, media playback and persistence through a controlled restart.

The backend has no transpilation step. `docker build --target api .` validates backend packaging locally. [Dockerfile target configuration](https://northflank.com/docs/v1/application/build/build-with-a-dockerfile) · [Northflank health checks](https://northflank.com/docs/v1/application/observe/configure-health-checks)

## Cloudflare R2

1. Use a dedicated R2 Standard bucket for public station audio. Give the backend an S3-compatible token with object read and write permissions scoped to that bucket. Attach a public custom hostname such as `audio.example.com` for production playback.
2. Configure bucket CORS for the exact frontend origin, with `GET` and `HEAD`, allow the `Range` request header, and expose `Accept-Ranges` and `Content-Range` for browser access. Test a public object and byte-range playback from the site.
3. Set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` and `R2_PUBLIC_HOST`. The first three support `_FILE` variants in the API runtime. The public hostname is automatically added to the approved audio host list.
4. To check bucket access from a configured local environment, run `node --env-file-if-exists=.env scripts/check-r2.mjs`. It sends a signed bucket HEAD request. Test public reads and CORS separately. New uploads use R2 when enabled. Existing volume files remain on the volume.

[R2 public buckets](https://developers.cloudflare.com/r2/buckets/public-buckets/) · [R2 CORS](https://developers.cloudflare.com/r2/buckets/cors/) · [R2 API tokens](https://developers.cloudflare.com/r2/api/tokens/)

## Optional RTMP

Set `RTMP_URL` or point `RTMP_URL_FILE` to a backend secret file containing the authorized ingest URL. Use the dashboard to start or stop a broadcast. A playable track and available traffic budget are required. `VIDEO_PRESET=480` renders 480 × 854 at 650 kbps video by default. `VIDEO_PRESET=720` renders 720 × 1280 at 1100 kbps video by default. The default frame rate is 15 fps. The runtime accepts `VIDEO_FPS` and `VIDEO_BITRATE_KBPS` overrides. OBS can use the browser scene independently. The checked-in Compose file forwards `RTMP_URL`, `VIDEO_PRESET` and `VIDEO_FPS`. The file-based secret options and bitrate override require explicit container runtime wiring if using Compose.

## Persistence, backups and migration

- Preserve the full data directory across releases. It holds SQLite state, audio staging and any local tracks.
- In local Compose, run `./scripts/backup.sh` from the repository to create a consistent SQLite snapshot under `backups/`. It uses SQLite's live backup API. Preserve local audio and R2 objects separately, and keep a coordinated backup of media and metadata.
- In Northflank, use the Node SQLite backup API from an authorized operator session or available volume backups. Treat snapshots as sensitive. Stop writes before restoring and verify database and audio together before reopening service.
- For a legacy PostgreSQL installation, `scripts/export-postgres.sql` produces JSON for users, prayers, editorial content, preferences and audit records. Import a privately stored snapshot into an empty target with `node --env-file-if-exists=.env scripts/import-postgres.mjs /path/to/private-snapshot.json`. Recreate sessions and verify the library and programming separately.

[Node SQLite backup API](https://nodejs.org/api/sqlite.html) · [Northflank volume backups](https://northflank.com/docs/v1/application/databases-and-persistence/backup-and-clone-volumes)

## Capacity and operating costs

Plan for API compute, volume capacity and backups, API or RTMP network traffic, Pages build usage, and R2 storage and operations. Encoding 720p increases resource and traffic demand. Each locally served audio connection uses the API's outbound bandwidth. Public R2 downloads bypass API counters. Cloudflare currently lists direct R2 internet egress as free, with storage and Class A and B operations billed according to usage and included allowances. Review provider terms and account quotas before enabling or enlarging a workload. Application counters cover selected operations and estimated video traffic, so use provider dashboards to assess billing.

[Northflank pricing](https://northflank.com/pricing) · [Cloudflare Pages limits](https://developers.cloudflare.com/pages/platform/limits/) · [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/)
