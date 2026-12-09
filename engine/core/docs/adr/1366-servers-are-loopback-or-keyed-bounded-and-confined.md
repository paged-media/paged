# ADR 1366 — Servers are loopback or keyed, bounded, and confined to their sandbox

- **Status:** Accepted 2026-12-09.
- **Scope:** `crates/paged-serve` (`auth.rs`, `admin.rs`, `server.rs`, `process.rs`),
  `crates/paged-host-api` (`path.rs`, `fs.rs`, `options.rs`), `crates/paged-host` (`link.rs`,
  `package.rs`, `app/`), `crates/paged-jobs` (`jobs.rs`, `fetch.rs`), `crates/paged-cli`
  (`serve.rs`, `jobs.rs`, `ids.rs`, `instance.rs`), `crates/paged-compat-ids-soap` (`flags.rs`).
  Phase 8 of [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md); the review
  itself, its findings and the owner's decisions are
  [docs/automation/security.md](../automation/security.md). Amends
  [ADR 1328](1328-instances-run-in-supervised-processes.md) (the admin endpoint, the child's
  connection) and [ADR 1362](1362-a-job-store-with-retention-limits-keys-and-signed-urls.md) (the
  store, the keys).

## Context

Phases 2 to 6 built three servers on one runtime: `paged serve`, InDesign Server's SOAP interface
and the job API. Each phase held its own surface; nobody had looked at them together as a caller
with bad intentions would: what is reachable without a credential, what bounds a client's use of a
connection, and whether a script, a document or a job can read or write the machine outside the
folder it was given. The review found the admin endpoint open on the public bind, no connection
cap, the child's connection taken from whoever came first, three ways out of the sandbox (a
symbolic link, a Windows spelling, a document's link) and secrets in job errors.

## Decision

1. **Exposure.** A server without keys binds to loopback. The admin endpoint binds to loopback
   (`--admin-bind`, default `127.0.0.1`) on every server; any other address needs a key
   (`--admin-key-file`, or `$PAGED_ADMIN_KEY`), else the server refuses to start. A keyed admin
   endpoint takes `Authorization: Bearer <key>` (401 with `WWW-Authenticate: Bearer` without it)
   and refuses the plain line commands (`ping`, `kill`), which carry no credential. `paged serve`
   and SOAP, which have no keys (InDesign Server's clients send none), say at start when they bind
   to another address; thread isolation says that a crash takes the server down.
2. **Keys in one place.** `paged_serve::Keys` holds the job API's, the cloud routes' and the admin
   endpoint's keys as SHA-256 digests, compares digests in constant time (so a key's length is not
   told either), and prints only their count.
3. **Bounds.** A listener holds at most 512 connections (one more is answered 503 at once and
   closed); a request head at most 64 KiB and 100 headers; the admin endpoint's body at most
   64 KiB. A slow head is cut at the header timeout (60 s; SOAP 300 s, for its kept-alive
   sessions).
4. **The child's connection.** A child instance proves itself with a random 128-bit token in a
   bounded hello, compared in constant time; any other connection to the supervisor's port is
   closed and the supervisor waits on for its child.
5. **The sandbox.** A sandbox path's segment holds no `\` or `:` (a separator, a drive or a stream
   on Windows). A mounted folder is left by no symbolic link: a path's deepest existing ancestor
   must resolve below the mount's real path, and a dangling link is refused. A server's documents
   read their links below its mounts and the operator's link folders only
   (`OpenOptions::link_roots`, set by the server's host, never by a script), after every symbolic
   link, whatever the link spells (absolute, `..`, mapped); `package` copies nothing else. A
   script's colour profile is an installed profile's name or a file of the sandbox. The command
   line and `paged ids run` keep reading links anywhere, as the operator's own tools.
6. **The job store and outputs.** The store is made the server's own (mode 0700); a store that is
   a link, or that another user made, is refused with a message naming `--store`. An output is a
   plain file below the job's `out/`, reached through no link. `paged serve`'s scratch folder for a
   call is new, random and 0700. A full store makes room with the job that ended first (its
   retention runs from its end), no longer the first submitted, which may have ended a moment
   before its caller polls.
7. **Fetches.** An error shows each URL without its query and fragment (a presigned URL's
   signature is a secret, and a job's error is read by every key holder). 6to4, Teredo, local-use
   NAT64, the benchmarking and the discard-only IPv6 ranges are not public addresses.

## Evidence

- `crates/paged-serve/tests/instances.rs`: `the_admin_endpoint_is_loopback_or_keyed` (a public
  bind without a key refused; a keyed endpoint answers 401, then 200 with the key, and refuses
  the line commands). `tests/server.rs`: `a_listener_past_its_connections_answers_503_at_once`,
  `a_request_head_past_the_limits_is_refused`. `src/process.rs`:
  `only_the_connection_with_the_token_is_the_childs`. `src/auth.rs`'s tests.
- `crates/paged-host-api`: `path::tests::no_segment_is_a_separator_a_drive_or_a_stream`,
  `fs::tests::a_link_out_of_the_folder_is_refused`; `paged-compat-ids-dom`:
  `es::path::tests::encoded_spellings_are_no_way_out`.
- `crates/paged-host`: `link::tests::a_confined_link_is_found_inside_its_roots_only` (an absolute
  path, a `file:` URL, `..`, a map and a symbolic link, each found when open and missing when
  confined); `tests/it/app.rs` `a_confined_host_reads_no_link_outside_its_mounts` (drawn missing,
  not packaged) and `a_scripts_colour_profile_is_a_file_of_the_sandbox`.
- `crates/paged-jobs`: `jobs::tests::an_output_is_a_plain_file_of_the_jobs_own`,
  `the_store_is_the_servers_own`, `a_full_store_removes_the_job_that_ended_first`, `fetch::tests::an_error_shows_a_url_without_its_query`,
  `addresses_that_are_not_public_are_named`.
- `fuzz/seeds/ids_soap/`: deep nesting, an external entity, undefined and out-of-range
  references (the parser already refused each; its unit tests say so).

## Consequences

- A deployment that exposed the admin port on a public address must give it a key or move it to
  loopback; the server says so when it refuses to start.
- A document on a server whose links point outside the mounts and link folders draws them missing
  and reports them so; the operator names the folder with `--link-folder` or a mount.
- The owner's decisions (SOAP's header timeout, no authentication on `paged serve` and SOAP, keys
  that are not tenants, the confined roots) kept their safe defaults (the owner,
  decided 2026-12-09) and are listed in `docs/automation/security.md`, with one considered and
  not adopted (a permission of its own for a plug-in's plain labels).
