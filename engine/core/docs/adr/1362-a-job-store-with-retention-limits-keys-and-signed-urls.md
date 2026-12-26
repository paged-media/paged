# ADR 1362 — A job store with retention and limits, API keys, signed output URLs

- **Status:** Accepted 2026-12-08.
- **Scope:** `crates/paged-jobs` (`jobs.rs`: the store, its limits and the janitor; `auth.rs`;
  `sign.rs`), `paged jobs serve`'s flags. Phase 6 of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md), with
  [ADR 1360](1360-pageds-job-api-runs-the-command-lines-functions-asynchronously.md) (the jobs) and
  [ADR 1361](1361-the-one-fetch-policy-lives-in-the-job-api.md) (what is fetched).

## Context

A job server keeps files for callers it does not see again until they poll, answers anyone who
reaches its port, and hands out URLs to its outputs. Each of those needs a bound: how long and how
much it keeps, who may submit, who may download. The defaults have to be safe for the common
mistake (a server started on a public address with no thought about keys) and convenient for the
common case (a developer's server on their own machine).

## Decision

1. **The store.** Each job has a folder `<store>/jobs/<id>/work/`: its inputs while it runs, its
   outputs below `out/` after. The inputs are deleted when the job ends; the outputs stay until
   the job is removed. `--store` names the folder (default: `paged-jobs` in the system's temporary
   folder). Job records live in memory; a server that starts removes the job folders a previous
   run left (it does not know those jobs).
2. **Retention.** An ended job, its status and its outputs are kept for `--retention` hours
   (default 24), then removed with its folder by a janitor thread. Polling a removed job answers
   404.
3. **Limits.**
   - `--max-jobs` (default 1000): the jobs kept at once, in any state. A submission past it removes
     the oldest ended job first; when every kept job is still waiting or running it is answered
     429 (`store-full`).
   - `--max-queued` (default 256): jobs waiting for an instance; one more is answered 429
     (`queue-full`), with nothing recorded.
   - `--max-input-bytes` (default 1 GiB): a job's inputs together, inline, mounted and fetched (the
     fetch's cap is what remains of it); past it the job fails `too-large` (inline inputs are
     refused when submitted).
   - `--job-timeout`: an operation's time (a script's budget, then the instance's deadline and a
     restart); none by default, as `paged serve` sets none.
   - A request body is at most 64 MiB on the job API (inline inputs travel in it).
4. **API keys.** `--api-key-file` (one key a line, `#` comments) or `$PAGED_API_KEYS`
   (comma-separated); each key at least 16 characters. A call sends one as
   `Authorization: Bearer <key>` or `x-api-key: <key>`, compared in constant time; a missing key is
   `unauthenticated`, an unknown one `unauthorized`, both 401 with `WWW-Authenticate: Bearer`.
   **Without keys the server only listens on a loopback address**: `paged jobs serve --bind
   0.0.0.0` with no key refuses to start, so an open server is never exposed by accident.
   `/healthz` and the signed output URLs need no key.
5. **Signed output URLs.** Every output is served at
   `<public-url>/jobs/<id>/outputs/<path>?expires=<unix seconds>&signature=<hex>`: HMAC-SHA256 under
   the server's key over the method, the path and the expiry, checked in constant time; a URL past
   its time is refused even with a good signature (403 `url-expired`; a wrong or missing signature
   403 `bad-signature`). A URL holds for `--url-ttl` seconds (default 3600) and never past the
   job's removal. The key is random for each start, so a restart invalidates the URLs it signed,
   unless `--signing-key-file` gives one (at least 32 bytes). `--public-url` is the base clients
   reach the server at behind a proxy (default: the bound address).
6. **Mounts.** `--mount VPATH=DIR` lets a job read inputs from a folder of the server's
   (`"local": "/in/a.idml"`); `--mount-writable` also lets it write outputs there. Nothing else of
   the server's disk is reachable: the instance's sandbox is the job's working folder.

## Consequences

- The owner kept these defaults (2026-12-09): keys off only on loopback; 24 hours' retention;
  signed URLs for an hour; a random signing key per start; records in memory.
- The tests hold each bound: a full queue answered 429 and a full store making room from its
  oldest ended job; inputs past the limit failing; an operation past its time failing; an expired,
  an altered and a missing signature refused, and a signature for another job's path; keys asked
  for everywhere but on a signed URL; a server without keys refusing a public address.

## Amendment 2026-12-25 — the queue is bounded in bytes, and a store is one server's

- `--max-queued-bytes` (1 GiB) bounds the requests of the jobs waiting, inline inputs included; one
  more is `queue-full` (429), as past `--max-queued`. A job is always taken when none waits. A waiting
  job that is cancelled lets its inline bytes go.
- A job that is refused no longer removes an ended one: room is made only for a job that is taken.
- A server holds its store's `lock` file while it runs, and a second server on the store is refused
  with an error that names `--store`. Each used to remove the other's jobs as a previous run's. The
  system drops the lock when the process ends, however it ends.
