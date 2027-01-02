# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.0] - 2027-01-02

### Added

- OpenCode V2 provider config generation (`providers`, package
  `@opencode/ai/providers/openai-compatible`, `settings`, `capabilities`,
  `compatibility`) with complete model metadata, reasoning effort ladders,
  context limits and a recommended default model.
- Reasoning effort support: `reasoning_effort` (and common aliases) is
  validated against the selected model ladder, passed to the PTY helper and
  applied through the CLI's catalog effort settings for that turn.
- Automatic waiting for the requested model display name in the CLI footer
  before typing the prompt, so catalog reconciliation selects the right model.
- `docker-entrypoint.sh` command dispatcher: `docker compose run --rm
  freebuff2api freebuff login` works without overriding the image entrypoint.
- Compose models init service that regenerates the OpenCode config from
  `/v1/models`, a `reset` profile service, named network and pinned image tags.
- Real-time SSE streaming from helper stdout while the CLI is still running;
  provider-prefixed model ids and catalog keys/names resolve correctly.
- Additional `/v1/models` metadata (`reasoning_efforts`,
  `default_reasoning_effort`, `fixed_reasoning_effort`, `recommended`,
  `premium`, `tagline`).

### Changed

- Upgraded the bundled CLI and default client version to Freebuff `0.2.40` and
  refreshed the fallback catalog snapshot to the live open models.
- Default host port in `.env.example` and Compose is `28765`.
- Tests run inside an isolated Docker test stage in CI and release workflows.
- Pinned base images, CLI version, npm dev dependencies and GitHub Actions.
- Release images are published only under fixed `vX.Y.Z` and `X.Y.Z` tags.
- The OpenCode provider config is refreshed periodically after startup.

### Fixed

- `Unsupported package for freebuff/deepseek-v4-1-flash` caused by the
  deprecated OpenCode V1 `provider`/`npm` config shape.
- Prompt admission using a stale default model while the CLI catalog was
  still loading (which triggered wrong-model quota errors).
- Login requiring an extra `--entrypoint ""` override because the image
  entrypoint ignored explicit commands.
- Streaming responses that previously buffered the whole helper output until
  process exit.

## [1.0.0] - 2027-01-01

### Added

- OpenAI-compatible HTTP bridge (`GET /v1/models`, `POST /v1/chat/completions`
  with streaming SSE, `GET /health`) in front of the official Freebuff CLI.
- Live model catalog read over the official CLI's wire
  (`GET /api/v1/freebuff/models` + `/api/v1/freebuff/session`) with Ed25519
  device-key signing, catalog-protocol headers, `refreshAt`-aware caching and a
  bundled fallback snapshot, so the model list and its modes stay current even
  though the web interfaces no longer show them.
- Prompt forwarding into the real `freebuff` CLI through a private PTY
  (`scripts/freebuff-cli.py`), reading the CLI's own chat transcript; reasoning
  and tool activity stream back via `reasoning_content`.
- Session continuity: `x-freebuff-session` headers map to Freebuff chat ids and
  continue conversations with `freebuff --continue`; the mapping survives
  restarts on the data volume.
- API key protection (env var, or generated and persisted on first start).
- Three account connection options: `FREEBUFF_AUTH_TOKEN`, a mounted CLI config
  directory, or interactive `freebuff login` inside the container.
- Generated OpenCode provider config, API key file and connection guide written
  to `./data/opencode/` on first start.
- Dockerfile (two-stage, Node 22 + Python 3 + official CLI) and one-click
  `docker-compose.yml`.
- CI workflow (typecheck, unit + end-to-end tests with a stubbed CLI, Docker
  build) and release workflow (multi-arch image to GHCR, GitHub Release from
  the CHANGELOG).
- Documentation: README with quickstart, environment reference and limitations;
  MIT license; this CHANGELOG.

[Unreleased]: https://github.com/jdkokie14858-lgtm/freebuff2api/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/jdkokie14858-lgtm/freebuff2api/releases/tag/v1.1.0
[1.0.0]: https://github.com/jdkokie14858-lgtm/freebuff2api/releases/tag/v1.0.0
