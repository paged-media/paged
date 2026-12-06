/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

//! `paged ids serve`'s server in process, on an ephemeral port, driven by a
//! minimal SOAP client written here: results typed, script arguments in,
//! errors, sessions on a kept-alive connection and across connections,
//! malformed envelopes, HTTP/1.0, chunked bodies, `Expect: 100-continue`,
//! a panic inside a call, the WSDL.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::Arc;
use std::time::Duration;

use paged_compat_ids_soap::flags::{parse, Parsed};
use paged_compat_ids_soap::Host;
use paged_host_api::{
    CanvasModel, ConsoleChannel, DocHandle, DocumentHost, DocumentInfo, ExportProfile,
    ExportReport, ExportRequest, FontInfo, HostError, HostInfo, HostState, NewDocument,
    OpenOptions, ProfileKind, SandboxFs, SaveChoice, TestHost, VPath,
};
use paged_serve::{Log, ServerHandle};

/// The test host, with a fault to inject: a script that prints `PANIC`
/// makes the host panic when the run hands it the line.
struct Faulty(TestHost);

impl DocumentHost for Faulty {
    fn documents(&self) -> Vec<DocHandle> {
        self.0.documents()
    }
    fn open(&mut self, path: &VPath, options: &OpenOptions) -> Result<DocHandle, HostError> {
        self.0.open(path, options)
    }
    fn create(&mut self, spec: &NewDocument) -> Result<DocHandle, HostError> {
        self.0.create(spec)
    }
    fn model(&mut self, doc: DocHandle) -> Result<&mut CanvasModel, HostError> {
        self.0.model(doc)
    }
    fn info(&self, doc: DocHandle) -> Result<DocumentInfo, HostError> {
        self.0.info(doc)
    }
    fn save(&mut self, doc: DocHandle, to: Option<&VPath>, copy: bool) -> Result<VPath, HostError> {
        self.0.save(doc, to, copy)
    }
    fn close(&mut self, doc: DocHandle, choice: SaveChoice) -> Result<(), HostError> {
        self.0.close(doc, choice)
    }
    fn export(
        &mut self,
        doc: DocHandle,
        request: &ExportRequest,
    ) -> Result<ExportReport, HostError> {
        self.0.export(doc, request)
    }
    fn asset(&mut self, path: &VPath) -> Result<Vec<u8>, HostError> {
        self.0.asset(path)
    }
    fn export_profiles(&self, kind: ProfileKind) -> Vec<ExportProfile> {
        self.0.export_profiles(kind)
    }
    fn fonts(&self) -> Vec<FontInfo> {
        self.0.fonts()
    }
    fn fs(&mut self) -> &mut dyn SandboxFs {
        self.0.fs()
    }
    fn console(&mut self, channel: ConsoleChannel, line: &str) {
        if line == "PANIC" {
            panic!("a fault injected into the host");
        }
        self.0.console(channel, line)
    }
    fn state(&mut self) -> &mut HostState {
        self.0.state()
    }
    fn host_info(&self) -> HostInfo {
        self.0.host_info()
    }
    fn now_ms(&self) -> f64 {
        self.0.now_ms()
    }
}

struct Served {
    server: ServerHandle,
    dir: tempfile::TempDir,
}

impl Served {
    fn addr(&self) -> SocketAddr {
        self.server.local_addrs()[0]
    }
}

/// The server as `paged ids serve -port 0` starts it, over a sandbox
/// directory of its own.
fn serve() -> Served {
    let dir = tempfile::tempdir().unwrap();
    let root = Arc::new(dir.path().to_path_buf());
    let Ok(Parsed::Serve(flags)) = parse(&["-port".to_string(), "0".to_string()]) else {
        panic!("the flags parse")
    };
    let server = paged_compat_ids_soap::start(
        &flags,
        move || Ok(Box::new(Faulty(TestHost::new(root.as_ref()))) as Host),
        Log::Off,
    )
    .unwrap();
    Served { server, dir }
}

struct Client {
    w: TcpStream,
    r: BufReader<TcpStream>,
}

/// A response: status and body.
struct Answer {
    status: u16,
    line: String,
    body: String,
}

fn read_answer(r: &mut BufReader<TcpStream>) -> Answer {
    let mut line = String::new();
    r.read_line(&mut line).unwrap();
    let line = line.trim_end().to_string();
    let status = line.split_whitespace().nth(1).unwrap().parse().unwrap();
    let mut len = 0usize;
    loop {
        let mut h = String::new();
        r.read_line(&mut h).unwrap();
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            if k.eq_ignore_ascii_case("content-length") {
                len = v.trim().parse().unwrap();
            }
        }
    }
    let mut body = vec![0u8; len];
    r.read_exact(&mut body).unwrap();
    Answer {
        status,
        line,
        body: String::from_utf8(body).unwrap(),
    }
}

fn envelope(session: Option<u32>, body: &str) -> String {
    let header = session
        .map(|s| format!("<SOAP-ENV:Header><IDSP:sessionID>{s}</IDSP:sessionID></SOAP-ENV:Header>"))
        .unwrap_or_default();
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:IDSP="http://ns.adobe.com/InDesign/soap/">{header}<SOAP-ENV:Body>{body}</SOAP-ENV:Body></SOAP-ENV:Envelope>"#
    )
}

fn run_script(text: &str, args: &[(&str, &str)]) -> String {
    let args: String = args
        .iter()
        .map(|(n, v)| format!("<scriptArgs><name>{n}</name><value>{v}</value></scriptArgs>"))
        .collect();
    format!(
        "<IDSP:RunScript><runScriptParameters><scriptText>{}</scriptText><scriptLanguage>javascript</scriptLanguage>{args}</runScriptParameters></IDSP:RunScript>",
        text.replace('&', "&amp;").replace('<', "&lt;")
    )
}

impl Client {
    fn connect(addr: SocketAddr) -> Client {
        let w = TcpStream::connect(addr).unwrap();
        w.set_read_timeout(Some(Duration::from_secs(30))).unwrap();
        let r = BufReader::new(w.try_clone().unwrap());
        Client { w, r }
    }

    fn post(&mut self, xml: &str) -> Answer {
        write!(
            self.w,
            "POST /service HTTP/1.1\r\nhost: localhost\r\ncontent-type: text/xml; charset=utf-8\r\nsoapaction: \"\"\r\ncontent-length: {}\r\n\r\n{xml}",
            xml.len()
        )
        .unwrap();
        read_answer(&mut self.r)
    }

    fn call(&mut self, session: Option<u32>, body: &str) -> Answer {
        self.post(&envelope(session, body))
    }
}

/// The text of the first `<tag>…</tag>`.
fn element<'a>(xml: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&format!("</{tag}>"))? + start;
    Some(&xml[start..end])
}

#[test]
fn one_plus_one_is_a_long() {
    let s = serve();
    let a = Client::connect(s.addr()).call(None, &run_script("1+1", &[]));
    assert_eq!(a.status, 200, "{}", a.body);
    assert_eq!(element(&a.body, "errorNumber"), Some("0"));
    assert!(
        a.body
            .contains(r#"<scriptResult><data xsi:type="xsd:long">2</data></scriptResult>"#),
        "{}",
        a.body
    );
    assert!(!a.body.contains("errorString"));
}

#[test]
fn script_args_reach_the_script() {
    let s = serve();
    let script = r#"app.scriptArgs.getValue("greeting") + ", " + app.scriptArgs.getValue("who")"#;
    let a = Client::connect(s.addr()).call(
        None,
        &run_script(
            script,
            &[("greeting", "Hello"), ("who", "paged &amp; friends")],
        ),
    );
    assert!(
        a.body
            .contains(r#"<data xsi:type="xsd:string">Hello, paged &amp; friends</data>"#),
        "{}",
        a.body
    );
}

#[test]
fn a_script_error_answers_its_number_and_message() {
    let s = serve();
    let a = Client::connect(s.addr()).call(None, &run_script("nothingHere.foo", &[]));
    assert_eq!(
        a.status, 200,
        "an error of the script is a response, not a fault"
    );
    assert_eq!(element(&a.body, "errorNumber"), Some("2"), "{}", a.body);
    assert!(
        element(&a.body, "errorString").is_some_and(|e| e.contains("nothingHere")),
        "{}",
        a.body
    );
    assert!(!a.body.contains("scriptResult"));

    let a = Client::connect(s.addr()).call(
        None,
        "<IDSP:RunScript><runScriptParameters><scriptText>1</scriptText><scriptLanguage>applescript</scriptLanguage></runScriptParameters></IDSP:RunScript>",
    );
    assert_ne!(element(&a.body, "errorNumber"), Some("0"));
    assert!(
        a.body.contains("AppleScript is not supported"),
        "{}",
        a.body
    );
}

#[test]
fn a_script_file_is_read_from_the_sandbox() {
    let s = serve();
    std::fs::create_dir_all(s.dir.path().join("scripts")).unwrap();
    std::fs::write(s.dir.path().join("scripts/six.jsx"), "2 * 3").unwrap();
    let a = Client::connect(s.addr()).call(
        None,
        "<IDSP:RunScript><runScriptParameters><scriptFile>/scripts/six.jsx</scriptFile></runScriptParameters></IDSP:RunScript>",
    );
    assert!(
        a.body.contains(r#"<data xsi:type="xsd:long">6</data>"#),
        "{}",
        a.body
    );
    let a = Client::connect(s.addr()).call(
        None,
        "<IDSP:RunScript><runScriptParameters><scriptFile>/../outside.jsx</scriptFile></runScriptParameters></IDSP:RunScript>",
    );
    assert_ne!(element(&a.body, "errorNumber"), Some("0"), "{}", a.body);
}

#[test]
fn a_session_lives_on_its_connection() {
    let s = serve();
    let mut c = Client::connect(s.addr());
    let begun = c.call(None, "<IDSP:BeginSession/>");
    assert_eq!(begun.status, 200, "{}", begun.body);
    let id: u32 = element(&begun.body, "sessionID").unwrap().parse().unwrap();

    // The application's preferences last between the session's calls (and,
    // with one instance, between every call).
    let a = c.call(
        Some(id),
        &run_script(
            "app.scriptPreferences.measurementUnit = AutoEnum.AUTO_VALUE; 'set'",
            &[],
        ),
    );
    assert_eq!(element(&a.body, "errorNumber"), Some("0"), "{}", a.body);
    let a = c.call(Some(id), &run_script("3 + 4", &[]));
    assert!(a.body.contains(">7</data>"), "{}", a.body);

    // Another connection naming this session is refused, in InDesign
    // Server's words.
    let mut other = Client::connect(s.addr());
    let theirs = other.call(None, "<IDSP:BeginSession/>");
    let theirs: u32 = element(&theirs.body, "sessionID").unwrap().parse().unwrap();
    assert_ne!(theirs, id);
    let refused = other.call(Some(id), &run_script("1", &[]));
    assert_eq!(refused.status, 500);
    assert!(refused
        .body
        .contains("<faultcode>SOAP-ENV:Client</faultcode>"));
    assert!(
        refused.body.contains(&format!(
            "Client opened session with ID {theirs} but the SOAP header targets session with ID {id}!"
        )),
        "{}",
        refused.body
    );
    // A connection with no session names one.
    let refused = Client::connect(s.addr()).call(Some(id), &run_script("1", &[]));
    assert!(
        refused.body.contains("Client opened no session"),
        "{}",
        refused.body
    );

    let ended = c.call(
        Some(id),
        &format!("<IDSP:EndSession><sessionID>{id}</sessionID></IDSP:EndSession>"),
    );
    assert_eq!(
        element(&ended.body, "errorCode"),
        Some("0"),
        "{}",
        ended.body
    );
    let after = c.call(Some(id), &run_script("1", &[]));
    assert!(
        after.body.contains("Client opened no session"),
        "{}",
        after.body
    );
    // A call without the header still runs on the connection.
    let a = c.call(None, &run_script("5", &[]));
    assert!(a.body.contains(">5</data>"));
}

#[test]
fn malformed_envelopes_are_client_faults() {
    let s = serve();
    let mut c = Client::connect(s.addr());
    for xml in [
        "this is not xml <".to_string(),
        "<Envelope/>".to_string(),
        envelope(None, "<IDSP:NoSuchOperation/>"),
    ] {
        let a = c.post(&xml);
        assert_eq!(a.status, 500, "{xml}");
        assert!(
            a.body.contains("<faultcode>SOAP-ENV:Client</faultcode>")
                || a.body
                    .contains("<faultcode>SOAP-ENV:VersionMismatch</faultcode>"),
            "{}",
            a.body
        );
    }
    // The connection carries on.
    assert!(c
        .call(None, &run_script("1", &[]))
        .body
        .contains(">1</data>"));
}

#[test]
fn http_1_0_chunked_and_expect_continue() {
    let s = serve();
    let xml = envelope(None, &run_script("40 + 2", &[]));

    let mut c = Client::connect(s.addr());
    write!(
        c.w,
        "POST /service HTTP/1.0\r\ncontent-type: text/xml\r\ncontent-length: {}\r\n\r\n{xml}",
        xml.len()
    )
    .unwrap();
    let a = read_answer(&mut c.r);
    assert!(a.line.starts_with("HTTP/1.0 200"), "{}", a.line);
    assert!(a.body.contains(">42</data>"));

    let mut c = Client::connect(s.addr());
    let (head, tail) = xml.split_at(xml.len() / 2);
    write!(
        c.w,
        "POST /service HTTP/1.1\r\nhost: x\r\ntransfer-encoding: chunked\r\n\r\n{:x}\r\n{head}\r\n{:x}\r\n{tail}\r\n0\r\n\r\n",
        head.len(),
        tail.len()
    )
    .unwrap();
    assert!(read_answer(&mut c.r).body.contains(">42</data>"));

    let mut c = Client::connect(s.addr());
    write!(
        c.w,
        "POST /service HTTP/1.1\r\nhost: x\r\nexpect: 100-continue\r\ncontent-length: {}\r\n\r\n",
        xml.len()
    )
    .unwrap();
    let go = read_answer(&mut c.r);
    assert_eq!(go.status, 100);
    c.w.write_all(xml.as_bytes()).unwrap();
    assert!(read_answer(&mut c.r).body.contains(">42</data>"));
}

#[test]
fn a_panic_in_a_call_answers_an_error_and_the_next_call_runs() {
    let s = serve();
    let mut c = Client::connect(s.addr());
    let a = c.call(None, &run_script("$.writeln('PANIC'); 1", &[]));
    assert_eq!(a.status, 500, "{}", a.body);
    assert!(
        a.body.contains("<faultcode>SOAP-ENV:Server</faultcode>"),
        "{}",
        a.body
    );
    assert!(!a.body.contains("injected"), "the panic stays in the log");
    let a = Client::connect(s.addr()).call(None, &run_script("6 * 7", &[]));
    assert!(a.body.contains(">42</data>"), "{}", a.body);
}

#[test]
fn the_wsdl_is_served() {
    let s = serve();
    let mut c = Client::connect(s.addr());
    write!(
        c.w,
        "GET /service?wsdl HTTP/1.1\r\nhost: example.test:18383\r\n\r\n"
    )
    .unwrap();
    let a = read_answer(&mut c.r);
    assert_eq!(a.status, 200);
    assert!(a.body.contains("<definitions name=\"Service\""));
    assert!(
        a.body
            .contains(r#"<soap:address location="http://example.test:18383/service"/>"#),
        "the endpoint is where the client reached the server"
    );
}
