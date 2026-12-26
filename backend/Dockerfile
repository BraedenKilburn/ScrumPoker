FROM oven/bun:1.5.0-slim AS workspace
WORKDIR /workspace
COPY package.json bun.lock bunfig.toml ./
COPY frontend/package.json frontend/package.json
COPY backend/package.json backend/package.json

FROM workspace AS dependencies
RUN bun install --frozen-lockfile --filter scrum-poker-be

FROM dependencies AS development
COPY backend/ backend/
COPY shared/ shared/
WORKDIR /workspace/backend
EXPOSE 3000/tcp
CMD ["bun", "--watch", "src/index.ts"]

# `bun compile` type-checks, so this stage needs the dev dependencies
# (@types/bun). It can only target the platform it runs on.
FROM dependencies AS build
COPY backend/ backend/
COPY shared/ shared/
WORKDIR /workspace/backend
RUN bun run build

# The executable carries its own runtime and needs only glibc, so this image has
# no `bun`, shell or package manager. The static wget is for the health check.
FROM gcr.io/distroless/base-debian13:nonroot AS release
COPY --from=busybox:1.37-musl /bin/wget /usr/bin/wget
COPY --from=build /workspace/backend/dist/server /usr/local/bin/scrum-poker
ENV NODE_ENV=production
# Reported as `version` by /health; deploy.sh passes the commit's short SHA.
# Declared after the copy so a new SHA doesn't invalidate it.
ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA
EXPOSE 3000/tcp
# Lives here rather than in Compose so the probe always matches the tools in
# the image, including when deploy.sh rolls back to an older one.
# --start-interval probes every second until the first success; Docker's default
# of 5s leaves a server that is already up waiting for its first probe.
HEALTHCHECK --interval=30s --timeout=5s --retries=3 --start-period=10s --start-interval=1s \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:3000/health"]
ENTRYPOINT ["/usr/local/bin/scrum-poker"]
