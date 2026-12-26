# Operations

Monitoring and configuration for a running backend.

## Health endpoint

`GET /health` (also reachable through the reverse proxy as `/ws/health`) is public and returns a minimal JSON body:

```json
{ "status": "ok", "uptimeSeconds": 8123, "version": "98adede" }
```

- `status` is always present and is exactly `"ok"` or `"degraded"`. Monitors depend on this contract.
- `version` is the git short SHA passed as the `GIT_SHA` Docker build arg. `scripts/deploy.sh` passes the last commit that changed the backend, so `version` stays the same after a frontend-only deploy and doesn't confirm one. It reads `"dev"` when the arg isn't set.
- When the backend process's resident memory (RSS) is above `HEALTH_MAX_RSS_MB`, the endpoint answers `503` with `"status": "degraded"`.
- Responses send `Cache-Control: no-store`.

`scripts/deploy.sh` waits for `/health` to answer `200` with that commit as its `version`, and rolls back otherwise. When the backend image is unchanged, the running container and its rooms are kept, unless `/health` was already failing before the update: then the container is replaced. The backend image also defines a container `HEALTHCHECK` against it.

## Stats log line

Every `STATS_INTERVAL_MS` the backend logs one line:

```
[INFO] ... - stats {"rooms":0,"members":0,"connections":0,"absentMembers":0,"rssMb":30,"heapUsedMb":0}
```

`absentMembers` counts members inside their reconnect grace period. Above `HEALTH_MAX_RSS_MB` the line is logged as `[WARN]` instead.

The production compose file sends backend logs to the host's journal (Docker's `journald` driver, tagged `scrum-poker-backend`), so they outlive the container that a backend deploy replaces. The journal's own size limits set how far back they go.

- Current container: `docker compose -f docker-compose.prod.yml logs backend | grep stats`
- Across deploys: `journalctl CONTAINER_TAG=scrum-poker-backend --since "7 days ago" | grep stats` (needs root, or membership in the `systemd-journal` group)

**Privacy.** The backend logs no personal data, which keeps the homepage's "No tracking" promise true. The stats line is aggregate counts and memory only. The only other line is a failed WebSocket upgrade, logged with its room ID. Usernames, session tokens and IP addresses are never logged. Keep it that way: a new log line must not name a person or carry anything that identifies one. A request log at the reverse proxy would break this, since the WebSocket URL carries the username and session token.

## Environment variables

| Variable            | Default  | Purpose                                                              |
| ------------------- | -------- | -------------------------------------------------------------------- |
| `GIT_SHA`           | `dev`    | Build arg baked into the image; reported as `version`.               |
| `HEALTH_MAX_RSS_MB` | `400`    | RSS above this marks `/health` degraded and warns in the stats line. |
| `STATS_INTERVAL_MS` | `300000` | How often the stats line is logged (5 minutes).                      |

## Container limits

The production compose file runs the backend with a read-only filesystem, no Linux capabilities and a 512 MB memory limit. If you raise `HEALTH_MAX_RSS_MB`, raise `mem_limit` and `memswap_limit` too: past the limit the process is killed and restarted, which ends every room.

## Content Security Policy

`frontend/csp.ts` writes the policy into `index.html` as a `<meta>` tag at build time. It allows connections only to the site itself and the host in `VITE_SOCKET_URL`, and needs no web server setup. Browsers ignore `frame-ancestors` in a `<meta>`, so send `X-Frame-Options: DENY` from the web server to block framing.

## External alerting (manual setup)

**Uptime (Uptime Kuma).** Add an **HTTP(s) – Json Query** monitor:

- URL `https://<domain>/ws/health`, Json Query `status`, expected value `ok`.
- Accepted status codes `200-299`, so a `503` degraded response counts as down.
- Heartbeat interval 60s, with 2–3 retries before alerting, so a single dropped poll doesn't page.
- Turn on certificate-expiry notification, which also watches the automatic TLS renewal.
- Optionally add a plain **HTTP(s)** monitor on `https://<domain>/` to watch the static frontend separately.

Uptime Kuma polls the public URL from outside, so nothing needs to be opened on either side. If the machine running Uptime Kuma goes offline, nothing alerts.
