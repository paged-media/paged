# InDesign Server's SOAP interface

paged serves the SOAP interface of InDesign Server (`RunScript`, `BeginSession`, `EndSession`), so
its clients reach paged on the port they name ([PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md)).
The protocol is a service of paged's one HTTP server; how it reads and writes messages, types
results and binds sessions, and which parts await confirmation against a real InDesign Server, is
[ADR 1325](../adr/1325-indesign-servers-soap-interface-is-a-service.md). The process model (several
instances, child processes, time limits, the admin endpoint, logs, the configuration home) is paged's
server's ([ADR 1328](../adr/1328-instances-run-in-supervised-processes.md)); InDesign Server's
command line maps onto it ([ADR 1329](../adr/1329-indesign-servers-command-line-engines-and-uxp-map-onto-the-server.md),
every flag in [ids-flags.md](ids-flags.md)). Progress: [status.md](status.md).

## Run it

```bash
paged ids serve -port 18383               # InDesign Server's flags; -help lists them
paged ids serve -port 18383 -console      # also print what scripts write
paged ids serve -port 18383 --bind 0.0.0.0   # every address (a container); default loopback
paged ids serve -port 18383 -configuration ids1 -adminport 3002 --instances 4 --script-timeout 300
```

The server answers SOAP on every path of the port and serves its description at
`http://<host>:18383/service?wsdl` (`paged ids wsdl` prints it without a server). An instance
answers its calls in order; the documents a script opens persist between calls, as they do in
InDesign Server. Scripts see the working directory as their file system: `/templates/a.idml` in a
script is `./templates/a.idml` beside the server, and nothing above it is reachable.

- **Instances.** One by default; `--instances N` runs N behind the one port (a call outside a session
  goes to the first free instance) or, with `--port-per-instance`, each on a port of its own (18383,
  18384, …), as N InDesign Servers would.
- **Isolation.** Each instance is a child process of the server (`--isolation thread` for
  development). A script that crashes its instance (an abort, a stack overflow, running out of
  memory) gets a `SOAP-ENV:Server` fault saying so; the instance starts again, its documents
  closed, and the next call runs.
- **Time limits.** None by default, as InDesign Server sets none. `--script-timeout SECONDS` stops a
  script past it with an error (the instance keeps its documents) and restarts an instance that has
  not answered a grace later.
- **Sessions** stay on the instance they began on (and on their connection).
- **Persistent engines.** A script that starts with `#targetengine "session"` runs in the instance's
  engine of that name: what earlier scripts of the engine defined (functions, variables) is there.
  `main`, and no directive, start afresh each time.
- **The configuration home** (`-configuration NAME`, or `--home DIR`): `startup/` scripts each
  instance runs when it starts (a library in `#targetengine "session"`, say), `fonts/`, `profiles/`
  (paged's export profiles), `logs/` (the request log and one log per instance).
- **The admin endpoint** (`-adminport N`): `GET /status`, `GET /instances`, `POST
/instances/<n>/restart`, `POST /shutdown`, and InDesign Server's `ping` (the last activity) and
  `kill` sent as a word on a plain socket. It has no authentication, as InDesign
  Server's has none: it listens on `--bind`'s address, so keep it on loopback or a trusted network.

Each request is one JSON line on standard error, and so is each event of an instance (a crash, a
restart, a call past the limit); with a home both also go to its `logs/`:

```
{"event":"request","at":…,"listener":"127.0.0.1:18383","conn":1,"peer":"127.0.0.1:57446","method":"POST","path":"/service","service":"ids-soap","status":200,"in":318,"out":654,"ms":1.2}
{"event":"instance","at":…,"pool":"ids-instance","instance":0,"what":"crashed","generation":1,"pid":4242,"ms":3.1,"detail":"signal: 6 (SIGABRT)"}
```

A script runs as `RunScript` runs it without a server, through the same function:

```bash
paged ids run report.jsx --arg title=Spring --arg year=2027   # prints what it wrote, then its result
paged ids run report.jsx --json                                # the typed result, the console, the arguments, the error
paged ids run job.jsx --then check.jsx --fonts ./fonts         # a later script of the session; the documents' fonts
```

The scripts reach documents through paged's own object model (engine ADR
1327): `app.open` (an IDML opens untitled, as InDesign converts it),
documents, pages, spreads, stories, paragraphs and text frames, `exportFile`
with InDesign's High Quality Print preset (paged's `standard` profile) or
PDF/X-4 (`print`), `save` and `close`.

## Call it

```bash
curl -s -H 'content-type: text/xml' http://127.0.0.1:18383/service --data '<?xml version="1.0"?>
<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"
                   xmlns:IDSP="http://ns.adobe.com/InDesign/soap/">
  <SOAP-ENV:Body><IDSP:RunScript><runScriptParameters>
    <scriptText>app.scriptArgs.getValue("who") + ": " + (1 + 1)</scriptText>
    <scriptLanguage>javascript</scriptLanguage>
    <scriptArgs><name>who</name><value>paged</value></scriptArgs>
  </runScriptParameters></IDSP:RunScript></SOAP-ENV:Body>
</SOAP-ENV:Envelope>'
```

answers `errorNumber` 0 and `<scriptResult><data xsi:type="xsd:string">paged: 2</data></scriptResult>`.

`scriptLanguage` is `javascript` (the default; ExtendScript) or `uxpscript`; a `scriptFile` ending
`.idjs` runs as UXP, whose `require("indesign")` is the same object model and whose
`require("uxp").script` gives `args` (`name=value` strings) and `setResult`. AppleScript, Visual Basic and compiled `.jsxbin` are refused with a non-zero
`errorNumber` and an `errorString` that says so.

A UXP script's promises settle before its run ends, so `await` (also at the script's top level)
and `.then` work (engine ADR 1359). `require("uxp").storage` is UXP's file system on the
instance's sandbox: `localFileSystem` (`getEntryWithUrl`, `createEntryWithUrl` for `file:`,
`plugin-temp:` and `plugin-data:` URLs, `getTemporaryFolder`, `getDataFolder`), entries
(`name`, `nativePath` and `url` as sandbox paths, `isFile`, `isFolder`, `getMetadata`,
`delete`, `moveTo`, `copyTo`), files (`read` and `write` with `formats.utf8` or
`formats.binary`, `append`), folders (`getEntries`, `getEntry`, `createFile`, `createFolder`,
`createEntry`, `renameEntry`). The pickers (`getFileForOpening`, `getFileForSaving`,
`getFolder`) ask a user and are refused. `require("os")` gives `platform()`, `arch()`,
`homedir()` and `tmpdir()` (the sandbox's `/home/user` and `/tmp`) and `EOL`. Any other module
raises InDesign's `Module not found` error.

`app.doScript` runs a function (called with `withArguments` as its one argument, the array, as
InDesign passes it) or JavaScript source, text or a file (with `withArguments` as the one item of `arguments`, as
InDesign gives it), in the run's engine; every `UndoModes` value is taken and the run stays one
undo step per document (paged's undo steps carry no name). AppleScript, Visual Basic and UXP
script through `doScript` are refused; a value that is no `ScriptLanguage` or `UndoModes`
enumerator raises InDesign's 30477.

Image export (`exportFile` with `ExportFormat.JPG` or `PNG_FORMAT`) reads the session's
`app.jpegExportPreferences` and `app.pngExportPreferences` (InDesign's defaults: JPEG maximum
quality at 150 ppi, PNG at 72 ppi): the resolution (1 to 2400), the range or `pageString`,
`exportingSpread`, `useDocumentBleeds`, the colour space (RGB or gray) and, for a PNG,
`transparentBackground`. The JPEG qualities LOW, MEDIUM, HIGH and MAXIMUM are paged's JPEG
qualities 75, 78, 94 and 99; a PNG's quality changes nothing (it is lossless). A range writes
the first image at the path and the others as `name2.jpg`, `name3.jpg`, …; a path without the
extension gets it. CMYK JPEG, `antiAlias = false`, progressive JPEG and `simulateOverprint`
are refused.

`app.documentPresets` holds the built-in `[Default]` (also found as `[Standard]`, the German
install's name) and the session's presets (`add`, `item`, `remove`; the built-in one cannot be
removed); `app.documents.add(showingWindow, documentPreset, withProperties)` makes a document
from a preset (an object or a name) or, as InDesign does, from `app.documentPreferences` and
`app.marginPreferences` when there are properties or no preset. A document's
`documentPreferences` sets `pageWidth`, `pageHeight` (every page of the old size is resized),
`pageOrientation`, `pagesPerDocument`, `startPageNumber` (the first section's start),
the bleed and slug with their uniform flags, and `overprintBlack`; `intent` is
`PRINT_INTENT`, and WEB and MOBILE are refused.

A session belongs to the connection that began it: send `BeginSession`, then the calls with the
`sessionID` SOAP header on the same kept-alive connection, then `EndSession`. A header naming
another connection's session is refused with `Client opened session with ID 1 but the SOAP header
targets session with ID 2!`.

## Clients tried

| Client                                                               | Result                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PHP 8.5 `SoapClient` (ext/soap), built from the served WSDL          | `RunScript` with typed results (a long, a string from `scriptArgs`, a list read as `item` objects, a double, a boolean), a script error's `errorNumber` and `errorString`; `BeginSession`, a call with the `sessionID` header set through `__setSoapHeaders`, `EndSession`; the no-session fault after it |
| curl, raw envelopes                                                  | `RunScript`, the WSDL                                                                                                                                                                                                                                                                                     |
| The tests' own client (`crates/paged-compat-ids-soap/tests/soap.rs`) | every operation, sessions across connections, faults, HTTP/1.0, chunked bodies, `Expect: 100-continue`, a panic inside a call                                                                                                                                                                             |
| Python zeep, gSOAP                                                   | not installed on the machine this was written on; not tried                                                                                                                                                                                                                                               |

No real InDesign Server was available to compare with; ADR 1325 lists what awaits that comparison.
