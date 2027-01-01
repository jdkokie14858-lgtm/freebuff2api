# syntax=docker/dockerfile:1

# --- Build stage: compile TypeScript. No runtime dependencies exist, so the
# --- final image needs only the compiled output.
FROM node:22-slim AS build

WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

# Both tsconfig files are required: tsconfig.build.json extends tsconfig.json.
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npx tsc -p tsconfig.build.json


# --- Runtime stage: Node + Python (the PTY driver) + the official CLI.
FROM node:22-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 ca-certificates tini \
    && rm -rf /var/lib/apt/lists/*

# The official Freebuff CLI. Chat traffic goes through this binary only.
RUN npm install -g freebuff@latest --no-audit --no-fund
# Print the version for the build log; never fail the image on it.
RUN freebuff --version || true

ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    FREEBUFF_CONFIG_DIR=/data/freebuff-config \
    FREEBUFF_CLI_CWD=/workspace \
    FREEBUFF_DATA_DIR=/data

WORKDIR /app

COPY --from=build /app/dist ./dist
COPY package.json ./
COPY scripts ./scripts

# Small workspace the CLI indexes on launch; kept empty on purpose.
RUN mkdir -p /data /workspace \
    && chmod -R 755 /app

VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--", "node", "dist/index.js"]
