# freebuff2api

**One-click Docker API for OpenCode on top of the official Freebuff CLI.**

> **Unofficial.** Not affiliated with Freebuff or Codebuff. The container runs the
> official `freebuff` CLI and every prompt is typed into that CLI, so free mode
> is used the way its terms intend: through the official client.

Freebuff's free mode works only through the official CLI, desktop app or
website, and the web interfaces no longer show the model list. This project
packages the official CLI together with a small OpenAI-compatible API, so
[OpenCode](https://opencode.ai) (or any OpenAI-compatible client) can use your
Freebuff account's free models from one `docker compose up`.

## How it works

- **`GET /v1/models`** — your account's live catalog (the same wire the official
  CLI speaks), with context windows, reasoning effort ladders and metadata.
- **`POST /v1/chat/completions`** — OpenAI-compatible chat (streaming SSE and
  plain JSON) that forwards the prompt into the real CLI and honors
  `reasoning_effort`.
- **A generated API key and an OpenCode V2 provider config**, written to
  `./data/opencode/` next to your `docker-compose.yml`, then refreshed when the
  live catalog changes.

## Quickstart

```sh
git clone https://github.com/jdkokie14858-lgtm/freebuff2api.git
cd freebuff2api
cp .env.example .env    # optional, see "Connecting your account"
docker compose up -d
docker compose logs -f  # shows the generated API key
```

After the first start (the `freebuff2api-models` init service waits for the
bridge and writes the config with the actual models from `/v1/models`):

```text
./data/opencode/opencode.json        # OpenCode V2 provider config with all models
./data/opencode/api-key.txt          # the generated API key
./data/opencode/HOW-TO-CONNECT.txt   # copy-paste instructions
```

The service listens on port `28765` by default (`FREEBUFF2API_PORT`). To reset
containers, volumes, the network and `./data` completely:

```sh
docker compose --profile reset run --rm freebuff2api-reset
```

Point OpenCode at it (from `HOW-TO-CONNECT.txt`):

```sh
cp data/opencode/opencode.json ~/.config/opencode/opencode.json
opencode models | grep freebuff
opencode run --model freebuff/deepseek-v4-1-flash "Reply with exactly: OK"
```

## Connecting your account

The CLI inside the container needs a signed-in Freebuff account. Three options:

| Option | How | When to use |
| --- | --- | --- |
| **A. Auth token env var** | Run `freebuff login` once on any machine, then copy the `authToken` field from `~/.config/manicode/credentials.json` into `FREEBUFF_AUTH_TOKEN` in `.env`. | Simplest; no browser inside Docker. |
| **B. Mount the config dir** | Uncomment the volume `~/.config/manicode:/data/freebuff-config:ro` in `docker-compose.yml`. | You already use the CLI on the same machine. |
| **C. Interactive login** | `docker compose run --rm freebuff2api freebuff login` | Do the browser login from inside the container; the credential persists on `./data`. The entrypoint dispatches explicit commands, so no `--entrypoint` override is needed. |

Verify: `curl http://127.0.0.1:28765/health` should report `"loggedIn": true`.
The same credential store (`/data/freebuff-config`) serves both the API and the
CLI, so a single login covers everything.

## Under the hood

- **Model list.** The bridge reads the account's catalog from
  `GET /api/v1/freebuff/models` exactly the way the official CLI does
  (`x-freebuff-catalog-protocol: 1`, `x-freebuff-client: cli`, Ed25519
  device-key signing), plus the session endpoint for Freebucks prices and
  balance. The list is therefore always as current as the CLI's own picker,
  even though the web interfaces no longer show it. A bundled snapshot keeps
  `/v1/models` answerable when the catalog is unreachable.
- **Chat.** A small Python PTY driver selects the requested catalog row, waits
  for the CLI to load its catalog and show the matching model, types the prompt
  into the real `freebuff` CLI, and streams transcript updates as SSE deltas
  (`reasoning_content` carries thinking and tool activity). Requests are
  serialized: the CLI is one interactive terminal.
- **Continuity.** Pass an `x-freebuff-session` header and follow-up prompts
  resume the same Freebuff chat via `--continue`; the mapping survives
  restarts on the data volume.
- **Safety valves.** Health checks, capability probes and title generation
  never open a metered CLI session; only requests with a real user prompt do.
  A per-request timeout (`FREEBUFF_CLI_TIMEOUT_MS`, default 5 minutes) bounds
  each turn.

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `FREEBUFF_AUTH_TOKEN` | _(empty)_ | Auth token from `credentials.json` (Option A). |
| `FREEBUFF_API_KEY` | generated | Bridge API key; generated and persisted on first start when empty. |
| `FREEBUFF_API_KEY_FILE` | `/data/bridge-api-key` | Where the generated key is persisted. |
| `PORT` / `HOST` | `8080` / `0.0.0.0` | Bridge listen address inside the container. |
| `FREEBUFF2API_PORT` | `28765` | Host port in `docker-compose.yml`. |
| `FREEBUFF_PUBLIC_BASE_URL` | `http://127.0.0.1:28765/v1` | Base URL written into the generated OpenCode config. |
| `FREEBUFF_OUTPUT_DIR` | `/data/opencode` | Where the OpenCode config, key and guide are written. |
| `FREEBUFF_CONFIG_DIR` | `/data/freebuff-config` | CLI config dir (credentials, device key, chats). |
| `FREEBUFF_CLI_CWD` | `/workspace` | Working directory the CLI indexes on launch (kept empty). |
| `FREEBUFF_CLI_TIMEOUT_MS` | `300000` | Per-request timeout for the CLI. |
| `FREEBUFF_CLI_DEBUG` | `0` | `1` = PTY driver debug output in container logs. |
| `FREEBUFF_NO_ATTRIBUTION` | `1` | `1` = strip the CLI's "Generated with Codebuff" footer. |
| `FREEBUFF_API_BASE` | `https://www.codebuff.com` | Upstream API base (the CLI's own). |
| `FREEBUFF_CLIENT_VERSION` | `0.2.40` | Version string sent with catalog requests. |

## API

| Endpoint | Description |
| --- | --- |
| `GET /v1/models` | OpenAI model list with Freebuff metadata (`context_window`, `modes`/`reasoning_efforts`, default/fixed reasoning effort, `recommended`, `section`, `data_use`, `freebucks`). |
| `POST /v1/chat/completions` | OpenAI chat completions; `stream: true` yields live SSE with `reasoning_content` and `content` deltas; `reasoning_effort` selects a supported effort. |
| `GET /health` | Login state, catalog size, Freebucks balance, last request outcome. |
| `DELETE /v1/session` | Compatibility no-op (the CLI owns its session lifecycle). |

Only `POST /v1/chat/completions` requires the API key (`Authorization: Bearer <key>`).

Example:

```sh
curl -s http://127.0.0.1:28765/v1/chat/completions \
  -H "Authorization: Bearer $(cat data/opencode/api-key.txt)" \
  -H "Content-Type: application/json" \
  -d '{"model":"freebuff/deepseek-v4-1-flash","reasoning_effort":"high","messages":[{"role":"user","content":"Reply with exactly: OK"}]}'
```

(The `freebuff/` prefix is optional: `deepseek-v4-1-flash`, the catalog key
`m-8db1ccbba6` and the display name all resolve to the same row. Requested
reasoning efforts must be part of the model's supported ladder; invalid values
return HTTP 400 with the available efforts.)

## Models and their modes

`/v1/models` reports each catalog row with:

- `context_window` and `multimodal`,
- `modes` and `reasoning_efforts` — the reasoning effort ladder the row supports
  (e.g. `["minimal","low","high"]`); rows without a ladder omit it,
- `default_reasoning_effort` and `fixed_reasoning_effort` — the catalog default
  for ladder models and the fixed effort for models without a ladder,
- `data_use` — `service` or `training` (some rows train on your prompts),
- `freebucks` — the row's current price, `section` — the picker section
  (`powerful`, `optimized`, `standard`, `premium`), `recommended`, and
  `tagline`.

Locked (paid-plan) and not-yet-open rows are never offered. The generated
OpenCode config uses the V2 `providers` format with
`package: "@opencode/ai/providers/openai-compatible"`, `settings`, explicit
`capabilities` (`tools: false`, text input/output, reasoning effort ladder),
`compatibility.reasoningField: "reasoning_content"` and each model's context
limit. It is regenerated periodically so login or catalog changes are picked
up automatically.

## Development

```sh
docker build --target test -t freebuff2api:test .
docker run --rm freebuff2api:test
```

The test image runs typecheck plus the unit and end-to-end tests with a stubbed
CLI, so no account is needed. Tests are intended to run inside this isolated
Docker image rather than on the host.

Layout:

```text
Dockerfile              multi-stage build: test stage, TS compile, Node + Python + freebuff CLI
docker-entrypoint.sh    runs explicit commands (freebuff login) or the bridge by default
docker-compose.yml      one-click deployment, models init service, reset profile
src/bridge.ts           OpenAI-compatible HTTP server
src/catalog.ts          the CLI's catalog wire (credentials, device signing, snapshot)
src/cli.ts              runs the official CLI via the PTY helper and streams events
scripts/freebuff-cli.py PTY driver (adapted from freebuff-opencode-plugin, MIT)
src/opencode.ts         generates the OpenCode V2 provider config + key files
src/models.ts           bundled fallback snapshot of the catalog
test/                   unit + end-to-end tests (stubbed CLI)
.github/workflows/      CI (container tests, Docker build) and release (GHCR + GitHub Release)
```

CI runs typecheck and tests inside the isolated Docker test stage, then builds
the production image on every push and pull request. The release workflow
triggers when the `package.json` version changes on `main` (or manually via
workflow_dispatch): it re-runs the tests in Docker, pushes pinned multi-arch
tags `vX.Y.Z` and `X.Y.Z` (no floating `latest` tag) to
`ghcr.io/jdkokie14858-lgtm/freebuff2api`, and creates the GitHub Release from
the matching `CHANGELOG.md` section. GHCR packages start private: after the
first release, switch the package to public under the repo's *Packages*
settings if you want passwordless pulls.

## Notes and limitations

- One chat at a time: the official CLI is an interactive terminal, so chat
  requests are serialized. Concurrent prompts queue up.
- Only the latest user message of each request is forwarded. The CLI keeps its
  own conversation, system prompt and tool runtime; re-sending a client's
  whole transcript would duplicate context.
- The free tier's quota is enforced server-side by Freebuff. Some catalog rows
  train on prompts (`data_use: "training"`); check the row before sending
  anything sensitive.
- **Use at your own risk.** Upstream states free mode is CLI-only; this project
  stays on the CLI's side of that line, but automated use may still violate
  the terms of service. Nothing here bypasses authentication or quota.
- The `freebuff` CLI is installed at image build time from the pinned
  `freebuff@0.2.40` release.
- Tool calls are not exposed through the OpenAI API (the generated config sets
  `tools: false`); the CLI still uses its own tools internally and reports
  activity through `reasoning_content`.

## Credits

- [SimonStnn/freebuff-opencode-plugin](https://github.com/SimonStnn/freebuff-opencode-plugin) (MIT) — the PTY driver, the catalog client and much of the
  request routing in this repo are adapted from it.
- [uwuclxdy/clauth-freebuff-proxy](https://github.com/uwuclxdy/clauth-freebuff-proxy) — documentation of the CLI's wire.
- [dev3haven/opencode-free-models-docker-compose-one-click](https://github.com/dev3haven/opencode-free-models-docker-compose-one-click) — the one-click compose shape (generated key + config) this project follows.

## License

[MIT](LICENSE).
