# InDesign Server's SOAP interface

paged serves the SOAP interface of InDesign Server (`RunScript`, `BeginSession`, `EndSession`), so
its clients reach paged on the port they name ([PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md)).
The protocol is a service of paged's one HTTP server; how it reads and writes messages, types
results and binds sessions, and which parts await confirmation against a real InDesign Server, is
[ADR 1325](../adr/1325-indesign-servers-soap-interface-is-a-service.md). Progress:
[status.md](status.md).

## Run it

```bash
paged ids serve -port 18383               # InDesign Server's flags; -help lists them
paged ids serve -port 18383 -console      # also print what scripts write
paged ids serve -port 18383 --bind 0.0.0.0   # every address (a container); default loopback
```

The server answers SOAP on every path of the port and serves its description at
`http://<host>:18383/service?wsdl` (`paged ids wsdl` prints it without a server). One instance
answers the calls in order; the documents a script opens persist between calls, as they do in
InDesign Server. Scripts see the working directory as their file system: `/templates/a.idml` in a
script is `./templates/a.idml` beside the server, and nothing above it is reachable.

Each request is one JSON line on standard error:

```
{"event":"request","at":…,"listener":"127.0.0.1:18383","conn":1,"peer":"127.0.0.1:57446","method":"POST","path":"/service","service":"ids-soap","status":200,"in":318,"out":654,"ms":1.2}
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
`.idjs` runs as UXP. AppleScript, Visual Basic and compiled `.jsxbin` are refused with a non-zero
`errorNumber` and an `errorString` that says so.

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
