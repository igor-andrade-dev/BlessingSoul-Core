# Architecture

BlessingSoul uses one Fastify process as the authority for station time, administrative state and media metadata. Angular renders the listener site, dashboard and vertical browser scene. The browser loads each audio file at the position reported by the API. The encoder, when enabled, reads the same schedule independently.

```mermaid
sequenceDiagram
    participant UI as Angular browser
    participant API as Fastify API
    participant DB as SQLite
    participant Source as R2 or approved HTTPS host
    UI->>API: GET /api/radio and /api/schedule
    API-->>UI: Track URL, offset, slot time and schedule
    alt Local audio
        UI->>API: Media GET with optional Range
        API-->>UI: Audio from volume
    else Remote audio
        UI->>Source: Fetch and seek in public audio file
    end
    UI->>API: Sign in with the configured frontend origin
    API->>DB: Verify account and save session digest
    API-->>UI: Expiring bearer token
    UI->>API: Authenticated dashboard request
    API->>DB: Check active account, session and role
```

## Playback and media

- The scheduler loads tracks and weekly slots from SQLite into memory. It selects the active playlist at fixed UTC−03:00, or rotates the full catalog when no populated slot applies. It returns playback offsets and cuts tracks at program boundaries. Recent tracks are derived from the schedule.
- Administrators can register direct HTTPS URLs on exact allowlisted hosts. URLs and durations entered in the dashboard must be suitable for public browser playback.
- The upload path writes one file at a time to a private temporary path, checks size, disk headroom and library limits, and runs FFprobe with a restricted protocol and format list. Accepted files use a generated object name. The API can serve local files with byte ranges, or sign writes to R2 and store the public URL.
- The optional encoder consumes local files or connects to approved external audio hosts via public IPv4 HTTPS. The server resolves and checks addresses, pins the connection to a validated address, and requires a direct audio response. FFmpeg encodes the vertical scene and audio as H.264/AAC and sends a single stream to the configured RTMP or RTMPS destination. The separate Angular `/live` scene can be captured by OBS.

## Authentication and data boundaries

| Boundary | Behavior |
| --- | --- |
| Public browser | Radio metadata, schedule, published editorial content and locally served audio are public. Prayer submission requires explicit consent and the configured write origin. |
| Signed-in editor | Can use the dashboard, moderate prayer requests and manage editorial content. Read access also includes the track and program lists. |
| Signed-in administrator | Also manages users, visual settings, library writes, schedule changes, audit access and RTMP controls. |
| Session | Passwords use scrypt with per-user salts. Bearer tokens are random, stored as SHA-256 digests in SQLite and kept in Angular memory. Sessions expire after eight hours. Sign-out and account deactivation revoke sessions. |
| API and reverse proxy | CORS allows the configured origin. Write requests require that origin and admin routes independently check the bearer session. Selected routes use in-process IP-based limits. In production Fastify trusts one proxy hop, so the ingress must enforce that topology and manage forwarding headers. |
| Hosting and secrets | Pages serves public frontend artifacts, including the API origin. The API runtime owns R2 credentials, the optional RTMP destination and protected station data. Public media should contain only material authorized for distribution. |

SQLite uses WAL and stores users, sessions, prayer requests, editorial content, preferences, audit entries, tracks, programs and traffic counters. The process purges expired sessions, prayer requests older than 30 days and audit entries older than 90 days on startup and hourly. Backup retention is separate. The mounted data directory also stores local audio and upload staging files. R2 holds selected media objects. SQLite remains necessary when R2 is enabled.

## Environments and scaling

| Environment | Frontend | API and persistence |
| --- | --- | --- |
| Local npm | Angular dev server proxies `/api` on the same origin | Node.js on port 3000 with `./data` by default |
| Local Compose | Nginx serves the Angular build and proxies `/api` | Docker API service with the named `radio` volume mounted at `/data` |
| Split production | Cloudflare Pages static build | Northflank API container with one writable persistent volume, optionally backed by R2 for audio delivery |

Run one API replica. SQLite, scheduler caches, upload locks, local reader counts, rate limits and encoder lifecycle are designed around one process. Linux procfs and cgroup readings feed resource monitoring when available. Some counters may be unavailable or fall back to process or host figures outside that environment. Traffic limits track local audio bytes and estimate encoder traffic. Object reads, unrelated services and provider invoices require provider-side monitoring. See [Deployment and operating costs](DEPLOYMENT.md#capacity-and-operating-costs).
