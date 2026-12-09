# InDesign Server's command line in paged

`paged ids serve` takes InDesign Server's command-line flags and maps each onto paged's server
(`paged-serve`: instances, isolation, sessions, timeouts, the admin endpoint, logs, the
configuration home; [ADR 1328](../adr/1328-instances-run-in-supervised-processes.md)), as
[ADR 1329](../adr/1329-indesign-servers-command-line-engines-and-uxp-map-onto-the-server.md) decides.
This page is the table; `paged-compat-ids-soap`'s `flags::FLAGS` is the same table in code, and the
test `the_documented_flags_are_the_parsed_ones` (`crates/paged-compat-ids-soap/tests/flags_doc.rs`)
reads this page, holds every row to the code, and parses each flag.

Single-dash flags are InDesign Server's and match in any case (`-Port`, `-PORT`); double-dash flags
are paged's own. An unknown flag, a missing value and a refused flag print the usage and exit 2.

**Source** says where a flag is known from:

- `documented`: InDesign Server's usage line as public posts quote it from the CS3 Server guide
  (`-port -configuration -iorfile -pluginpath -[no]errorlist -LogToApplicationEventLog -[no]previews
-timeout -sleep -vcusersfile -console -help`), its scripting reference (the `ServerSetting` members
  `useErrorList`, `maximumErrors`, `imagePreview`, `adminPort`, `heartbeatUpdateInterval`,
  `hostName`, `useConsole`, `useEventLog`, `pluginPaths`, `iorFile`), and the release notes
  (`-noblockss`);
- `forum`: public forum posts only (`-adminport`, `-heartbeatUpdateInterval`, `-host`);
- `unconfirmed`: named in the programme's notes, not found in public material: the owner checks
  them against the Installation Guide (`-maxerrors`, `-onstartup`, `-noblockdialogs`);
- `paged`: paged's own.

**paged** says what paged does: `acts` (it sets something of the server), `notice` (accepted, and
said on standard error at the start: nothing in paged does what it asks, or what it asks is not
documented), `refused` (a usage error that says why).

| Flag                               | Source      | paged   | Maps onto                                                                                                                                                                                                                                                                  |
| ---------------------------------- | ----------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-port N`                          | documented  | acts    | The SOAP listener's port (required); 0 takes a free one. With `--port-per-instance`, instance k listens on N+k.                                                                                                                                                            |
| `-configuration NAME`              | documented  | acts    | The configuration home `<configurations>/NAME` (below).                                                                                                                                                                                                                    |
| `-console`                         | documented  | acts    | What scripts print is echoed on standard error (`ConsoleSink::Stderr`).                                                                                                                                                                                                    |
| `-noconsole`                       | documented  | acts    | Not echoed; the default.                                                                                                                                                                                                                                                   |
| `-errorlist`                       | documented  | acts    | The instance keeps an error list: every error a script ends in (number, level 1, message, time), held to `-maxerrors`, in the host's state where the object model's `app.errorListErrors` will read it (the member binds with the object-model mapping).                   |
| `-noerrorlist`                     | documented  | acts    | No error list; the default (InDesign Server's default is not documented publicly).                                                                                                                                                                                         |
| `-previews`                        | documented  | notice  | paged writes no previews into the documents it saves.                                                                                                                                                                                                                      |
| `-nopreviews`                      | documented  | acts    | No previews: what paged does anyway.                                                                                                                                                                                                                                       |
| `-iorfile PATH`                    | documented  | refused | CORBA is not served (PM-0022 §5): a client that reads the IOR file could not connect, so starting would only hide the failure.                                                                                                                                             |
| `-pluginpath PATH`                 | documented  | notice  | InDesign plug-ins are not loaded (a PM-0022 non-goal). Refusing would stop servers whose scripts never touch a plug-in; a script that uses a plug-in's objects fails on them, and the census counts it.                                                                    |
| `-LogToApplicationEventLog`        | documented  | notice  | The system event log is not written; the structured logs are (standard error, the home's `logs/`).                                                                                                                                                                         |
| `-timeout VALUE`                   | documented  | notice  | Its meaning is not documented publicly, so paged does not guess: not acted on. paged's per-call limit is `--script-timeout`.                                                                                                                                               |
| `-sleep VALUE`                     | documented  | notice  | Its meaning is not documented publicly: not acted on.                                                                                                                                                                                                                      |
| `-vcusersfile PATH`                | documented  | notice  | Version Cue (discontinued) is not served.                                                                                                                                                                                                                                  |
| `-help`                            | documented  | acts    | Prints the usage (also `-h`, `--help`).                                                                                                                                                                                                                                    |
| `-adminport N`                     | forum       | acts    | The admin endpoint's port, on loopback unless `--admin-bind` says otherwise: paged's HTTP status, instances and restart, and the line commands InDesign Server's posts describe: `ping` answers the last activity as `YYYY-MM-DD HH:MM:SS` (UTC), `kill` stops the server. |
| `-heartbeatUpdateInterval SECONDS` | forum       | notice  | `ping` answers the last activity exactly, so no interval applies.                                                                                                                                                                                                          |
| `-host NAME`                       | forum       | acts    | The host name the admin endpoint reports. The address bound stays `--bind`'s.                                                                                                                                                                                              |
| `-maxerrors N`                     | unconfirmed | acts    | The error list's length (`ServerSetting.maximumErrors` is documented; the flag is not). Default 100 (our choice).                                                                                                                                                          |
| `-onstartup PATH`                  | unconfirmed | acts    | A script each instance runs when it starts, after the home's startup scripts.                                                                                                                                                                                              |
| `-noblockdialogs`                  | unconfirmed | notice  | paged shows no dialogs, so none can block.                                                                                                                                                                                                                                 |
| `-noblockss`                       | documented  | notice  | `BeginSession` never waits in paged (InDesign Server's blocks while no worker is free unless this is given).                                                                                                                                                               |
| `--bind ADDR`                      | paged       | acts    | The address to listen on (default `127.0.0.1`; `0.0.0.0` in a container).                                                                                                                                                                                                  |
| `--admin-bind ADDR`                | paged       | acts    | The admin endpoint's address (default `127.0.0.1`, whatever `--bind` says). Any other address needs a key, or the server does not start (engine ADR 1366).                                                                                                                 |
| `--admin-key-file PATH`            | paged       | acts    | The admin endpoint's keys, one a line (else `$PAGED_ADMIN_KEY`): every request then sends one as `Authorization: Bearer <key>`, and the line commands are refused.                                                                                                         |
| `--instances N`                    | paged       | acts    | How many instances (default 1, as InDesign Server runs one).                                                                                                                                                                                                               |
| `--port-per-instance`              | paged       | acts    | Instance k listens alone on port+k, as N InDesign Servers would. Without it the instances share the one port: a call outside a session goes to the first free instance, and a session stays on the instance it began on.                                                   |
| `--isolation MODE`                 | paged       | acts    | `process` (the default): each instance is a child process its supervisor restarts after a crash, a stack overflow, an out-of-memory abort or a call past the limit. `thread`: instances are threads of the server (development and tests; a crash ends the server).        |
| `--spares N`                       | paged       | acts    | Warm spares per instance (default 1; process isolation, engine ADR 1365): children started ahead and ready, so a restart costs the next call no start-up.                                                                                                                  |
| `--script-timeout SECONDS`         | paged       | acts    | A call's time limit (default none, as InDesign Server sets none): the script's wall-clock budget (engine ADR 1323's one mechanism) stops it with an error; the supervisor kills an instance that has not answered a grace later (2 s and a tenth of the limit).            |
| `--queue N`                        | paged       | acts    | Calls that wait for an instance; one more is answered busy (503) at once (default 64).                                                                                                                                                                                     |
| `--home DIR`                       | paged       | acts    | The configuration home, in paged's layout (below).                                                                                                                                                                                                                         |
| `--configurations DIR`             | paged       | acts    | Where `-configuration NAME`'s homes are: default `$PAGED_CONFIGURATIONS`, else `~/.paged/configurations`.                                                                                                                                                                  |

## The configuration home

InDesign Server keeps a configuration per `-configuration` name (its own fonts, presets, startup
scripts and logs). paged's home has its own layout and names, made when missing:

```text
<home>/
  startup/    scripts each instance runs when it starts, by file name (.jsx, .js, .idjs)
  fonts/      font files every document opens with
  profiles/   paged's PDF export profiles: <name>.json, paged's PDF options (a script's option object)
  logs/       requests.log (one JSON line per request) and ids-instance-<n>.log (one per instance)
```

Without `--home` and `-configuration` there is no home: nothing is read or written outside the
working directory, and the logs go to standard error only. Startup scripts run on the instance's own
host, so what they leave (open documents, persistent engines, the application's preferences) is
there for the calls; one that fails is logged and the instance starts. A startup script runs as
script text, so its `#include` paths resolve in the sandbox (the working directory), not beside the
file.

## Sessions and instances

- A session (`BeginSession`) is bound to its connection (ADR 1325) and to an instance: the instance
  with the fewest sessions when it began. Every call of the session, and every call on its
  connection while it is open, runs there.
- When the instance restarts (a crash, a call past the limit, an administrator's restart), the call
  that failed is answered with a `SOAP-ENV:Server` fault that says so; a session whose instance
  restarted between two of its calls is told once with the same kind of fault, and then carries on
  on the fresh instance, whose documents are gone.
- InDesign Server's release notes say its `BeginSession` waits while no worker thread is free
  (`-noblockss`, `nonBlockingSessionSupport`, `sessionSupportMaxWait`). paged's sessions do not hold
  an instance against other calls, so `BeginSession` never waits; whether InDesign Server's
  sessions are exclusive is to be confirmed against a running server.

## Persistent engines

`#targetengine "name"` runs the script in the instance's persistent engine of that name: its
globals, functions and the ExtendScript state (`$`, open files) are kept from one call to the next
on that instance. `main` (and no directive) runs in a fresh engine for each call. Documented: the
JavaScript Tools Guide names `#targetengine`, and InDesign's scripting documentation and many public
posts describe `main` as reset after every script and named engines as living as long as the
application; recorded with InDesign desktop: `$.engineName` (ADR 1326). Not yet observed against
InDesign Server itself. An engine whose run was stopped by its budget is dropped (its next run starts
fresh), since a run stopped mid-script leaves its context half-done.
