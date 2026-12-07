# ADR 1325 — InDesign Server's SOAP interface is a service of the one server

- **Status:** Accepted 2026-12-06.
- **Scope:** the new adapter crate `crates/paged-compat-ids-soap` (`codec`, `wsdl`, `script`,
  `flags`, the service and `start`); `paged-cli` (`ids.rs`; `paged ids serve`, `paged ids wsdl`,
  `paged ids run`); the fuzz target `ids_soap`; the adapter layer's dependency guard
  (`tooling/ci/adapter-layer.mjs`, core-ci). Phase 1, server track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md). Builds on
  [ADR 1324](1324-one-http-server-protocols-are-services.md) (the server),
  [ADR 1319](1319-scripts-share-one-sandbox-and-reach-documents-through-a-generic-host.md) (the
  document host) and [ADR 1320](1320-the-indesign-object-model-is-described-generated-and-measured.md)
  (the scripting adapter's `run`).

## Context

InDesign Server's clients send a script over SOAP 1.1 (`RunScript`), read back a typed result or an
error, and may hold a session on their connection (`BeginSession`, `EndSession`). PM-0022 §1 asks
that they work against paged unchanged. The protocol is InDesign Server's alone, so it is an
adapter (§2): it maps the protocol onto `paged-serve`'s service interface and onto the scripting
adapter's `run`, and the core knows nothing of it. The repository holds no Adobe file (§5): the
description of the service is written here.

## Decision

### 1. The crate

`paged-compat-ids-soap` is a service of `paged-serve` and has no HTTP code of its own. `start(flags,
factory, log)` builds the server InDesign Server's command line asks for: one instance (`Pool` of
one, a queue of 64) whose document host the factory builds, the service as the fallback of the one
listener (every path answers SOAP; the WSDL is at `GET …?wsdl`).

### 2. The codec

SOAP 1.1, document/literal, on `quick-xml`'s namespace-resolving reader into a small tree:

- The envelope must be SOAP 1.1's (`http://schemas.xmlsoap.org/soap/envelope/`); SOAP 1.2's or
  any other answers `SOAP-ENV:VersionMismatch`.
- The `Header` may carry `sessionID` (any prefix). The `Body` holds one operation, in the
  service's namespace `http://ns.adobe.com/InDesign/soap/` (clients bind it to `IDSP`) or
  unqualified: `RunScript`, `BeginSession`, `EndSession`; anything else is `SOAP-ENV:Client`.
- `RunScript` reads `runScriptParameters` (or, from a client that leaves the wrapper out, the
  operation's own children): `scriptText`, `scriptLanguage`, `scriptFile` and every `scriptArgs`
  with its `name` and `value`. Children are matched by local name, qualified or not; `xsi:nil`
  is absent.
- Text: the five predefined entities, character references and CDATA. A document type declaration
  is refused (SOAP forbids one; no entity is ever expanded). Depth is bounded at 64, the element
  count at 100 000, the body by the service (64 MiB).
- Malformed XML, a missing `Body`, an unknown operation or a session ID that is not a number answer
  a `SOAP-ENV:Client` fault, with HTTP status 500 (SOAP 1.1 §6.2).
- Responses, faults and the WSDL escape their text and attributes through the engine's one XML
  escaping (`paged_fmt::xml`, held to by the single-owner ratchet).

A `RunScript` exchange (the test `one_plus_one_is_a_long`; whitespace added):

```xml
<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"
                   xmlns:IDSP="http://ns.adobe.com/InDesign/soap/">
  <SOAP-ENV:Body>
    <IDSP:RunScript>
      <runScriptParameters>
        <scriptText>1+1</scriptText>
        <scriptLanguage>javascript</scriptLanguage>
      </runScriptParameters>
    </IDSP:RunScript>
  </SOAP-ENV:Body>
</SOAP-ENV:Envelope>
```

```xml
<?xml version="1.0" encoding="UTF-8"?>
<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"
    xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:xsd="http://www.w3.org/2001/XMLSchema"
    xmlns:IDSP="http://ns.adobe.com/InDesign/soap/">
  <SOAP-ENV:Body>
    <IDSP:RunScriptResponse>
      <errorNumber>0</errorNumber>
      <scriptResult><data xsi:type="xsd:long">2</data></scriptResult>
    </IDSP:RunScriptResponse>
  </SOAP-ENV:Body>
</SOAP-ENV:Envelope>
```

`BeginSession` (`<IDSP:BeginSession/>` in the body) answers
`<IDSP:BeginSessionResponse><sessionID>1</sessionID></IDSP:BeginSessionResponse>`; `EndSession`
answers `<IDSP:EndSessionResponse><errorCode>0</errorCode></IDSP:EndSessionResponse>`.

### 3. Result typing

From `paged_compat_ids_dom::IdsValue`, the value of `scriptResult`'s `data` element:

| Value | Written |
|---|---|
| `undefined`, `null` | `scriptResult` left out (inside a list: an empty `item`) |
| string | `xsd:string` |
| boolean | `xsd:boolean` |
| whole number (within ±2^53) | `xsd:long` |
| other number | `xsd:double` (`INF`, `-INF`, `NaN` as XML Schema spells them) |
| list | `IDSP:List`: an `item` per element, each a `Data` |
| object of the object model | `IDSP:Object`: `specifierData` (the specifier), `objectType` (the class name), `specifierForm` (`path`) |
| enumeration value | `xsd:long`, its number |

### 4. Our WSDL

The service description is written for paged (`wsdl.rs`): the types `ScriptArg`,
`RunScriptParameters`, `Data`, `List`, `Object` and `Result`, the elements of the three operations
and of the `sessionID` header, document/literal binding, `soapAction=""`. A running server serves
it at `GET /service?wsdl` (any path with `?wsdl`), its `soap:address` the `Host` the client used
(`http://<host>/service`); `paged ids wsdl [--location URL]` prints it.

### 5. Sessions belong to their connection

`BeginSession` takes the next ID of a server-wide counter (from 1) and keeps it in the connection's
slot (ADR 1324 §3); a connection that begins again gets a new ID in place of the old one. A
`sessionID` header must name the connection's session:

- another session: `SOAP-ENV:Client`, `Client opened session with ID 1 but the SOAP header targets
  session with ID 2!` with the real numbers (InDesign Server's documented text);
- a connection with no session: `Client opened no session but the SOAP header targets session with
  ID 2!` (our wording).

`EndSession` ends the session its body (or header) names, which must be the connection's, and
answers `errorCode` 0; a connection with none is a fault. A session also ends with its connection.
A call without the header runs whether or not a session is open. Sessions do not lock the instance
against other connections' calls.

### 6. Scripts

`script::plan` decides, without reading anything, what a `RunScript` runs: `scriptText` when it is
not empty, else `scriptFile`; the language from `scriptLanguage` (case, spaces, `_` and `-`
ignored: `javascript` is ExtendScript and the default, `uxpscript` is UXP), a file's extension
deciding where it is telling (`.idjs` UXP). Refused, with errorNumber 1 (the generic error of the
adapter's error table) and an errorString that says why: AppleScript (`applescript`,
`applescript_language`, `.scpt`, `.applescript`), Visual Basic (`visual basic`, `vbscript`, `.vbs`),
compiled ExtendScript (`.jsxbin`, or a source that starts `@JSXBIN@`), any other language, no
script at all (PM-0022 §5).

`script::run` runs the plan on the instance's host: a `scriptFile` is a path of the host's sandbox
(`VPath`, `..` above the root refused) read through `DocumentHost::fs`, the script runs through
`paged_compat_ids_dom::run` with the server budget (`RunBudget::default`: a hundred million loop
iterations, one minute). A script error answers its number and message (`errorNumber`,
`errorString`, no `scriptResult`); paged's own conditions numbered 0 (the budgets) answer the
generic error's number, since a client reads 0 as success. `paged ids run` runs scripts through the
same function, without HTTP.

### 7. The instance's host

The factory of `paged ids serve` builds the instance's `DocumentHost` over the working directory
(the scripts' file system): paged-host's application host `App` (engine ADR 1323), its sandbox the
working directory mounted read-write at `/`, so an instance opens, saves, exports and closes
documents through the functions the command line's commands use. What scripts print through the
host is echoed to standard error with `-console` and kept nowhere else (`ConsoleSink`); `paged ids
run` builds the same host and drops it. (This decision landed first with `paged-host-api`'s
`TestHost` behind a wrapper in `paged-cli/src/ids.rs`, until `App` reached main.) A call that
panics answers a `SOAP-ENV:Server` fault and the instance's host is rebuilt (its open documents
are closed); a full queue answers a `SOAP-ENV:Server` fault with status 503.

### 8. The command line

- `paged ids serve` takes InDesign Server's single-dash flags, case-insensitive: `-port N`
  (required; 0 takes a free port), `-configuration NAME` (accepted), `-console`, `-noconsole`,
  `-help` (also `-h`, `--help`); `--bind ADDR` is paged's own (default 127.0.0.1). An unknown flag
  or a missing `-port` prints the usage and exits 2. The full flag table is Phase 2A.
- `paged ids wsdl [--location URL]`.
- `paged ids run <script> [--arg name=value]… [--lang L] [--json]`: a script inside the working
  directory is read through the sandbox as `scriptFile`; elsewhere its text is sent as
  `scriptText`. It prints what the script wrote and its result; a failed script exits 1.

### 9. The adapter layer's guard

`tooling/ci/adapter-layer.mjs` (core-ci) reads every engine workspace member's declared
dependencies (`cargo metadata --no-deps`; normal, build and dev) and fails when a crate outside
`paged-compat-*` names one inside it. Its one exception is the composition root, `paged-cli`, the
`paged` binary that assembles the adapter's commands (PM-0022 §4); an exception that names no
crate, or a workspace without an adapter crate, fails the check. The fuzz crate (`engine/core/fuzz`)
is a workspace of its own and outside the check.

### What is taken from public documentation, and what awaits a real InDesign Server

Nothing here has been compared with a running InDesign Server yet; the desktop oracle of PM-0022 §7
and a server, when one is available, confirm it.

| Taken from public documentation | Our choice where it is silent, awaiting confirmation |
|---|---|
| The operations `RunScript`, `BeginSession`, `EndSession`; the namespace `http://ns.adobe.com/InDesign/soap/` with the prefix `IDSP` | The WSDL's type, message, port type and binding names; `soapAction=""`; the endpoint path `/service` |
| `runScriptParameters` with `scriptText`, `scriptLanguage`, `scriptFile`, `scriptArgs` (`name`, `value`) | `scriptText` winning over `scriptFile`; the accepted spellings of the languages (`uxpscript`); `.idjs` choosing UXP |
| `RunScriptResponse` with `errorNumber`, `errorString`, `scriptResult`; clients reading the result as `scriptResult.data` | The `xsi:type` names of section 3; `IDSP:Object`'s member types and `specifierForm`; an enumeration as its number; `undefined` and `null` leaving `scriptResult` out |
| `BeginSession` answering `sessionID`; the `sessionID` SOAP header; a session bound to its connection and the error text when a header names another connection's session | That text sent as a `SOAP-ENV:Client` fault (rather than an `errorNumber`); the no-session wording; `EndSession`'s answer (`errorCode` in the response element) and its faults; a second `BeginSession` replacing the first; sessions not locking the instance |
| The flags `-port`, `-configuration`, `-console` | `-noconsole`, case-insensitive flags, `--bind` |
| | `errorString`'s text (the message, no line); 1 for refusals and for paged's own conditions; faults with HTTP 500, a busy server 503 |

## Evidence

- `crates/paged-compat-ids-soap` unit tests: the codec reads `RunScript` with its arguments
  (entities, character references, CDATA, `xsi:nil`), the session operations, and refuses each
  malformed envelope with a fault that says why (not XML, unbalanced, not an envelope, SOAP 1.2, no
  operation, an unknown one, another namespace, a session ID that is not a number, a document type
  declaration, an unknown entity, nesting past the bound); every row of the typing table; what it
  writes parses back; the WSDL is XML and names its endpoint; the language plan and its refusals;
  an error numbered 0 answered as an error; the flags and their usage errors.
- `crates/paged-compat-ids-soap/tests/soap.rs`: `start` as `paged ids serve -port 0` starts it, on
  an ephemeral port, driven by a minimal SOAP client written in the test: `1+1` is `xsd:long` 2;
  `scriptArgs` read with `app.scriptArgs.getValue`; a script error's number (2) and message; an
  AppleScript request refused; a `scriptFile` read from the sandbox, and one above its root
  refused; a session on a kept-alive connection (`BeginSession`, calls with the header, the
  application's preferences kept, `EndSession`), the documented error text from another connection
  and the no-session text; malformed envelopes as faults while the connection carries on; HTTP/1.0,
  a chunked body and `Expect: 100-continue`; a panic injected into the host answers a
  `SOAP-ENV:Server` fault and the next call runs; the WSDL with the client's `Host`.
- `paged-cli`'s golden transcripts of `paged ids`, `ids serve` (help, usage errors, the port in use,
  and `call.txt`: the greeting, a `RunScript`, a `BeginSession`, a fault), `ids wsdl` and `ids run`
  (the result, `--json`, a script error, a refused language, a missing script, a bad `--arg`).
- A PHP 8.5 `SoapClient` (ext/soap) built from the served WSDL ran `RunScript` (a long, a string
  from `scriptArgs`, a list read as `item` objects, a script error), `BeginSession`, a call with the
  `sessionID` header set through `__setSoapHeaders`, `EndSession`, and received the no-session
  fault afterwards (`docs/automation/soap.md`).
- The fuzz target `ids_soap` (engine/core/fuzz) reads arbitrary bytes as an envelope and writes the
  answers; its seeds run on the stable toolchain in `cargo test`.

## Consequences

- A client of InDesign Server's SOAP interface reaches paged on the port it names; what a script can
  do is what the scripting adapter binds (ADR 1320) and grows with it.
- The rows of the right-hand column move to the left as a real server confirms them, or change.
- Phase 2A brings the full flag table, configurations and named instances, the admin port (a second
  listener), several instances with a session pinned to one, child-process isolation and timeouts.

## Amendment 2026-12-06 — the full command line, instances and sessions on them

[ADR 1329](1329-indesign-servers-command-line-engines-and-uxp-map-onto-the-server.md) maps InDesign
Server's whole flag table onto the server of [ADR 1328](1328-instances-run-in-supervised-processes.md)
(§8's "the full flag table is Phase 2A"; `docs/automation/ids-flags.md`): `start` runs
`--instances` instances, in child processes by default, behind one port or one each, with the admin
endpoint on `-adminport` (§1); a session is bound to its connection and to an instance, and a call
whose instance failed answers a `SOAP-ENV:Server` fault that says so (§§5, 7); a `RunScript` crosses
into the instance as JSON, where the worker runs it through `script::run` as before (§6). New rows of
the table above, awaiting a real server: `-timeout` and `-sleep`'s meaning, the unconfirmed flags,
the error list's levels and length, the `ping` time stamp's zone, whether a session holds its
instance against others, and a crash answered as a fault rather than a dropped connection.
