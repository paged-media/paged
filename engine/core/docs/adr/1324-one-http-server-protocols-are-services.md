# ADR 1324 — One HTTP server: protocols are services, connections keep their identity, instances own a host

- **Status:** Accepted 2026-12-06.
- **Scope:** the new crate `crates/paged-serve`; `paged-cli` (`serve.rs`, formerly `engine_serve.rs`;
  `cli.rs`: `serve`, with `engine-serve` its alias; `cli.json` records a command's aliases); the
  core-ci guard that keeps the HTTP stack out of the wasm builds. Phase 1, server track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md) (§4: one HTTP server in
  the core, protocols are services on it). Server ADR 953's headless lane is its first caller.

## Context

`paged engine-serve` spoke HTTP by hand over `std::net`: it read a request line and a
`content-length`, answered with `connection: close`, and handed whole connections to worker threads
through a bounded queue. That was enough for one caller (paged.server's container) and nothing
else: no chunked request body, no `Expect: 100-continue`, no keep-alive, no connection identity.

PM-0022 brings protocols whose clients need all of these. InDesign Server's SOAP clients keep a
connection alive and bind a session to it; generated SOAP stacks send chunked bodies, some ask for
`100 Continue` before a large body, some still speak HTTP/1.0. The cloud routes and paged's job API
follow. Each protocol writing its own server would mean as many HTTP implementations, each with its
own timeouts, limits, logs and bugs.

And the document work cannot run where the sockets are: `CanvasModel` is not `Send`, so a document
host lives on one thread and every call that touches it must be carried there.

## Decision

### 1. One crate has HTTP code

`paged-serve` is the only crate with an HTTP stack: hyper 1 (only `http1` and `server`) on a tokio
current-thread runtime (`rt`, `net`, `time`, `sync`), with hyper-util's tokio adapters and
http-body-util's bounded body. The crates it adds to the lockfile are hyper, hyper-util, http-body,
http-body-util, httpdate, atomic-waker, mio and socket2 (MIT or Apache-2.0); tokio was already
there. It is native only; a core-ci guard keeps hyper and tokio's runtime and sockets out of the
crates the wasm builds compile (`paged-canvas-wasm`, `paged-sdk`, `paged-host-api`,
`paged-compat-ids-dom`), on wasm32 and on the host, and checks that the pattern still matches
`paged-serve` itself.

### 2. A protocol is a service

```rust
pub trait Service: Send + Sync + 'static {
    fn name(&self) -> &str;                                       // in the request log
    fn call(&self, request: Request, conn: &mut ConnectionCtx) -> Response;
    fn max_body(&self) -> usize { DEFAULT_MAX_BODY }              // 64 MiB
    fn reject(&self, why: &Rejection) -> Response { /* text */ }  // the protocol's own shape
}
```

`Request` is the method, the path (escapes kept) and query, the version, the headers (names in
lower case) and the whole body with its transfer coding removed, and the prefix it was routed by.
`Response` is a status, headers, a body and `close` (close the connection after it). A service
never sees hyper, a socket or the runtime. `call` runs on a blocking thread beside the runtime, so
it may wait (on an instance); one connection's requests are answered in order, different
connections' in parallel. A service that panics is answered 500 and its connection closed; the
server goes on.

### 3. Connections keep their identity

A `ConnectionCtx` is made when a connection is accepted and dropped when it closes: its `ConnId`
(unique within the server, stable for as long as the client keeps the connection), the peer and
listener addresses, the number of requests it carried, and typed slots
(`slot`, `slot_or_insert_with`, `insert_slot`, `remove_slot`) where a service keeps what belongs to
the connection, such as a protocol's session. The slots drop with the connection.

### 4. HTTP/1.x as clients speak it

- Keep-alive: HTTP/1.1 by default, HTTP/1.0 when the client asks with `Connection: keep-alive`;
  an HTTP/1.0 request is answered as HTTP/1.0.
- Chunked request bodies are read whole.
- `Expect: 100-continue` is answered when the service's body is read. A body whose
  `Content-Length` is over the service's `max_body` is refused (`Rejection::TooLarge`, 413 in the
  service's shape) before any go-ahead; a chunked body that grows past it is refused when it does.
- Timeouts: a request's head must arrive within `header_timeout` of the server starting to wait
  for it, which also closes a kept-alive connection idle that long (default 300 s); its body within
  `body_timeout` (60 s; 408).
- Graceful shutdown: `ServerHandle::shutdown` stops accepting, closes idle connections and lets the
  requests in flight finish within `shutdown_grace` (10 s).
- One JSON line per request (`{"event":"request","at",…,"listener","conn","peer","method","path",
  "service","status","in","out","ms"}`) on standard error, or to a function (tests), or nowhere.

### 5. Routes and listeners

A listener serves its `Routes`: services mounted by path prefix (the longest prefix that matches
at a segment boundary wins: `/run` answers `/run` and `/run/x`, not `/runner`) and a fallback; a
path nothing answers is 404. A server has as many listeners as it is given, each with its own
routes (the admin port of Phase 2A is a second listener). `Server::listen` binds at once, so an
address in use fails before anything runs.

### 6. Instances own a host

`Pool<H>` runs `instances` threads (default one, as InDesign Server runs one: calls in order,
state persisting between them). Each builds its `H` with the factory it is given, on its own
thread, so `H` need not be `Send`: a `Box<dyn DocumentHost>`. One bounded queue feeds them;
`Pool::call(job)` runs the job on the next free instance and waits for its answer.

- A full queue answers `CallError::Busy` at once; the service turns it into its own busy error.
- A panic inside a call is caught (as `engine-serve`'s `run_guarded` caught it), the call answers
  `CallError::Panicked` with the message for the log, and the instance's state is rebuilt by the
  factory (the old one dropped under its own guard); the next call runs on the fresh state.
- A factory that fails at the start fails `Pool::start`; one that fails on a rebuild stops that
  instance (`CallError::Stopped` once none is left).

Child-process isolation, per-call timeouts and a session pinned to an instance (PM-0022 Phase 2A)
come behind the same `Pool::call`.

### 7. `paged serve`, the HTTP API; `engine-serve`, its earlier name

`engine-serve`'s `POST /run` and `GET /healthz` are a service of `paged-serve` (`RunService`), and
the command is `paged serve`: paged's own HTTP API (PM-0022 §4). `paged engine-serve` is the same
command under a visible alias, one implementation with the same flags: the container of server ADR
953 starts `paged engine-serve` and its Dockerfile is unchanged. `cli.json` lists the alias
(`aliases`, written only for a command that has one) so the generated reference names both
spellings.

The contract stays: the request and response bodies and statuses, the greeting line, the flags.
Every answer still closes its connection, so a caller that reads to the end of the stream keeps
working. The workers are a pool of `--workers` instances with no state (each call opens its own
engine session and scratch directory: ADR 953's statelessness) behind a queue of `--queue` calls;
a full queue answers 503 at once, a panic 500 with the instance answering the next call.

A call runs on an application host of its own, paged-host's `App` (engine ADR 1323), its sandbox the
call's scratch directory: it opens the document, fills the template's fields
(`template::fill_as`, the role the call names), runs the script (`App::run_script`, the editor's
budgets as before), renders (`App::render_file`) and exports (`export::export_wire`, which
`paged export`'s `export` reaches with the PDF options resolved) through the functions the command
line's `paged template fill`, `paged script`, `paged render` and `paged export` use: one path, not
the session protocol's second one. A call's PDF options keep the wire's spelling.

What changed on the wire: responses carry hyper's `date` header and the canonical reason phrase
(a 422 says `Unprocessable Entity` where the old server wrote `Error`); chunked bodies and
`Expect: 100-continue` work; a body over 256 MiB is refused as before (413, `{"error": "the
document is too large"}`) and one that stops arriving is 408 `{error}` where the connection used to
drop; a request's head or body has 60 s, as the old read timeout gave it; standard error gets one
log line per call after the greeting.

## Evidence

- `crates/paged-serve`: unit tests of the slots, the request helpers, the routes, the log line and
  the pool (state shared between calls, a panic rebuilds the state and the next call runs, a full
  queue is busy at once, a failing factory stops the start); `tests/server.rs` over real sockets
  with a client written byte by byte: keep-alive keeps one identity and its slot, chunked bodies,
  `100 Continue` before the body and a refusal without one, HTTP/1.0 closed and kept alive, a
  chunked body over the limit, a body that stops arriving, an idle connection closed after the
  header timeout, a service asking to close, no route, a panicking service, two listeners, an
  address in use, a shutdown that lets the call in flight finish, the request log.
- `crates/paged-cli/tests/it/engine_serve.rs` is unchanged and passes against the migrated service
  (it starts `paged engine-serve`). The golden transcripts moved from `paged.engine-serve` to
  `paged.serve`; only the command line and the help text changed, the bodies of `call.txt` are
  the same; the `serve` golden test asserts that `engine-serve --help` prints `serve --help`. The
  service's unit tests: a panicking call is 500 and the next call 200, three times over one
  instance; a body too large is the JSON refusal.

## Consequences

- Every HTTP protocol of paged is a service of this crate: the SOAP interface of InDesign Server
  ([ADR 1325](1325-indesign-servers-soap-interface-is-a-service.md)) is the second; the job API and
  the cloud routes follow.
- A protocol keeps per-connection state in a slot, not in a map keyed by address.
- The deployments of the headless lane may switch to `paged serve` at any time; `engine-serve`
  stays as long as one starts it.

## Amendment 2026-12-06 — instances run a worker, in a supervised process by default

[ADR 1328](1328-instances-run-in-supervised-processes.md) replaces §6's closure-based `Pool<H>`: an
instance owns a `Worker` that answers a call's bytes, on a thread or in a child process its
supervisor restarts after a panic, a crash or a call past the deadline, behind one dispatcher that
also binds sessions to instances; the admin port of §5 is ADR 1328's `Admin`, and a listener may
answer line commands beside HTTP. §7's `paged serve` gains `--instances` (`--workers` its alias),
`--isolation` (process by default), `--script-timeout`, `--port-per-instance`, `--admin-port` and
`--home`; an instance that crashed is answered 500 and a call past the limit 504, and the greeting
names the address bound.

## Amendment 2026-12-25 — a request is refused by its head, and the bodies held are bounded

- **`Service::authorize`** answers a request from its head before its body is read. The job API and
  the admin endpoint check their keys there, so a caller without a key gets the same `401` as before
  but cannot make the server hold a body. What a refused client still sends is read past and dropped
  up to 1 MiB and two seconds, and the connection goes on; past that, or when the client asked with
  `Expect: 100-continue`, it closes. The hook runs on the server's own thread and must not block.
- **`Config::max_body_bytes`** (1 GiB) bounds the request bodies a server holds at once, over all its
  listeners: what has arrived of the ones being read, and the ones whose requests are being answered.
  A request past it is answered `503` in the service's shape (`Service::overloaded`). `paged serve`
  sets it to its queue's bytes and one body of the largest size per instance.
