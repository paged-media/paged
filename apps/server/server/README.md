# paged.server (Rust)

**Parked (2026-11-30):** built and tested, not deployed by this repository; no new
features until a deployment is planned.

The optional remote for paged repositories (core ADR 180): a Cloudflare Worker,
one Durable Object per repository (SQLite: refs, evidence, commits, trees, small
blobs), and R2 for large blobs. The repository format and its governance are
core's `paged-repo` crate — the same code the editor runs in the browser.
The browser is complete without this server; this adds sync, sharing and (next)
an MCP endpoint. Concept: `../docs/concept.md`.

| Crate                       | What                                                            |
| --------------------------- | --------------------------------------------------------------- |
| `crates/paged-server`       | the Worker + `RepoObject` Durable Object (wasm32, `worker` 0.8) |
| `crates/paged-server-tests` | the integration tests, against a running Worker                 |

The native client is the engine's `paged-sync` (`engine/core/crates/paged-sync`): push
(send only what the server lacks), pull, projections. `paged library push`, `pull` and
`clone` run it (engine ADR 1524).

## HTTP (M1)

| Route                                |                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| `POST /v1/r/{repo}/have`             | JSON `[address]` → the ones the server lacks                                         |
| `PUT /v1/r/{repo}/objects`           | a pack; every record checked against its address; large blobs to R2 before their row |
| `GET /v1/r/{repo}/refs`              | `{name: address}`                                                                    |
| `POST /v1/r/{repo}/refs/{name}`      | `{expected, new}`: compare-and-set through the kernel's governance                   |
| `GET /v1/r/{repo}/log/{ref}`         | first-parent history                                                                 |
| `GET /v1/r/{repo}/objects/{address}` | one object, immutable                                                                |
| `GET /v1/r/{repo}/file/{ref}`        | the `.paged` projection; `?history=1` carries the history                            |
| `GET /v1/r/{repo}/evidence`          | the evidence log                                                                     |

| `GET/POST /v1/r/{repo}/cr` | change requests: list, open `{source, target, title}` |
| `POST /v1/r/{repo}/cr/{id}/{approve,merge,close}` | approvals bind to the source head they saw; merge goes through the kernel |
| `POST /v1/r/{repo}/fetch` | `{want, have}` → one pack of what `want` adds (pull) |

Errors are RFC 9457 problem+json. A personal repository (`/v1/r/…`) is owned by its
first writer.

## Workspaces

`/v1/w/{ws}/r/{repo}/…` takes the same routes for a workspace's repository, which
obeys the workspace's policy and refuses everything when it cannot read one.

| Route                       |                                                                                                                   |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `POST /v1/w/{ws}`           | create; the caller is its owner                                                                                   |
| `GET /v1/w/{ws}/policy`     | `{seq, policy}`: roles (owner, editor, reviewer, viewer), agent autonomy, `main_merge_only`                       |
| `PUT /v1/w/{ws}/policy`     | `{expected_seq, policy}`: owner only, compare-and-set; a policy that does not parse or leaves no owner is refused |
| `GET /v1/w/{ws}/policy/log` | every version, each hash naming the one before                                                                    |

## Sign-in

paged.server is an OAuth 2.1 authorization server for its clients (an MCP client
such as Claude, the editor, the CLI) and delegates identity to any OpenID Connect
provider.

| Route                                         |                                                                              |
| --------------------------------------------- | ---------------------------------------------------------------------------- |
| `GET /.well-known/oauth-authorization-server` | RFC 8414 metadata                                                            |
| `GET /.well-known/oauth-protected-resource`   | RFC 9728; a 401 names it in `WWW-Authenticate`                               |
| `POST /oauth/register`                        | RFC 7591 dynamic registration; public clients, https or loopback redirects   |
| `GET /oauth/authorize`                        | PKCE S256 only → the provider (code + PKCE + nonce) → `/oauth/callback`      |
| `GET /oauth/callback`                         | checks the provider's answer, then shows the consent page                    |
| `POST /oauth/consent`                         | the signed-in person's answer; only "allow" mints a code for the client      |
| `POST /oauth/token`                           | `authorization_code` (one-time, PKCE-checked) and `refresh_token` (rotating) |

- Registration is open, so it grants nothing by itself. Redirect URIs are matched
  character for character (at most eight per client, https or loopback http, no
  fragment, no credentials). After the provider has said who is signing in, the
  consent page names the client, the origin its redirect URI points at and the
  signed-in person; the code is minted only when that person allows it. The
  consent id is random, lives five minutes and is spent by either answer.
- Access tokens are HMAC-signed (`PAGED_TOKEN_SECRET`, ≥ 32 chars) and live an
  hour: checking one needs no lookup.
- Registered clients, pending logins, one-time codes and refresh tokens live in
  the `AuthObject` Durable Object, so a code or refresh token is spent exactly
  once.
- The provider's ID token comes from its token endpoint over TLS with our client
  secret (OIDC Core 3.1.3.7). So issuer, audience, expiry and nonce are checked,
  and there is no JWKS code. The actor is `user:<sub>@<issuer host>`.
- Configuration: `OIDC_ISSUER`, `OIDC_CLIENT_ID`, and the secrets
  `OIDC_CLIENT_SECRET` and `PAGED_TOKEN_SECRET`. Without them every sign-in
  route answers 503.
- Service tokens still work: the `PAGED_TOKENS` secret maps SHA-256(token) →
  actor id. With neither tokens nor sign-in configured, every request is refused.

## MCP

`POST /mcp` is paged.server as an MCP server (Streamable HTTP: one JSON answer per
POST, no server-initiated stream; `GET` answers 405). The tools are core's
`paged-mcp` catalog, the same one `paged mcp` (stdio, native engine) offers.

- Sign-in: OAuth (a 401 names `/.well-known/oauth-protected-resource`). A service
  token also works.
- Every call is an agent's: `agent:<client>` acting for the signed-in person, in a
  run named by the `Mcp-Session-Id` the server hands out at `initialize`.
- Repositories check that person's role. The kernel confines the agent to
  `agent/<run>/…` refs at the default autonomy and records provenance on each of
  its versions. A model's change reaches `main` through `propose_change` and a
  person's approval.
- Store tools run here. Engine tools (`open_document`, `run_script`,
  `render_page`, `save_document`) act in the person's open editor tab, relayed
  through a Session Durable Object. `lookup_api` searches the embedded engine
  catalog. `download_link` mints a five-minute signed URL (`/v1/dl/…`) for the one
  version the ref is at when it is minted. The link reads that file and nothing
  else, only while the person it was minted for may read the repository, and
  each download is charged to that person's `download` limit.
- Tools with a view declare `_meta.ui.resourceUri = ui://paged/view` (MCP Apps),
  served by `resources/read`.

## Keeping a repository

- **Sealed at rest.** R2 bytes are AES-256-GCM sealed under the repository's own key.
  A sealed object is a version byte, a random 96-bit nonce and the ciphertext; the
  object's address is authenticated with it, so bytes sealed for one address do not
  open at another. Objects written before keys existed are read in plain from
  `r/…`, still checked by address.
- **Never cached.** Every answer but `/healthz` and the two `/.well-known` documents
  leaves with `cache-control: private, no-store`: what a repository answers depends
  on who asks.
- **Collected.** `POST …/gc` (owner) removes what no ref reaches. An object
  recorded in the last hour (`PAGED_GC_GRACE_MS`) is kept, because a push uploads
  before it moves its ref. The maintenance alarm also collects, ten minutes after a
  ref moves (`PAGED_MAINTENANCE_DELAY_S`).
- **Snapshotted.** The same alarm writes a write-once snapshot of the refs and the
  evidence head to `b/<repo>/<ts>.json`.
- **Erased.** `DELETE /v1/r/{repo}` (owner) destroys the key first, so whatever R2
  still holds is unreadable from that moment. It then deletes everything the
  repository wrote to the bucket (`src/keys.rs` is the one list): its sealed and
  plain blobs (`e/<repo>/`, `r/<repo>/`), its snapshots (`b/<repo>/`) and the
  working copies of the headless runs that opened it (`w/<run>.paged`, with each
  run's key). Then the rows, the pending maintenance alarm and the directory
  entry. Only the repository's own keys go: `e/acme/` is listed for direct
  children, so the personal repository `acme` leaves the workspace `acme` alone.
  This is crypto-shredding: an erasure that fails halfway still erased.

## Limits and quotas

One primitive, a token bucket, kept in the SQLite storage of Durable Objects
that exist anyway (`src/limit.rs`, ADR 955). A refused request answers `429`
with `Retry-After`; a refused size answers `413`.

| Limit      | Who                                  | Charged for                                      | Burst, then refill   |
| ---------- | ------------------------------------ | ------------------------------------------------ | -------------------- |
| `register` | network address (`AuthObject`)       | `POST /oauth/register`                           | 20, 20 an hour       |
| `sign-in`  | network address (`AuthObject`)       | every other `/oauth/*` route                     | 60, 60 a minute      |
| `write`    | identity (its home directory object) | every non-GET under `/v1/r`, `/v1/w`, `/v1/live` | 600, 300 a minute    |
| `bytes`    | identity                             | the body bytes of those requests and of `/mcp`   | 2 GiB, 2 GiB an hour |
| `mcp`      | identity                             | every `/mcp` message                             | 240, 120 a minute    |
| `download` | the person a link was minted for     | every `/v1/dl/…` download                        | 30, 30 a minute      |

- A network address is an IPv4 address or an IPv6 /64, from `CF-Connecting-IP`.
- An agent's requests are charged to the person it acts for.
- Stored objects have three quotas: one object (`PAGED_QUOTA_OBJECT_BYTES`, 64 MiB),
  one repository (`PAGED_QUOTA_REPO_BYTES`, 5 GiB) and the personal repositories of
  one identity together (`PAGED_QUOTA_IDENTITY_BYTES`, 20 GiB, as each repository
  last reported at a ref move). An upload is admitted whole before anything is
  stored. A value that is not a whole number of bytes leaves the default.
- An upload nobody follows with a ref is collected: uploading arms the maintenance
  alarm, and the alarm comes back while something unreachable is still in its
  grace period.
- `PAGED_RATE_LIMITS=off` switches the buckets off (not the quotas). It is for a
  local server under test, where every request comes from one address.

## Headless engine

With no editor tab connected, engine tools run headless:

- One `EngineObject` per MCP run holds the run's working document, sealed in R2 under a
  per-run key, and calls `paged engine-serve`. The service is stateless: each call brings
  the document and takes back what the engine made of it.
- `open_document` reads the version's projection as the agent. `run_script` and
  `render_page` go through the engine. `save_document` commits the working copy as the
  agent's version over the one it opened (route `commit-file`): on the agent branch it opened,
  else on a new `agent/<run>/edit-<version>`, so `main` does not move. A branch that has moved
  since is refused, as the working copy would undo what was written in between.
- **Locally**, `PAGED_ENGINE_URL` names a `paged engine-serve --port 8793` (core's binary).
- **In production**, a Cloudflare Container runs `server/engine/Dockerfile`, attached to
  `EngineObject`, with `PAGED_ENGINE_CONTAINER=1`. Add to `wrangler.jsonc` at deploy time:

  ```jsonc
  "containers": [{ "class_name": "EngineObject", "image": "../../engine/Dockerfile", "image_build_context": "../../../../..", "max_instances": 4 }],
  "vars": { "PAGED_ENGINE_CONTAINER": "1" }
  ```

  The build context is the repository root (`image_build_context`): the Dockerfile copies
  the engine's Cargo workspace from it (`engine/core`, `modules`, `platform/shared`). It is not in the
  local config, because `wrangler dev` would then need a Docker daemon.
  `.github/workflows/server-engine-image.yml` builds the image and exports a PDF through it; it
  has not been deployed yet.

## Live relay

An editor tab connects so a model's engine tools act in it:

1. `POST /v1/live` (signed in) `{document, title}` → `{session, url}`, where `url`
   holds a one-minute signed ticket. A browser cannot put a bearer token on a
   WebSocket, so it trades one for the ticket.
2. `GET /v1/live/{session}/ws?ticket=…` upgrades to the tab's WebSocket, held by
   that tab's `SessionObject`. It hibernates, so an idle tab costs nothing.
3. A model's `run_script`, `render_page`, `open_document` and `save_document`
   reach the tab as `{type:"call", id, tool, args, agent, run}`. The tab answers
   `{type:"result", id, result}` once it has shown the call, and once the person
   has allowed it if the tab asks. Calls wait two minutes.
4. Only the tab's owner's model may call it. `list_live_sessions` lists the
   caller's own tabs, from their home directory.

## Local

```bash
cd crates/paged-server
printf 'PAGED_TOKENS={"%s":"user:dev"}\n' "$(printf %s dev-token | shasum -a 256 | cut -d' ' -f1)" > .dev.vars
npx wrangler dev --port 8791            # builds with worker-build; local workerd, R2 and DOs
cd ../.. && PAGED_SERVER_URL=http://127.0.0.1:8791 PAGED_REQUIRE_SERVER=1 \
  cargo nextest run --profile server --run-ignored only
```

A plain `cargo test` (or `cargo nextest run`) runs what needs no server: the
unit tests of `paged-server` (sealing, token, link and redirect checks, the
consent page, who may reach a repository, the limit and quota arithmetic, which
bucket keys an erasure removes). The integration tests need a running Worker,
so they are `#[ignore = "server: …"]`: a plain run skips them, and an ignored run without `PAGED_SERVER_URL` reports
`unavailable: running server` (a failure under `PAGED_REQUIRE_SERVER=1`;
`docs/development/testing.md` at the repository root).

The tests also want `other-token` → `user:other` in `PAGED_TOKENS`,
`PAGED_RATE_LIMITS=off` (repeated runs register more clients than one address
may in an hour), and for
`tests/oauth.rs` (which plays the identity provider on 127.0.0.1:8792):
`OIDC_ISSUER=http://127.0.0.1:8792`, `OIDC_CLIENT_ID=paged-dev`,
`OIDC_CLIENT_SECRET=fake-idp-secret` and a `PAGED_TOKEN_SECRET`.

Nothing here deploys. Creating the bucket and deploying are separate,
deliberate acts.

## Not yet

Nothing has been deployed. (`paged-repo` and `paged-mcp` are path dependencies on
`engine/core/crates/` in this repository, so the server always builds against the
engine at the same commit.)
