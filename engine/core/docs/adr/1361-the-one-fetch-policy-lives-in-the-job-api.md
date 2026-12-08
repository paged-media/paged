# ADR 1361 — The one fetch policy lives in the job API

- **Status:** Accepted 2026-12-08. Amends
  [ADR 1014](1014-bindings-live-in-labels-and-the-engine-applies-them.md) amendment 5 (where the
  policy began, in `paged-cli`).
- **Scope:** `crates/paged-jobs/src/fetch.rs` (moved from `crates/paged-cli/src/fetch.rs`, which is
  gone), `paged-cli`'s `data.rs` (`paged data apply` reads the policy from `paged-jobs`), the
  presigned-URL stub the tests use (`paged-jobs::stub`). Phase 6 of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md).

## Context

`paged data apply` fetches the remote pictures a document's bindings name, through a policy
written for that: the origins a run lists (`--allow-origin`), size and time limits, redirects
re-checked, no credentials, a client compiled only into the `paged` binary. A job server fetches
its inputs from URLs and uploads its outputs to URLs it is given, for callers it does not know,
which is the textbook setting for request forgery: a URL that names the cloud metadata address, a
private service, or a public name that resolves to one. PM-0022 says the job API uses the one fetch
policy, moved into a core crate if it needs it, never copied.

## Decision

1. **One module.** The policy, its client and its errors live in `paged-jobs::fetch`; `paged data
   apply` and the job API both call it. The `paged` binary's `fetch` feature turns on
   `paged-jobs/client`; a build without it compiles the policy and fetches nothing.
2. **Origins.** An origin is `scheme://host[:port]`, compared exactly after normalising (scheme and
   host lowercased, the default port the same written or implied). A policy lists exact origins,
   every subdomain of a domain (`https://*.example.com`), or `*` (any https origin). Nothing is
   asked of an origin the policy does not list, a redirect's included; a job naming one is refused
   when it is submitted (`origin-not-allowed`).
3. **Addresses.** Unless the policy allows private addresses, a host is reached only when every
   address it resolves to is public: no loopback, private, link-local (the cloud metadata address
   `169.254.169.254` among them), shared (100.64/10), unspecified, multicast, documentation,
   benchmarking or reserved address, IPv4-mapped and NAT64 forms included. The check runs inside
   the client's resolver, on the addresses the connection is then made to, so a name cannot answer
   one address to the check and another to the connection (`address-refused`). `paged data apply`
   allows private addresses (its user's own run on their own machine; the origins listed are the
   consent); `paged jobs serve` refuses them unless `--allow-private-addresses` says otherwise (a
   test stub on loopback, never a shared network).
4. **Transport.** https for any listed origin, plain http only to the loopback host; no cookies, no
   credentials in a URL, no proxy (the `*_PROXY` variables are not read: a proxy is a host the
   policy did not list); the platform's trust store through rustls on `ring`.
5. **Redirects** are followed by a read only, at most `max_redirects`, each hop checked as the first
   request was (origin, transport, addresses). An upload follows none: a presigned PUT that answers
   a redirect fails.
6. **Limits.** At most `max_bytes` of body and `timeout` for the whole exchange, redirects included
   (`too-large`, `timed-out`); a fetch into a file that fails leaves no file. A job's inputs share
   one budget (`--max-input-bytes`); an upload is as large as the operation made it.
7. **Uploads** are a PUT of the file with its length (`content-length`, never a chunked body, which
   presigned URLs of the common storage services refuse) and its content type, answered 2xx.
8. **The stub.** `paged-jobs::stub` is a dependency-free stand-in for presigned storage URLs on the
   loopback address (GET a file, PUT a body, redirects, stalls, error statuses, a log of what it
   saw); only tests start it.

## Consequences

- The SSRF tests (`paged-jobs/tests/it/fetch_policy.rs`) hold the rules against the stub: loopback
  (by address and by name), link-local, private and unlisted origins refused before a byte is asked
  for; redirects to an unlisted origin and to the metadata address refused; a loop ended at the
  limit; a body past the cap cut off with no partial file; a stalled exchange ended at the time
  limit; an upload sent with its length and never redirected.
- The CLI's error texts and `paged data apply`'s behaviour are unchanged (its goldens hold them).
