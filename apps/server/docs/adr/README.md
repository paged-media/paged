# Architecture decision records

An ADR records one load-bearing decision that has been made: what was decided, what in the
code shows it, and what it obliges other code to do. Records in this repository use
950–999 (the register of all records lives with the private notes).

| ADR | Title | Status |
|---|---|---|
| [950](950-one-worker-durable-objects-and-r2.md) | paged.server is one Rust Worker, Durable Objects and R2 | Accepted 2026-10-18 |
| [951](951-sign-in-oauth-for-clients-oidc-upstream.md) | Sign-in: an OAuth 2.1 server for clients, OpenID Connect upstream | Accepted 2026-10-18 |
| [952](952-mcp-agents-and-the-live-relay.md) | MCP: one catalog, agents acting for a person, the live relay | Accepted 2026-10-18 |
| [953](953-the-headless-engine-lane.md) | The headless engine lane | Accepted 2026-10-18 |
| 954 | Data sources through Hyperdrive | Proposed, deferred |
| [955](955-rate-limits-and-quotas.md) | Rate limits and storage quotas: token buckets in existing Durable Objects | Accepted 2026-11-28 |
