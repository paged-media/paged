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

//! The SOAP 1.1 document/literal codec: a request envelope read into an
//! [`Envelope`], a response or a fault written out (engine ADR 1325).
//!
//! The reader is lenient where clients differ and strict where a message
//! is wrong: an operation's child elements are matched by local name,
//! qualified or not; the envelope must be SOAP 1.1's, the operation in the
//! service's namespace or none, and a document type declaration is refused
//! (SOAP forbids one). Depth and element count are bounded.

use paged_compat_ids_dom::IdsValue;
use quick_xml::events::Event;
use quick_xml::name::ResolveResult;
use quick_xml::NsReader;

/// The service's namespace; clients bind it to the prefix `IDSP`.
pub const IDSP_NS: &str = "http://ns.adobe.com/InDesign/soap/";
/// SOAP 1.1's envelope namespace.
pub const SOAP_ENV_NS: &str = "http://schemas.xmlsoap.org/soap/envelope/";
/// SOAP 1.2's, which this service does not speak.
pub const SOAP12_ENV_NS: &str = "http://www.w3.org/2003/05/soap-envelope";
const XSI_NS: &str = "http://www.w3.org/2001/XMLSchema-instance";

/// The deepest nesting a request may have.
const MAX_DEPTH: usize = 64;
/// The most elements a request may hold.
const MAX_ELEMENTS: usize = 100_000;

/// `RunScript`'s parameters.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunScriptParameters {
    pub script_text: Option<String>,
    pub script_language: Option<String>,
    pub script_file: Option<String>,
    /// `scriptArgs`, in order.
    pub script_args: Vec<(String, String)>,
}

/// An operation of the service.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Operation {
    RunScript(RunScriptParameters),
    BeginSession,
    /// The session the body names, if it names one.
    EndSession {
        session_id: Option<u32>,
    },
}

/// A request envelope.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Envelope {
    /// The `sessionID` SOAP header.
    pub session_id: Option<u32>,
    pub operation: Operation,
}

/// Who a fault blames (SOAP 1.1 §4.4.1).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FaultCode {
    /// The envelope is not SOAP 1.1's.
    VersionMismatch,
    /// The message is wrong; sending it again fails again.
    Client,
    /// The server could not answer; the same message may succeed later.
    Server,
}

impl FaultCode {
    fn qname(self) -> &'static str {
        match self {
            FaultCode::VersionMismatch => "SOAP-ENV:VersionMismatch",
            FaultCode::Client => "SOAP-ENV:Client",
            FaultCode::Server => "SOAP-ENV:Server",
        }
    }
}

/// A SOAP fault.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fault {
    pub code: FaultCode,
    pub string: String,
}

impl Fault {
    pub fn client(string: impl Into<String>) -> Fault {
        Fault {
            code: FaultCode::Client,
            string: string.into(),
        }
    }

    pub fn server(string: impl Into<String>) -> Fault {
        Fault {
            code: FaultCode::Server,
            string: string.into(),
        }
    }

    fn version(string: impl Into<String>) -> Fault {
        Fault {
            code: FaultCode::VersionMismatch,
            string: string.into(),
        }
    }
}

impl std::fmt::Display for Fault {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code.qname(), self.string)
    }
}

/// `RunScript`'s answer.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunScriptResult {
    /// 0 when the script ran to its end.
    pub error_number: i32,
    pub error_string: Option<String>,
    /// `None` when the script answered `undefined` or `null`, or failed.
    pub script_result: Option<IdsValue>,
}

/// An element of a request, its namespace resolved.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Element {
    ns: Option<String>,
    name: String,
    children: Vec<Element>,
    text: String,
    /// `xsi:nil="true"`.
    nil: bool,
}

impl Element {
    fn child(&self, name: &str) -> Option<&Element> {
        self.children.iter().find(|c| c.name == name)
    }

    /// The text of child `name`, unless it is absent or nil.
    fn child_text(&self, name: &str) -> Option<String> {
        self.child(name).filter(|c| !c.nil).map(|c| c.text.clone())
    }
}

fn lossy(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

/// The request's XML as a tree.
fn parse(bytes: &[u8]) -> Result<Element, String> {
    let mut reader = NsReader::from_reader(bytes);
    let mut stack: Vec<Element> = Vec::new();
    let mut root: Option<Element> = None;
    let mut count = 0usize;
    loop {
        let (ns, event) = reader.read_resolved_event().map_err(|e| e.to_string())?;
        let ns = match ns {
            ResolveResult::Bound(n) => Some(lossy(n.as_ref())),
            ResolveResult::Unbound => None,
            ResolveResult::Unknown(prefix) => {
                return Err(format!("the prefix `{}` is not bound", lossy(&prefix)))
            }
        };
        let (start, empty) = match event {
            Event::Start(e) => (Some(e), false),
            Event::Empty(e) => (Some(e), true),
            Event::End(_) => {
                let done = stack.pop().ok_or("an end tag closes nothing")?;
                attach(&mut stack, &mut root, done)?;
                continue;
            }
            Event::Text(t) => {
                let text = t.xml10_content().map_err(|e| e.to_string())?;
                push_text(&mut stack, &text)?;
                continue;
            }
            Event::CData(c) => {
                let text = c.xml10_content().map_err(|e| e.to_string())?;
                push_text(&mut stack, &text)?;
                continue;
            }
            Event::GeneralRef(r) => {
                let c = match r.resolve_char_ref().map_err(|e| e.to_string())? {
                    Some(c) => c,
                    None => match r.decode().map_err(|e| e.to_string())?.as_ref() {
                        "lt" => '<',
                        "gt" => '>',
                        "amp" => '&',
                        "apos" => '\'',
                        "quot" => '"',
                        other => return Err(format!("the entity `&{other};` is not defined")),
                    },
                };
                push_text(&mut stack, c.encode_utf8(&mut [0u8; 4]))?;
                continue;
            }
            Event::DocType(_) => {
                return Err("a SOAP message carries no document type declaration".into())
            }
            Event::Comment(_) | Event::Decl(_) | Event::PI(_) => continue,
            Event::Eof => break,
        };
        let Some(e) = start else { continue };
        count += 1;
        if count > MAX_ELEMENTS {
            return Err(format!("more than {MAX_ELEMENTS} elements"));
        }
        if stack.len() >= MAX_DEPTH {
            return Err(format!("nested deeper than {MAX_DEPTH} elements"));
        }
        if stack.is_empty() && root.is_some() {
            return Err("a second root element".into());
        }
        let mut nil = false;
        for attr in e.attributes() {
            let attr = attr.map_err(|e| e.to_string())?;
            let (attr_ns, local) = reader.resolver().resolve_attribute(attr.key);
            let is_xsi =
                matches!(attr_ns, ResolveResult::Bound(n) if n.as_ref() == XSI_NS.as_bytes());
            if is_xsi && local.as_ref() == b"nil" {
                nil = matches!(attr.value.as_ref(), b"true" | b"1");
            }
        }
        let element = Element {
            ns,
            name: lossy(e.local_name().as_ref()),
            nil,
            ..Element::default()
        };
        if empty {
            attach(&mut stack, &mut root, element)?;
        } else {
            stack.push(element);
        }
    }
    if !stack.is_empty() {
        return Err("the document ends inside an element".into());
    }
    root.ok_or_else(|| "there is no root element".to_string())
}

fn attach(
    stack: &mut [Element],
    root: &mut Option<Element>,
    element: Element,
) -> Result<(), String> {
    match stack.last_mut() {
        Some(parent) => parent.children.push(element),
        None if root.is_none() => *root = Some(element),
        None => return Err("a second root element".into()),
    }
    Ok(())
}

fn push_text(stack: &mut [Element], text: &str) -> Result<(), String> {
    match stack.last_mut() {
        Some(e) => e.text.push_str(text),
        None if text.trim().is_empty() => {}
        None => return Err("text outside the root element".into()),
    }
    Ok(())
}

fn session_number(text: &str) -> Result<u32, Fault> {
    text.trim()
        .parse()
        .map_err(|_| Fault::client(format!("`{}` is not a session ID", text.trim())))
}

/// Read a request envelope.
pub fn decode(bytes: &[u8]) -> Result<Envelope, Fault> {
    let root = parse(bytes)
        .map_err(|e| Fault::client(format!("the request is not well-formed XML: {e}")))?;
    if root.name != "Envelope" {
        return Err(Fault::client(format!(
            "the request is not a SOAP envelope: its root element is <{}>",
            root.name
        )));
    }
    match root.ns.as_deref() {
        Some(SOAP_ENV_NS) => {}
        Some(SOAP12_ENV_NS) => {
            return Err(Fault::version(
                "the envelope is SOAP 1.2's; this service speaks SOAP 1.1",
            ))
        }
        other => {
            return Err(Fault::version(format!(
                "the envelope's namespace is {}, not SOAP 1.1's ({SOAP_ENV_NS})",
                other.unwrap_or("none")
            )))
        }
    }
    let mut session_id = None;
    let mut body = None;
    for part in &root.children {
        if part.ns.as_deref() != Some(SOAP_ENV_NS) {
            return Err(Fault::client(format!(
                "<{}> is not a part of a SOAP envelope",
                part.name
            )));
        }
        match part.name.as_str() {
            "Header" => {
                if let Some(h) = part.child("sessionID").filter(|h| !h.nil) {
                    session_id = Some(session_number(&h.text)?);
                }
            }
            "Body" if body.is_none() => body = Some(part),
            other => {
                return Err(Fault::client(format!(
                    "<{other}> is not a part of a SOAP envelope here"
                )))
            }
        }
    }
    let body = body.ok_or_else(|| Fault::client("the envelope has no Body"))?;
    let op = match body.children.as_slice() {
        [op] => op,
        [] => return Err(Fault::client("the Body names no operation")),
        _ => return Err(Fault::client("the Body names more than one operation")),
    };
    if !matches!(op.ns.as_deref(), None | Some(IDSP_NS)) {
        return Err(Fault::client(format!(
            "the operation {} is not in the service's namespace ({IDSP_NS})",
            op.name
        )));
    }
    let operation = match op.name.as_str() {
        "RunScript" => {
            // Document/literal wraps the parameters; a client that sends
            // them directly under the operation is read the same way.
            let p = op.child("runScriptParameters").unwrap_or(op);
            Operation::RunScript(RunScriptParameters {
                script_text: p.child_text("scriptText"),
                script_language: p.child_text("scriptLanguage"),
                script_file: p.child_text("scriptFile"),
                script_args: p
                    .children
                    .iter()
                    .filter(|c| c.name == "scriptArgs" && !c.nil)
                    .map(|a| {
                        (
                            a.child_text("name").unwrap_or_default(),
                            a.child_text("value").unwrap_or_default(),
                        )
                    })
                    .collect(),
            })
        }
        "BeginSession" => Operation::BeginSession,
        "EndSession" => Operation::EndSession {
            session_id: op
                .child("sessionID")
                .filter(|s| !s.nil)
                .map(|s| session_number(&s.text))
                .transpose()?,
        },
        other => {
            return Err(Fault::client(format!(
                "the service has no operation {other}; it answers RunScript, BeginSession and EndSession"
            )))
        }
    };
    Ok(Envelope {
        session_id,
        operation,
    })
}

// ── writing ─────────────────────────────────────────────────────────

const OPEN: &str = concat!(
    r#"<?xml version="1.0" encoding="UTF-8"?>"#,
    r#"<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/""#,
    r#" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance""#,
    r#" xmlns:xsd="http://www.w3.org/2001/XMLSchema""#,
    r#" xmlns:IDSP="http://ns.adobe.com/InDesign/soap/">"#,
    "<SOAP-ENV:Body>"
);
const CLOSE: &str = "</SOAP-ENV:Body></SOAP-ENV:Envelope>";

fn escape(text: &str) -> String {
    paged_fmt::xml::escape_text(text)
}

fn envelope(body: &str) -> String {
    format!("{OPEN}{body}{CLOSE}")
}

/// A value as the content of a `Data`: its `data` element, typed with
/// `xsi:type`; nothing for `undefined` and `null`.
fn data(value: &IdsValue, out: &mut String) {
    match value {
        IdsValue::Undefined | IdsValue::Null => {}
        IdsValue::Bool(b) => {
            out.push_str(&format!(r#"<data xsi:type="xsd:boolean">{b}</data>"#));
        }
        IdsValue::Int(n) => out.push_str(&format!(r#"<data xsi:type="xsd:long">{n}</data>"#)),
        IdsValue::Double(x) => {
            let text = if x.is_nan() {
                "NaN".to_string()
            } else if x.is_infinite() {
                if *x > 0.0 { "INF" } else { "-INF" }.to_string()
            } else {
                x.to_string()
            };
            out.push_str(&format!(r#"<data xsi:type="xsd:double">{text}</data>"#));
        }
        IdsValue::String(s) => {
            out.push_str(&format!(
                r#"<data xsi:type="xsd:string">{}</data>"#,
                escape(s)
            ));
        }
        IdsValue::List(items) => {
            out.push_str(r#"<data xsi:type="IDSP:List">"#);
            for item in items {
                out.push_str("<item>");
                data(item, out);
                out.push_str("</item>");
            }
            out.push_str("</data>");
        }
        IdsValue::Object { specifier, class } => {
            out.push_str(&format!(
                r#"<data xsi:type="IDSP:Object"><specifierData>{}</specifierData><objectType>{}</objectType><specifierForm>path</specifierForm></data>"#,
                escape(specifier),
                escape(class)
            ));
        }
        // An enumeration is its number, as a script compares it.
        IdsValue::Enum { value, .. } => {
            out.push_str(&format!(r#"<data xsi:type="xsd:long">{value}</data>"#));
        }
    }
}

/// `RunScriptResponse`.
pub fn encode_run_script(result: &RunScriptResult) -> String {
    let mut body = format!(
        "<IDSP:RunScriptResponse><errorNumber>{}</errorNumber>",
        result.error_number
    );
    if let Some(s) = &result.error_string {
        body.push_str(&format!("<errorString>{}</errorString>", escape(s)));
    }
    if let Some(v) = result
        .script_result
        .as_ref()
        .filter(|v| !matches!(v, IdsValue::Undefined | IdsValue::Null))
    {
        body.push_str("<scriptResult>");
        data(v, &mut body);
        body.push_str("</scriptResult>");
    }
    body.push_str("</IDSP:RunScriptResponse>");
    envelope(&body)
}

/// `BeginSessionResponse`.
pub fn encode_begin_session(session_id: u32) -> String {
    envelope(&format!(
        "<IDSP:BeginSessionResponse><sessionID>{session_id}</sessionID></IDSP:BeginSessionResponse>"
    ))
}

/// `EndSessionResponse`.
pub fn encode_end_session(error_code: i32) -> String {
    envelope(&format!(
        "<IDSP:EndSessionResponse><errorCode>{error_code}</errorCode></IDSP:EndSessionResponse>"
    ))
}

/// A SOAP fault.
pub fn encode_fault(fault: &Fault) -> String {
    envelope(&format!(
        "<SOAP-ENV:Fault><faultcode>{}</faultcode><faultstring>{}</faultstring></SOAP-ENV:Fault>",
        fault.code.qname(),
        escape(&fault.string)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wrap(header: &str, body: &str) -> String {
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:IDSP="http://ns.adobe.com/InDesign/soap/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  {header}
  <SOAP-ENV:Body>{body}</SOAP-ENV:Body>
</SOAP-ENV:Envelope>"#
        )
    }

    #[test]
    fn run_script_is_read_with_its_arguments() {
        let env = decode(
            wrap(
                "<SOAP-ENV:Header><IDSP:sessionID>7</IDSP:sessionID></SOAP-ENV:Header>",
                r#"<IDSP:RunScript><runScriptParameters>
                  <scriptText>if (a &lt; b &amp;&amp; c) { "&#x263A;" }</scriptText>
                  <scriptLanguage>javascript</scriptLanguage>
                  <scriptFile xsi:nil="true"/>
                  <scriptArgs><name>x</name><value>1</value></scriptArgs>
                  <scriptArgs><name>y</name><value><![CDATA[<b>]]></value></scriptArgs>
                </runScriptParameters></IDSP:RunScript>"#,
            )
            .as_bytes(),
        )
        .unwrap();
        assert_eq!(env.session_id, Some(7));
        let Operation::RunScript(p) = env.operation else {
            panic!("RunScript")
        };
        assert_eq!(
            p.script_text.as_deref(),
            Some("if (a < b && c) { \"\u{263A}\" }")
        );
        assert_eq!(p.script_language.as_deref(), Some("javascript"));
        assert_eq!(p.script_file, None, "nil is absent");
        assert_eq!(
            p.script_args,
            vec![("x".into(), "1".into()), ("y".into(), "<b>".into())]
        );
    }

    #[test]
    fn sessions_are_read() {
        let env = decode(wrap("", "<IDSP:BeginSession/>").as_bytes()).unwrap();
        assert_eq!(env.operation, Operation::BeginSession);
        let env = decode(
            wrap(
                "",
                "<IDSP:EndSession><sessionID>3</sessionID></IDSP:EndSession>",
            )
            .as_bytes(),
        )
        .unwrap();
        assert_eq!(
            env.operation,
            Operation::EndSession {
                session_id: Some(3)
            }
        );
    }

    #[test]
    fn malformed_envelopes_are_client_faults() {
        for (bytes, says) in [
            ("not xml at all <", "not well-formed"),
            ("<a><b></a>", "not well-formed"),
            ("<Envelope/>", "namespace"),
            (
                r#"<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"/>"#,
                "SOAP 1.2",
            ),
            (&wrap("", ""), "no operation"),
            (&wrap("", "<IDSP:Explode/>"), "no operation Explode"),
            (
                &wrap("", r#"<x:RunScript xmlns:x="urn:other"/>"#),
                "namespace",
            ),
            (
                &wrap(
                    "<SOAP-ENV:Header><sessionID>one</sessionID></SOAP-ENV:Header>",
                    "<IDSP:BeginSession/>",
                ),
                "not a session ID",
            ),
            (
                r#"<!DOCTYPE x [<!ENTITY a "b">]><x/>"#,
                "document type declaration",
            ),
            ("<x>&unknown;</x>", "not defined"),
        ] {
            let fault = decode(bytes.as_bytes()).expect_err(bytes);
            assert!(fault.string.contains(says), "{bytes}: {fault}");
        }
        let deep = format!("{}{}", "<a>".repeat(100), "</a>".repeat(100));
        assert!(decode(deep.as_bytes())
            .unwrap_err()
            .string
            .contains("deeper"));
    }

    #[test]
    fn results_are_typed() {
        let r = |v: IdsValue| {
            encode_run_script(&RunScriptResult {
                error_number: 0,
                error_string: None,
                script_result: Some(v),
            })
        };
        assert!(r(IdsValue::Int(2))
            .contains(r#"<scriptResult><data xsi:type="xsd:long">2</data></scriptResult>"#));
        assert!(r(IdsValue::Double(0.5)).contains(r#"<data xsi:type="xsd:double">0.5</data>"#));
        assert!(r(IdsValue::Bool(true)).contains(r#"<data xsi:type="xsd:boolean">true</data>"#));
        assert!(r(IdsValue::String("a<b".into()))
            .contains(r#"<data xsi:type="xsd:string">a&lt;b</data>"#));
        assert!(!r(IdsValue::Undefined).contains("scriptResult"));
        assert!(!r(IdsValue::Null).contains("scriptResult"));
        assert!(r(IdsValue::List(vec![IdsValue::Int(1), IdsValue::Null])).contains(
            r#"<data xsi:type="IDSP:List"><item><data xsi:type="xsd:long">1</data></item><item></item></data>"#
        ));
        assert!(r(IdsValue::Enum {
            name: "SaveOptions.NO".into(),
            value: 1852776480
        })
        .contains(r#"<data xsi:type="xsd:long">1852776480</data>"#));
        assert!(r(IdsValue::Object {
            specifier: "/document[@id=1]".into(),
            class: "Document".into()
        })
        .contains(
            "<specifierData>/document[@id=1]</specifierData><objectType>Document</objectType>"
        ));
        assert!(r(IdsValue::Double(f64::NEG_INFINITY)).contains(">-INF<"));
    }

    #[test]
    fn what_is_written_reads_back() {
        let text = encode_fault(&Fault::client("bad <thing>"));
        assert!(text.contains(
            "<faultcode>SOAP-ENV:Client</faultcode><faultstring>bad &lt;thing&gt;</faultstring>"
        ));
        let root = parse(text.as_bytes()).unwrap();
        assert_eq!(root.name, "Envelope");
        assert!(parse(encode_begin_session(4).as_bytes()).is_ok());
        assert!(parse(encode_end_session(0).as_bytes()).is_ok());
    }
}
