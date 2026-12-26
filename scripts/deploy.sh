#!/bin/bash
set -Eeuo pipefail

PROJECT_DIR="$HOME/projects/ScrumPoker"
COMPOSE_FILE="docker-compose.prod.yml"
WWW_DIR="/var/www/scrum-poker"
STAGING_DIR="${WWW_DIR}-staging"
OLD_DIR="${WWW_DIR}-old"

BACKEND_SERVICE="backend"
# Compose names images "<project>-<service>"; project is the dir basename (scrumpoker).
BACKEND_IMAGE="scrumpoker-backend"
HEALTH_URL="http://127.0.0.1:3000/health"

# Track how far we got so cleanup only undoes what actually changed.
SUCCESS=0
BACKEND_SWAPPED=0
FRONTEND_SWAPPED=0
SUDO_KEEPALIVE_PID=""

log() { echo "[$(date +%H:%M:%S)] $*"; }

rollback() {
  log "Deployment failed. Rolling back..."

  # Restore the previous frontend if we already swapped it in. Caddy resolves
  # files per request, so the swap is live immediately — no reload needed.
  if [ "$FRONTEND_SWAPPED" -eq 1 ] && [ -d "$OLD_DIR" ]; then
    sudo rm -rf "$WWW_DIR"
    sudo mv "$OLD_DIR" "$WWW_DIR"
    log "Frontend rolled back."
  fi

  # Restore the previous backend image if we replaced it. If the image didn't
  # change, :rollback is the same image and `up` keeps the running container.
  if [ "$BACKEND_SWAPPED" -eq 1 ] && docker image inspect "${BACKEND_IMAGE}:rollback" >/dev/null 2>&1; then
    docker image tag "${BACKEND_IMAGE}:rollback" "${BACKEND_IMAGE}:latest"
    (cd "$PROJECT_DIR" && docker compose -f "$COMPOSE_FILE" up -d --no-build "$BACKEND_SERVICE") || true
    log "Backend rolled back to previous image."
  fi

  log "Rollback complete."
}

# Single exit handler: rollback on any failure (set -e / explicit exit), or
# tidy up rollback artifacts on success. Runs exactly once, on shell exit.
cleanup() {
  trap - EXIT
  # Stop the sudo keep-alive so it doesn't outlive the script.
  if [ -n "$SUDO_KEEPALIVE_PID" ]; then
    kill "$SUDO_KEEPALIVE_PID" 2>/dev/null || true
  fi
  if [ "$SUCCESS" -eq 1 ]; then
    sudo rm -rf "$OLD_DIR"
    docker image rm "${BACKEND_IMAGE}:rollback" >/dev/null 2>&1 || true
    docker image prune -f >/dev/null 2>&1 || true
    # Cap the build cache so it can't grow unbounded across deploys, while
    # keeping enough to still speed up the next build's install/layer reuse.
    docker builder prune -f --max-used-space 500MB >/dev/null 2>&1 || true
  else
    rollback
  fi
}
# Refuse to deploy anything but a clean, up-to-date main. The script ships
# whatever is checked out, so a feature branch, uncommitted edits, or local
# commits GitHub never accepted would otherwise go straight to production.
# Runs before the trap so a refusal exits without a spurious "rolling back".
cd "$PROJECT_DIR"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [ "$BRANCH" != "main" ]; then
  log "Refusing to deploy: on branch '$BRANCH', not main."
  exit 1
fi
if [ -n "$(git status --porcelain)" ]; then
  log "Refusing to deploy: working tree has uncommitted changes."
  git status --short
  exit 1
fi
git fetch --quiet origin main
if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
  log "Refusing to deploy: local main does not match origin/main. Run 'git pull --ff-only' (or reset unpushed commits) first."
  exit 1
fi

# Vite builds under Node (see step 1), so build with the major pinned in
# .node-version. fnm installs/switches to it if present; the check below
# refuses to deploy on any other major either way.
REQUIRED_NODE="$(tr -d '[:space:]v' < .node-version)"
REQUIRED_NODE_MAJOR="${REQUIRED_NODE%%.*}"
if command -v fnm >/dev/null 2>&1; then
  fnm use --install-if-missing --silent-if-unchanged >/dev/null || true
fi
ACTUAL_NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo none)"
if [ "$ACTUAL_NODE_MAJOR" != "$REQUIRED_NODE_MAJOR" ]; then
  log "Refusing to deploy: need Node $REQUIRED_NODE_MAJOR (.node-version), found $(node --version 2>/dev/null || echo none)."
  exit 1
fi

DEPLOY_SHA="$(git rev-parse --short HEAD)"

# Baked into the image and echoed back by /health. This is the last commit that
# changed the backend, not HEAD: rooms live in the container's memory, and an
# unchanged backend then builds to the same image, so `up -d` leaves the
# container (and its rooms) alone. Keep the paths in step with what
# backend/Dockerfile copies.
BACKEND_SHA="$(git log -1 --format=%h -- backend shared package.json frontend/package.json \
  bun.lock bunfig.toml docker-compose.prod.yml .dockerignore)"
if [ -z "$BACKEND_SHA" ]; then
  log "Refusing to deploy: found no commit that touches the backend."
  exit 1
fi

trap cleanup EXIT

log "Starting deployment of commit $DEPLOY_SHA on $(git rev-parse --abbrev-ref HEAD) (backend $BACKEND_SHA)"

# Authenticate sudo once, up front, then refresh the credential in the
# background so no password prompt interrupts the (slow) build later.
# The keep-alive exits on its own if the script dies; cleanup() also kills it.
sudo -v
( while true; do sudo -n true; sleep 50; kill -0 "$$" 2>/dev/null || exit; done ) &
SUDO_KEEPALIVE_PID=$!

# 1. Build the frontend FIRST. A build failure aborts here, before the backend
#    is touched or anything is swapped — no half-deployed state.
log "Building frontend..."
cd "$PROJECT_DIR"
# Install from scratch so the build matches bun.lock exactly, whatever state
# node_modules was left in. The frontend is built from this host's
# node_modules, not inside Docker, and a stale vitest 4.1.10 was once found
# here long after bun.lock moved to 5.x — cause unknown, so don't trust an
# incremental install.
rm -rf node_modules frontend/node_modules backend/node_modules
bun install --frozen-lockfile
# No --bun: let Vite run under Node, matching local builds. Under Bun the
# build was ~25% slower here and emitted slightly different chunk hashes.
bun run --cwd frontend build

# Pre-compress the built assets at max level so Caddy serves them via
# `file_server { precompressed br gzip }` — best ratio, no per-request CPU.
# This matters more under Caddy than it did under nginx: Caddy's core `encode`
# does gzip and zstd but not brotli, so these .br files are the only way
# brotli reaches the client.
log "Pre-compressing static assets (brotli -11 / gzip -9)..."
bun "$PROJECT_DIR/scripts/precompress.mjs" "$PROJECT_DIR/frontend/dist"

log "Staging frontend..."
sudo rm -rf "$STAGING_DIR"
sudo cp -r "$PROJECT_DIR/frontend/dist" "$STAGING_DIR"
sudo chown -R caddy:caddy "$STAGING_DIR"

# 2. Rebuild the backend image, tagging the current one as a rollback target.
cd "$PROJECT_DIR"
log "Rebuilding backend..."
docker image tag "${BACKEND_IMAGE}:latest" "${BACKEND_IMAGE}:rollback" 2>/dev/null || true
# Default attestations carry timestamps, which would give an unchanged image a
# new ID on every build.
BUILDX_NO_DEFAULT_ATTESTATIONS=1 docker compose -f "$COMPOSE_FILE" build --build-arg GIT_SHA="$BACKEND_SHA" "$BACKEND_SERVICE"

# Compose would keep a container that is down or degraded (over its memory
# limit) if the image didn't change, so replace that one regardless.
UP_FLAGS=()
if ! curl -fsS -m 5 -o /dev/null "$HEALTH_URL" 2>/dev/null; then
  log "Backend is not healthy before the update; forcing a new container."
  UP_FLAGS=(--force-recreate)
fi

log "Updating backend (the container is kept if its image is unchanged)..."
docker compose -f "$COMPOSE_FILE" up -d "${UP_FLAGS[@]}" "$BACKEND_SERVICE"
BACKEND_SWAPPED=1

# 3. Verify the backend actually serves before pointing users at it: /health
#    must answer 2xx (curl -f) AND report this checkout's backend as its version.
#    /health renders compact JSON, so a fixed-string match is exact.
log "Waiting for backend health..."
HEALTH_BODY=""
for i in $(seq 1 15); do
  if HEALTH_BODY="$(curl -fsS -m 2 "$HEALTH_URL" 2>/dev/null)" \
    && grep -qF "\"version\":\"$BACKEND_SHA\"" <<<"$HEALTH_BODY"; then
    log "Backend healthy at $BACKEND_SHA."
    break
  fi
  if [ "$i" -eq 15 ]; then
    log "Backend failed health check after 15s (want version $BACKEND_SHA; last response: ${HEALTH_BODY:-none})."
    exit 1
  fi
  sleep 1
done

# 4. Swap the new frontend in last, so the frontend and backend flip together
#    (minimises the window where an old frontend talks to a new backend).
log "Deploying frontend..."
sudo rm -rf "$OLD_DIR"
if [ -d "$WWW_DIR" ]; then
  sudo mv "$WWW_DIR" "$OLD_DIR"
fi
sudo mv "$STAGING_DIR" "$WWW_DIR"
FRONTEND_SWAPPED=1

# No web-server reload here: Caddy resolves files per request, so the directory
# swap above is already live. (nginx needed an explicit `nginx -t && reload`.)
# Verified: swapping the docroot under a running Caddy serves the new content
# on the very next request.

SUCCESS=1
log "Deployment complete at $(date)"
