# ==== Build Stage ====
# Keep this tag in sync with .nvmrc: bump both together.
FROM node:26.13.0-alpine3.24 AS builder

WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./

# Node 26 no longer bundles corepack (neither the official tarballs nor these
# images ship it), so pnpm is installed straight from the version pinned in the
# packageManager field, which stays the single source of truth. `.split('@')
# .pop()` tolerates the integrity suffix corepack writes into that field
# ("pnpm@1.2.3+sha512.…"), which is not a version npm can resolve.
RUN npm install -g "pnpm@$(node -p "require('./package.json').packageManager.split('@').pop().split('+')[0]")"

# Install all dependencies (including dev for TypeScript build).
#
# No compiler toolchain is installed. The only native dependency,
# better-sqlite3, ships a musl prebuild (linuxmusl-x64/arm64) from v13 onward,
# and pnpm-workspace.yaml disables its implicit node-gyp build.
RUN pnpm install --frozen-lockfile

# Copy source and build
COPY tsconfig.json .
COPY src ./src
RUN pnpm run build

# Remove development dependencies to lighten the final copy
RUN pnpm prune --prod

# Fail the build here rather than at runtime if the native module cannot load,
# since nothing in this image can compile it as a fallback.
RUN node -e "const D=require('better-sqlite3');const d=new D(':memory:');d.exec('CREATE TABLE t(a)');d.close();console.log('better-sqlite3 OK')"

# ==== Production Stage ====
FROM node:26.13.0-alpine3.24

# Use tini to manage PID 1 so Ctrl+C propagates gracefully
RUN apk add --no-cache tini
ENTRYPOINT ["/sbin/tini", "--"]

ENV TERM=xterm-256color
ENV NODE_ENV=production

WORKDIR /app

# Copy only the compiled code and production dependencies from builder
COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

# The session and DB are expected to be mounted as volumes:
#   -v /host/path/.auth_info_baileys:/app/.auth_info_baileys
# (mount the folder, not a single file: auth.db runs in WAL mode and needs its sidecar files)
#   -v /host/path/events.db:/app/events.db
# Daily copies of both databases (including the session keys) go to /app/backups;
# mount it to keep them across container replacements, and copy them off the host:
#   -v /host/path/backups:/app/backups

# The bot refreshes a heartbeat file every 30s; the check fails once it is 3 minutes stale.
HEALTHCHECK --interval=60s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "dist/healthcheck.js"]
CMD ["node", "--max-semi-space-size=1", "dist/index.js"]
