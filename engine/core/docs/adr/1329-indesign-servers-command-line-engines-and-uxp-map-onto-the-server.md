# ADR 1329 — InDesign Server's command line, persistent engines and UXP scripts map onto paged's server

- **Status:** Accepted 2026-12-06.
- **Scope:** `paged-compat-ids-soap` (`flags.rs`: the whole table; `worker.rs`; `service.rs`:
  sessions bound to an instance, the faults of a failed call; `start`), `paged-compat-ids-dom`
  (`engine.rs`: `#targetengine`; `server.rs`: the server settings and the error list; `uxp/`:
  `require("uxp").script.args`), `paged-cli` (`ids.rs`: the instances, the home, the startup
  scripts), `docs/automation/ids-flags.md`. Phase 2A, adapter half, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md); the generic half is
  [ADR 1328](1328-instances-run-in-supervised-processes.md). Amends
  [ADR 1325](1325-indesign-servers-soap-interface-is-a-service.md) §§1, 5 and 8.

## Context

ADR 1325 read three of InDesign Server's flags and refused the rest; one instance served every
call; `#targetengine` named `$.engineName` only (ADR 1326); UXP scripts had `require("indesign")`
and `setResult` but not their arguments. PM-0022 §2 asks the adapter to map InDesign Server's
command line, its session and engine behaviour and its UXP entry points onto what ADR 1328 built,
and nothing else.

## Decision

### 1. The flag table

`flags::FLAGS` is the table: every flag `paged ids serve` reads, its value, where it is known from
(`documented`, `forum`, `unconfirmed`, `paged`) and what paged does with it (`acts`, `notice`,
`refused`). `docs/automation/ids-flags.md` writes the same table down with what each flag maps onto;
`tests/flags_doc.rs` reads that page, holds every row to the code (name, value, source, effect, in
order) and parses each flag as the page says. InDesign Server's flags match in any case; paged's own
are double-dash. An unknown flag, a missing value and a refused flag are usage errors (exit 2).

| Known from | Flags |
|---|---|
| documented: the usage line public posts quote from the CS3 Server guide | `-port`, `-configuration`, `-console`, `-[no]errorlist`, `-[no]previews`, `-iorfile`, `-pluginpath`, `-LogToApplicationEventLog`, `-timeout`, `-sleep`, `-vcusersfile`, `-help`; `-noconsole` is ours |
| documented: the release notes | `-noblockss` |
| forum posts | `-adminport`, `-heartbeatUpdateInterval`, `-host` |
| unconfirmed (the owner checks them against the Installation Guide) | `-maxerrors`, `-onstartup`, `-noblockdialogs` |
| paged's | `--bind`, `--instances`, `--port-per-instance`, `--isolation`, `--script-timeout`, `--queue`, `--home`, `--configurations` |

Per flag, with the reason:

- **Acted on:** `-port` (the SOAP port; with `--port-per-instance` the first of N), `-configuration
  NAME` (the home `<configurations>/NAME`), `-[no]console` (scripts' output echoed),
  `-[no]errorlist` and `-maxerrors` (the error list, §4), `-nopreviews` (what paged does anyway),
  `-adminport` (ADR 1328's admin endpoint: `ping` and `kill` are the line commands the forum posts
  describe), `-host` (the host name the admin endpoint reports; the address bound stays `--bind`'s),
  `-onstartup PATH` (run at each instance's start after the home's scripts).
- **Refused:** `-iorfile`: CORBA is not served (PM-0022 §5), and a deployment that passes it has a
  client that reads the IOR file and could not connect; starting would only hide that.
- **Accepted with a notice:** `-pluginpath` (InDesign plug-ins are not loaded; refusing would stop
  servers whose scripts never touch a plug-in, and a script that does fails on the plug-in's
  objects, counted), `-previews` (no previews are written), `-LogToApplicationEventLog` (the
  structured logs are written instead), `-timeout` and `-sleep` (their meaning is not documented
  publicly, so paged does not guess; paged's limit is `--script-timeout`), `-vcusersfile`
  (Version Cue), `-heartbeatUpdateInterval` (`ping` answers the last activity exactly),
  `-noblockdialogs` (no dialogs), `-noblockss` (`BeginSession` never waits in paged).

### 2. Instances and sessions

`paged ids serve` runs `--instances N` instances (default 1, as InDesign Server runs one) in child
processes (`--isolation process`, the default), behind one port or one port each. A session is bound
to its connection (ADR 1325 §5) and now also to an instance (`Pool::stick`): its calls, and every
call on its connection while it is open, run there. A failed call answers a `SOAP-ENV:Server` fault
that says what happened and that the instance was restarted and its documents closed (a panic, a
crash with its exit status, a call past the time limit); a session whose instance restarted between
two of its calls is told once with such a fault and carries on. InDesign Server's own behaviour on a
crash (the connection dropped) is not copied: a fault says more.

InDesign Server's release notes say its `BeginSession` waits while no worker thread is free
(`-noblockss`, the `ServerSetting` members `nonBlockingSessionSupport` and `sessionSupportMaxWait`).
paged's sessions do not hold their instance against other calls (ADR 1325 §5), so `BeginSession`
never waits; whether InDesign Server's sessions are exclusive waits for a running server.

### 3. Time limits

No limit by default, as InDesign Server sets none (the work budget of ADR 1319 still holds every
run). `--script-timeout SECONDS` sets the run's wall-clock budget (`RunBudget.wall_clock_ms`; a
script past it ends in the adapter's `overTime`, answered with the generic error's number) and the
supervisor's deadline (ADR 1328 §4).

### 4. The server settings and the error list

The worker keeps the server's settings on the instance's host (`server::ServerSettings`, as
InDesign Server's `ServerSetting` names them: `port`, `adminPort`, `configuration`, `hostName`,
`useConsole`, `useErrorList`, `maximumErrors`, `imagePreview`). With `-errorlist`, every error a
script ends in is kept in the instance's `server::ErrorList` (`ErrorListError`'s members: the
number, a level, the message, the time), the oldest dropped past `-maxerrors` (default 100, our
choice). The object model's `app.serverSettings` and `app.errorListErrors` read them once the
mapping binds those members (ADR 1327's slice or a later one); the state is there for
them. A refused request (a language paged does not run) never ran and is not listed.

### 5. The configuration home

`--home DIR`, or `-configuration NAME` in `--configurations DIR` (default `$PAGED_CONFIGURATIONS`,
else `~/.paged/configurations`), is the instance's home (ADR 1328 §7): `fonts/` joins every
document's assets, `profiles/` paged's export profiles, `logs/` the logs, and each instance runs
`startup/`'s `.jsx`, `.js` and `.idjs` files at its start, by name, then `-onstartup`'s, on its own
host (as script text: an `#include` resolves in the sandbox). A startup script that fails is logged
and the instance starts. The layout is paged's; InDesign Server's own configuration folders are not
read.

### 6. `#targetengine`: persistent engines

A script whose `#targetengine` names an engine other than `main` runs in the host's persistent
engine of that name (`paged_script::engines`, kind `ids`; `engine.rs`): its context, installed
once, and the ExtendScript state beside it (the evaluated units, so an error in a function an
earlier run defined maps to that run's file and line; `$`'s kept members; the object registry) are
kept from run to run on the instance. `main`, and no directive, run anew each time. A budget stop
drops the engine. This is documented (the JavaScript Tools Guide names `#targetengine`; InDesign's
scripting documentation and many public posts describe `main` as reset after each script and named
engines as living as long as the application), and recorded with InDesign desktop for `$.engineName`
(ADR 1326); InDesign Server itself is not yet observed. A startup script that defines functions in
`#targetengine "session"` serves the calls that name it, the usual use on a server.

### 7. UXP selection and entry points

A UXP script is chosen by `scriptLanguage` (`uxpscript`) or a `scriptFile`'s `.idjs` extension
(ADR 1325 §6); `paged ids run` chooses by extension too. The layer is `paged-compat-ids-dom/src/uxp/`:
`require("indesign")` answers the same object model the ExtendScript globals are (no second model:
a preference a UXP script sets is the one ExtendScript reads), and `require("uxp").script` gives
`args`, the arguments as `name=value` strings in the order sent (Adobe's UXP documentation), and
`setResult(v)`, the value `RunScript` answers. Every other module is refused (`unsupported`); the
full `require` surface is Phase 4.

## Evidence

- `crates/paged-compat-ids-soap`: `flags.rs` unit tests (every flag read, usage errors, the home);
  `tests/flags_doc.rs` (the page and the table agree; each documented flag parses as documented,
  in another case); `tests/soap.rs` (two sessions on two instances stay apart, a session ends with
  its connection; `--port-per-instance`; a script past `--script-timeout` stops on its budget and
  the instance carries on; no wall clock by default; the error list held to `-maxerrors`; the admin
  port answers `ping` and `/instances`; startup scripts prepare a persistent engine and a failing
  one does not stop the start).
- `crates/paged-compat-ids-dom/tests/engines.rs`: a named engine keeps its globals, `main` and no
  directive do not, another name is another engine; an error in a kept function names its run's
  file and line; a budget stop drops the engine; a UXP script reaches the same model, its `args`
  and `setResult`.
- `crates/paged-cli/tests/it/isolation.rs`, through the `paged` binary: `paged ids serve` with a
  child instance answers a fault for an injected panic, abort and stack overflow and the next call
  runs on a fresh instance (what the last one held is gone); a hang past `--script-timeout` is
  killed and the next call runs; two sessions on two child instances stay apart; `-adminport`
  reports both processes, answers `ping`, and `kill` stops the server.

## Consequences

- ADR 1325's table of what awaits a real InDesign Server gains rows: `-timeout` and `-sleep`'s
  meaning, the unconfirmed flags, the error list's levels and default length, the time stamp's zone,
  whether sessions are exclusive, and a crash answered as a fault.
- `paged ids serve`'s greeting is unchanged; the lines after it name the instances, the admin
  endpoint, the home and the notices.
