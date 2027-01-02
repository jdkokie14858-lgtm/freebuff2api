# syntax=docker/dockerfile:1

# Pinned Node 22 LTS slim image (multi-arch manifest digest).
ARG NODE_IMAGE=node:22.24.0-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
# Pinned official Freebuff CLI release installed into the runtime image.
ARG FREEBUFF_VERSION=0.2.40

# --- Test stage: typecheck and run the hermetic test suite in Docker.
FROM ${NODE_IMAGE} AS test

ENV NODE_ENV=development
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 \
    && rm -rf /var/lib/apt/lists/*

COPY package.json ./
RUN npm install --no-audit --no-fund

# Both tsconfig files are required: tsconfig.build.json extends tsconfig.json.
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY test ./test
CMD ["sh", "-c", "npm run check && npm test"]

# --- Build stage: compile TypeScript. No runtime dependencies exist, so the
# --- final image needs only the compiled output.
FROM ${NODE_IMAGE} AS build

WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

# Both tsconfig files are required: tsconfig.build.json extends tsconfig.json.
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npx tsc -p tsconfig.build.json


# --- Runtime stage: Node + Python (the PTY driver) + the official CLI.
FROM ${NODE_IMAGE} AS runtime

ARG FREEBUFF_VERSION

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 ca-certificates tini \
    && rm -rf /var/lib/apt/lists/*

# The official Freebuff CLI. Chat traffic goes through this binary only.
RUN npm install -g freebuff@${FREEBUFF_VERSION} --no-audit --no-fund
# Warm the launcher's binary cache; never fail the image on it.
RUN freebuff --version || true

ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    FREEBUFF_CONFIG_DIR=/data/freebuff-config \
    FREEBUFF_CLI_CWD=/workspace \
    FREEBUFF_DATA_DIR=/data \
    FREEBUFF_CLIENT_VERSION=${FREEBUFF_VERSION}

WORKDIR /app

COPY --from=build /app/dist ./dist
COPY package.json ./
COPY scripts ./scripts
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

# Small workspace the CLI indexes on launch; kept empty on purpose.
RUN mkdir -p /data /workspace \
    && chmod -R 755 /app \
    && chmod 755 /usr/local/bin/docker-entrypoint.sh

VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# The dispatcher runs the bridge by default and also lets one-off commands
# such as `docker compose run --rm freebuff2api freebuff login` work directly.
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "dist/index.js"]
