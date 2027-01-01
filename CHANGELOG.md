# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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

[1.0.0]: https://github.com/jdkokie14858-lgtm/freebuff2api/releases/tag/v1.0.0
