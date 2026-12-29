# CLAUDE.md — apps/server (paged.server)

`apps/server` of the monorepo `paged-media/paged`: the optional remote for
repository-backed documents. Dual-licensed AGPL-3.0-only OR PMEL. Read
[`docs/concept.md`](docs/concept.md), [`docs/adr/`](docs/adr/README.md) (range 950–999) and
[`server/README.md`](server/README.md) first.

## Status: parked (2026-11-30)

Built and tested on every change, deployed by nothing in this repository. The owner parked
it: dependency and security fixes, no new features until a deployment is planned; the rate
limits and quotas are decided (ADR 955, amendment of 2026-11-29).

## Layout

- `server/` — its own Cargo workspace (own `Cargo.lock`, `rust-toolchain.toml`, `deny.toml`),
  the Moon project `server`: `crates/paged-server` and `crates/paged-server-tests` (the
  client is the engine's `paged-sync`); `engine/` holds
  the headless engine lane's container files (ADR 953).

## Commands

```bash
moon run server:rust-check && moon run server:rust-lint && moon run server:rust-test
(cd server && cargo test --workspace)      # the same without Moon
(cd server && cargo deny check)
```

CI: `.github/workflows/server-rust.yml`, and `server-engine-image.yml` (the engine's container image).
