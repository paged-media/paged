# ADR 955 — Rate limits and storage quotas

- **Status:** Accepted 2026-11-28. Unit-tested natively; not yet exercised against a
  running Worker.
- **Scope:** `server/crates/paged-server/src/limit.rs` (the arithmetic and the two calls),
  `auth_object.rs` (`limit` op), `workspace_object.rs` (`internal/limit`, `usage`),
  `store.rs` (`used`), `repo_object.rs` (admission), `lib.rs` and `mcp.rs` (where requests
  are charged).

## Context

Registration is open, any signed-in identity is the first writer of any unowned personal
repository, and a signed download link can be followed any number of times. Nothing bounded
how often any of that happened or how much was stored.

## Decision

1. **One primitive: a token bucket** (`Rate`, `Bucket`, `Rate::take`). It counts requests
   or bytes, in whole numbers. A refusal takes nothing and says when the cost fits.
2. **Buckets live in Durable Objects that exist anyway**, in a `limits` table, so a take is
   atomic and the deployment gains no binding and no migration:
   - a caller who is not signed in is known by network address (IPv4 address or IPv6 /64);
     the bucket is in the `AuthObject`, which every sign-in route calls anyway;
   - a signed-in identity's buckets are in its home directory object
     (`WorkspaceObject` `home:<identity>`), one call from the Worker, whichever repository
     the request is for. An agent is charged to the person it acts for.
3. **Charges are taken together or not at all** (`take_all`): a request refused for its size
   does not spend a request.
4. **Quotas are admission, not cleanup.** A repository counts the bytes of its objects
   (`DoStore::used`, kept beside the rows) and admits an upload whole before storing any of
   it: one object, the repository's total. The home directory holds what each personal
   repository reported at its last ref move, and refuses bytes once their sum is at the
   identity's quota.
5. **Uploads without a ref do not stay.** Uploading arms the maintenance alarm; the alarm
   re-arms while something unreachable is still inside its grace period.
6. **A bucket untouched for an hour is full**, whatever its rate (a test holds every rate to
   that), so its row is deleted.

## Consequences

- Every write and every MCP message costs one more Durable Object call (the home
  directory). Reads are not charged.
- All buckets of callers who are not signed in share the one `AuthObject`. That is the
  object sign-in already depends on; it is also the place a flood from many addresses lands.
- The identity quota follows ref moves, not uploads: between two ref moves it is the
  `bytes` bucket and the repository quota that bound what one identity adds.

## Open, for the owner

- **A ceiling on stored registrations.** Each address may register 20 clients an hour and
  a registration is kept a year. A total cap would let whoever fills it deny registration
  to everyone, so none is set.
- **Workspace totals.** A workspace's repositories each have the repository quota; the
  workspace as a whole has none (its directory records the usage, nothing reads it).
- **The evidence log** grows with every governed attempt and is never truncated. A
  member's attempts are bounded by the `write` bucket only.
- **Working copies of runs that never end** stay until their repository is erased. A
  bucket lifecycle rule on `w/` is a deployment setting.
- **Reads** (GET routes) are not limited.
- The numbers themselves (`Limit::rate`, `Quota::default`).

## Amendment 2026-11-29: the numbers are kept

The owner kept the defaults as they stand: `Limit::rate` (registrations 20 an hour per
address; sign-ins 60 a minute; writes 600 at once, then 300 a minute; uploads 2 GiB an hour;
MCP messages 240 at once, then 120 a minute; downloads 30 a minute) and `Quota::default`
(64 MiB per object, 5 GiB per repository, 20 GiB per identity). The items listed above as open
stay unlimited: total registrations, workspace totals, the evidence log's growth, working
copies of runs that never end, and reads. They are revisited with traffic, not before.
