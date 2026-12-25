# ADR 1328 — Instances run in supervised processes, with sessions, time limits, an admin endpoint, logs and a home

- **Status:** Accepted 2026-12-06; amendment 1 2026-12-08 (a crash is told from a time-out by what
  became of the child).
- **Scope:** `paged-serve` (`pool.rs`, `process.rs`, `child.rs`, `frame.rs`, `faults.rs`,
  `events.rs`, `admin.rs`, `home.rs`; `server.rs`: line commands and `Stopper`); `paged-script`
  (`engines.rs`, `run_on_host_in`; `evaluate.rs`); `paged-host` (`App::run_script_in`, the
  operator's export profiles: `profiles::load_profiles`, `AppOptions.profiles`); `paged-cli`
  (`paged serve`'s `--instances`, `--isolation`, `--script-timeout`, `--port-per-instance`,
  `--admin-port`, `--home`; the hidden `paged internal-instance`, `instance.rs`). Phase 2A, server
  track, of [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md): generic first
  (§2), so `paged serve` has all of it, and InDesign Server's command line maps onto it
  ([ADR 1329](1329-indesign-servers-command-line-engines-and-uxp-map-onto-the-server.md)). Amends
  [ADR 1324](1324-one-http-server-protocols-are-services.md) §6.

## Context

ADR 1324's instances were threads behind one queue: a panic was caught and the host rebuilt, but a
crash (an abort, a stack overflow, an allocation that fails) ended the whole server, a script that
never returned held its instance for ever, and every call went to whichever instance was free, so a
session's documents could be on another instance than its next call. A production server needs what
InDesign Server's operators rely on: several instances, isolation, a restart after a crash, a time
limit per call, a way to look at the instances and restart one, logs per instance, and a folder of
the operator's (fonts, presets, startup scripts). PM-0022 puts all of that in the core, under
paged's names, for paged's own server as much as for the adapter.

## Decision

### 1. A call is bytes; a worker answers it

An instance owns a `Worker` (`fn call(&mut self, request: &[u8]) -> Vec<u8>`) that a factory builds
on the instance's thread or in its process, so it need not be `Send` (a document host is not). The
pool's calls are bytes in and bytes out (`Pool::call`, `call_on`, `call_sticky`), so a call can
cross into a child process and the caller cannot tell where it ran. The closure-based `Pool<H>` of
ADR 1324 §6 is gone: one mechanism, whichever the isolation. A service encodes its call (the SOAP
service: the `RunScript` parameters and the budget as JSON; `paged serve`: the call's JSON) and
decodes the answer.

### 2. Isolation: a supervised child process by default

`Isolation::Process(ChildCommand)` (the production default of `paged serve` and `paged ids serve`):
each instance is a child process its own supervisor thread starts, the running `paged` again
(`std::env::current_exe()`) with the hidden subcommand `paged internal-instance <kind> <settings as
JSON>`, which calls `paged_serve::serve_child` with the same worker factory a thread uses.

- **The channel.** The supervisor listens on a loopback port of its own for that one child and
  hands it the address and a random token in its environment (`PAGED_SERVE_CHILD`,
  `PAGED_SERVE_TOKEN`, with the pool, the index and the generation); the child connects and proves
  the token. Frames are a big-endian length, a kind and a payload (hello, ready, start failed,
  call, answer, panicked). Standard output is not the channel, so nothing a child prints corrupts a
  call; its standard output and error become `output` events of its instance's log.
- **Supervision.** The supervisor answers the call and starts a new child when the child ends
  during a call (`CallError::Crashed`, with the exit status: a signal, an abort, a stack overflow, an
  out-of-memory abort, an exit), when a call panics (the child answers `Panicked`, then exits:
  a half-changed host is not kept), and when a call has not answered by the deadline
  (`CallError::TimedOut`, the child killed). A first start fails at once (the operator sees it); a
  restart is tried five times with a growing pause before the instance stops; with no instance
  left, calls answer `Stopped`. Dropping the pool kills its children, and a child whose supervisor
  goes reads the end of its connection and exits.
- `Isolation::Thread(factory)`: instances are threads of the server, for development and tests. A
  panic is caught and the worker rebuilt, as before; a crash ends the server; a call past the
  deadline runs to its end (a thread cannot be stopped from outside), its overrun logged.

### 3. One dispatcher; sticky sessions; ports per instance

One dispatcher (a lock and a condition variable) feeds the instances: a call goes to any free
instance (`Affinity::Any`), to one instance (`Affinity::Instance(i)`), or to the instance a
`Sticky` binding holds. `Pool::stick` binds a session to the live instance with the fewest sessions
(then the fewest waiting calls); dropping the binding unbinds it. The queue is bounded as before: a
call beyond `queue` waiting calls (and the free instances) is `Busy` at once. A binding remembers
its instance's generation: when the instance has restarted since, the next call is not run and
answers `Restarted` once, and the session carries on with the fresh instance.

A server lays its instances out one of two ways: all behind one port (calls outside a session go to
the first free instance), or each on a port of its own (`--port-per-instance`: instance k listens
on port+k and serves only its calls, as N separate InDesign Servers would).

### 4. Time limits: the budget first, the supervisor second

`--script-timeout SECONDS` (none by default, as InDesign Server sets none) is enforced twice, in
order: inside the instance it is the script's wall-clock budget, ADR 1323's one mechanism, so a
script past it stops with its runtime's budget error and the instance keeps its state; the
supervisor's deadline is the limit and a grace (`kill_after`: two seconds and a tenth), so only a
call that does not stop (native code that never yields) costs its instance.

### 5. The admin endpoint

`Admin` is a service of `paged-serve` on a listener of its own: `GET /status` (what the server says
of itself, its start, the last activity, every pool's instances), `GET /instances` (each instance's
state, isolation, process id, generation and restarts, calls, panics, crashes, timeouts, sessions,
queue, last call), `POST /instances/<n>/restart` (a child is killed at once; a thread's worker is
rebuilt when its call ends), `GET /ping`, `POST /shutdown`. Beside HTTP, a listener may answer
**line commands** (`Routes::commands`): a connection whose first byte is a lower-case letter (no
HTTP method starts with one) sends a word and gets a line of text back, without a line end, and is
closed; the admin endpoint answers `ping` (the last activity, `YYYY-MM-DD HH:MM:SS`, UTC),
`status` (the status as JSON) and `kill` (stops the server, answering nothing). The sockets stay
`paged-serve`'s: the adapter maps InDesign Server's `-adminport` onto this listener. The endpoint
has no authentication, as InDesign Server's has none: it listens on the server's address (`--bind`,
loopback by default), and a deployment exposes it only where its clients are trusted.

### 6. Logs

Besides the request log (ADR 1324 §4), every instance event is one JSON line
(`{"event":"instance","at","pool","instance","what","generation","pid"?,"ms"?,"detail"?}`;
`what`: `started`, `start-failed`, `call`, `panicked`, `crashed`, `timed-out`, `restarted`,
`stopped`, `output`) written to standard error (where a first start and the calls are left to the
request log, and what a child printed reads as it was printed, prefixed with its instance) and to
one file per instance (`<pool>-<n>.log`) in a folder, the home's `logs/`; the request log goes to
`logs/requests.log` as well.

### 7. The configuration home

`Home` names one folder of the operator's, in paged's layout, made when missing: `startup/`
(scripts each instance runs when it starts, by file name), `fonts/` (font files every document opens
with: added to the instance's assets), `profiles/` (export profiles: `<name>.json`, paged's PDF
options, read by `paged_host::profiles::load_profiles` and resolved over paged's own; a file that
takes one of paged's names is refused), `logs/`. What a protocol does with `startup/` is the
protocol's: `paged ids serve` runs its scripts on each instance's host; `paged serve` keeps nothing
between calls, so it runs none and says so.

### 8. Persistent named engines

A script context can be kept alive on a document host by name (`paged_script::engines`: `Engines`
in the host's state, by kind and name). `paged_script::run_on_host_in(host, Some(name), …)` runs a
`paged.*` script in the host's engine of that name: the bridge and the object model are installed
once, the budget's limits are applied to each run, and what the engine's runs leave in their
globals stays. `App::run_script_in` reaches it. An engine lives as long as its host: on a server,
as long as its instance (a restart drops them). A context whose run a budget stopped is mid-script
and is never kept: the next run of that name starts fresh. An adapter keeps its own engines in the
same registry under a kind of its own (ADR 1329: `#targetengine`).

### 9. Faults for the tests

`paged_serve::faults`: with `PAGED_SERVE_FAULTS=1` in the server's environment, a call whose
request holds `paged-fault:<panic|abort|overflow|exit|hang>` fails that way in the instance before
its worker sees it. Nothing sets the variable but the tests: a crash a real script provokes is a bug
to be fixed, so the tests of isolation cannot rely on one.

## Evidence

- `crates/paged-serve`: unit tests of the dispatcher on threads (state shared, a panic rebuilds,
  a full queue is busy at once, a failing factory stops the start, two sessions on two instances,
  a restart told to the session once), the frames, the faults' marker, the events and their file,
  the home, the time stamp; `tests/instances.rs`, with the test binary as its own child process:
  a panic, an abort, a stack overflow and an exit each restart the child and the next call runs on
  a fresh one (the generation, the counters, the events); a call past the deadline kills its child;
  sessions on two child instances stay apart; a child that cannot start fails the start; the admin
  endpoint over HTTP and the line commands (status, `ping`, a restart of one instance, `kill`).
  `tests/server.rs` carries over unchanged but for the pool its slow service waits on.
- `crates/paged-script/tests/it/engines.rs`: a named engine keeps its globals and `paged.*`, no
  engine and another name do not; a script error keeps the engine; a budget stop drops it.
- `crates/paged-host/src/profiles.rs`: an operator's profile resolves over the paged profile it
  names and under what a call gives; paged's own names are refused.
- `crates/paged-cli/tests/it/isolation.rs`, through the `paged` binary: `paged serve` with child
  instances answers 500 for an injected panic, abort and stack overflow and 200 for the next call;
  a script past `--script-timeout` stops on its budget; a hang is killed (504) and the next call
  runs. The `paged ids serve` half is ADR 1329's. `engine_serve.rs` and the `serve` goldens pass
  with process isolation, the default.

## Consequences

- `paged serve` runs its instances as child processes by default; `--isolation thread` keeps the
  earlier threads. Its contract of ADR 1324 §7 is unchanged but for two additions: an instance that
  crashed is answered 500 like a panic, and a call past `--script-timeout` 504. `--workers` is now
  `--instances` (the old spelling an alias); the greeting names the address bound (so `--port 0`
  says which port).
- `paged internal-instance` is hidden: `cli.json` and the generated reference leave hidden commands
  out, and the CLI ↔ script parity table never sees it.
- A child costs a process start per instance and per restart, and a call's bytes cross a loopback
  connection twice; a document call is far longer than either.
- Startup scripts, sessions bound to instances, the error list and the admin endpoint's line
  commands are reached through InDesign Server's flags by ADR 1329.

## Amendment 1 (2026-12-08): a crash is told from a time-out by what became of the child

**The defect.** §2's supervisor classified a call by what it read first: a frame, the end of the
connection (a crash), or the deadline (a time-out, the child killed). A crash the deadline beat to
the supervisor was answered as a time-out: `paged serve` answered 504 ("the server's time limit")
for a call that crashed its instance, and the SOAP service a time-limit fault. On Linux a signal
that dumps core (an abort, a stack overflow, which aborts) holds the dying process, its exit status
unset and its descriptors (the connection) open, until its core is written. With the core piped to
a crash collector, as on the CI runners (`core_pattern` `|/usr/lib/systemd/systemd-coredump …`,
`ulimit -c unlimited`), that took 0.15 s for a small process on an idle runner, 0.44 s for one of
200 MB and up to 0.84 s with six at once, and more than the deadline under a full test run: the
`paged serve` isolation test answered 504 for its injected abort, the whole test taking 3.39 s of
which the abort call alone took the 3.1 s deadline (`kill_after` of one second). macOS hands an
ending process to its crash reporter before it ends, which can hold it too.

**The decision.** When the deadline passes with no frame, the supervisor asks, in this order
(`process::past_deadline`):

1. A frame, or the end of the connection, that came meanwhile counts as come in time: the answer,
   a panic, a crash.
2. A child that has ended (its exit status, without waiting) ended on its own: a crash, with that
   status.
3. A child dying of a signal it took is a crash. On Linux `/proc/<pid>/status` says
   `CoreDumping: 1` while its core is written; such a child is waited for (up to five seconds, as
   one whose connection ended), not killed, so the operator's core is whole.
4. Only a child still running is killed, and the call is a time-out only when the kill is what
   ended it: a status other than `SIGKILL` is a crash that ended on its own before the kill took.
   macOS discards a signal to a process that is already ending, so the status there is the crash's
   own; Linux lets a `SIGKILL` cut a core dump short and reports `SIGKILL` (observed on the
   runners), which is why step 3 looks first. Where a kill cannot be told from an exit (Windows)
   it counts as the kill.

A child that takes its signal after the supervisor looked was running at the deadline, and its call
is a time-out: the line is where the supervisor looks. Death is still told by the end of the
connection: a process's descriptors close as it ends, before its parent can reap it, so the exit
status never comes sooner, and a kernel that holds a dying process holds both, which step 3 covers.
`CallError::Crashed` now also names a child that was ending at the deadline, and
`CallError::TimedOut` only one still running.

A start had the same fault the other way round: the supervisor looked at its listener's queue, then
at the child's exit, so a child that connected, sent why it could not start and ended between the
two looks was reported as "ended before it connected", its reason lost. The exit is now looked at
first (`process::accept_child`): a child that had ended with nothing queued never connected, and a
queued connection is always read.

**Evidence.** `crates/paged-serve/src/process.rs`'s unit tests script the order of events (a
scripted child answers each question, and records which were asked): a child still running is
killed, a time-out; one that ended before the deadline with its connection open, one writing its
core, and one that ended on its own before the kill took are crashes, the core writer waited for
and not killed; a frame or the end of the connection at the deadline counts as come in time; the
`CoreDumping` line is read; a starting child whose connection is queued while its exit is looked at
is heard. With real processes, their connection held open: children that
exited, or took a signal, before the deadline are crashes with their own status, and one still
running is killed, a time-out; on Linux a process dumping core through a pipe is seen dying while
it does. Measured once on a CI runner, a pool of child instances with a 30 ms deadline: the code
before answered six injected aborts and stack overflows `TimedOut` at 30 ms, six of six; with this
amendment it answered them `Crashed` (`signal: 6 (SIGABRT) (core dumped)`) once their cores were
written, at 137 to 359 ms, six of six. `crates/paged-cli/tests/it/isolation.rs` keeps its
`paged serve` test as it was; its `paged ids serve` test now also holds that a crash's fault does
not read as a time-out (both are 500 there, which hid the misclassification).

## Amendment 2 (2026-12-25): the queue is bounded in bytes, a call can be withdrawn, scratch goes

- **Bytes.** `PoolConfig::queue_bytes` (1 GiB; `paged serve --queue-bytes`) bounds the calls that wait
  as `queue` bounds their number; a call that would have to wait past it is `Busy`. A call an idle
  instance takes at once is not counted.
- **Withdrawn calls.** `Pool::call_unless` takes a flag its caller sets to take the call back: the
  dispatcher does not start a call whose flag is set. Without it, a job cancelled between naming its
  instance and queueing its call restarted the instance and then ran on it.
- **Scratch folders.** A `paged serve` child that is killed in a call cannot remove the call's scratch
  folder. The folders are named by the server's random tag and the instance, so the instance's next
  call removes what its predecessor left (not its start: a warm spare starts while the instance still
  works), and the server's end removes the rest.
