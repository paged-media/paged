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
use super::*;
use crate::json::Json;

fn json(text: &str) -> Json {
    Json::parse(text).unwrap_or_else(|| panic!("not JSON: {text}"))
}

/// Two web frames, the first with content, and a plain frame.
fn doc() -> Snapshot {
    Snapshot(json(
        r##"{
          "frames": [
            {"kind":"rectangle","id":"u1","page":1,"part":false,
             "bound":{"doc.title":"T"},
             "source":{"html":"<p>{{doc.title}} {{doc.edition}}</div>",
                       "css":":root { --a: 1px !important }\n@media print { p { --a: 2px; --b: x } }",
                       "options":{"media":"screen","overflow":"thread"},
                       "vars":{"who":"me"},
                       "flow":{"recipients":[{"kind":"oval","id":"u3","flow":"side"}]}}},
            {"kind":"textFrame","id":"u2","part":true,"source":null}
          ],
          "items": [{"kind":"oval","id":"u3"},{"kind":"polygon","id":"u4"}],
          "pages": {"":"p1","page:#1":"p1","page:p2":"p2"},
          "values": {"doc.title":"T","doc.pages":"3","doc.edition":"Spring"},
          "own": {"edition":"Spring"}
        }"##,
    ))
}

fn says(kind: &str, id: &str, path: &str) -> String {
    match get(&doc(), kind, id, path) {
        Ok(Some(value)) => value.to_string(),
        Ok(None) => "absent".into(),
        Err(r) => format!("{}: {}", r.code, r.reason),
    }
}

#[test]
fn a_web_frame_is_read_property_by_property() {
    for (path, want) in [
        ("frame", "\"rectangle:u1\""),
        ("storage", "\"inline\""),
        ("page", "1"),
        ("media", "\"screen\""),
        ("overflow", "\"thread\""),
        ("viewportWidth", "null"),
        ("vars", r#"{"who":"me"}"#),
        ("flow", r#"[{"frame":"oval:u3","flow":"side"}]"#),
        ("boundNames", r#"["doc.title","doc.edition"]"#),
        ("cssVars", r#"["--a","--b"]"#),
        ("nope", "unknownPath: webFrame has no path \"nope\""),
    ] {
        assert_eq!(says("webFrame", "u1", path), want, "{path}");
    }
    let said = says("webFrame", "u1", "diagnostics");
    assert!(said.contains("doc.edition"), "{said}");
    assert!(said.contains("</div> has no matching open tag"), "{said}");
    assert_eq!(says("webFrame", "u2", "storage"), "\"part\"");
    assert_eq!(
        says("webFrame", "u2", "html"),
        "unknownAddress: plugin:media.paged.web/webFrame/u2: the frame's source part is missing"
    );
    assert_eq!(
        says("webFrame", "u4", "html"),
        "unknownAddress: plugin:media.paged.web/webFrame/u4: no web frame u4 in this document"
    );
}

#[test]
fn values_and_custom_properties_are_objects() {
    assert_eq!(says("templateVar", "doc.edition", "value"), "\"Spring\"");
    assert_eq!(says("templateVar", "doc.title", "writable"), "false");
    assert_eq!(says("templateVar", "data.city", "value"), "null");
    assert_eq!(says("templateVar", "data.city", "scope"), "\"data\"");
    assert_eq!(
        says("templateVar", "doc.edition", "usedBy"),
        r#"["plugin:media.paged.web/webFrame/u1"]"#
    );
    assert!(says("templateVar", "city", "value").starts_with("badAddress: "));
    assert_eq!(says("cssVar", "u1/--a", "value"), "\"1px\"");
    assert_eq!(says("cssVar", "u1/--a", "important"), "true");
    assert_eq!(says("cssVar", "u1/--a", "declarations"), "2");
    assert_eq!(says("cssVar", "u1/--b", "context"), "\"@media print > p\"");
    assert_eq!(says("cssVar", "u1/--c", "value"), "absent");
    assert!(says("cssVar", "u4/--a", "value").ends_with("no web frame u4"));
    assert!(says("cssVar", "u1", "value").starts_with("badAddress: "));
}

#[test]
fn a_kind_lists_its_objects() {
    let ids = |kind: &str, within: Option<&str>| list(&doc(), kind, within);
    assert_eq!(ids("webFrame", None), ["u1", "u2"]);
    assert_eq!(ids("webFrame", Some("rectangle:u1")), ["u1"]);
    assert!(ids("webFrame", Some("frame:u4")).is_empty());
    assert_eq!(
        ids("templateVar", None),
        ["doc.edition", "doc.pages", "doc.title"]
    );
    assert_eq!(ids("cssVar", None), ["u1/--a", "u1/--b"]);
    let at = address("webFrame", "u1");
    assert_eq!(ids("cssVar", Some(&at)).len(), 2);
    assert!(ids("cssVar", Some("frame:u2")).is_empty());
    assert_eq!(host_of("cssVar", "u1/--a").as_deref(), Some("frame:u1"));
}

fn planned(ops: &str) -> Json {
    answer("objectPlan", &[doc().0, json(ops)]).expect("a plan")
}

#[test]
fn a_batch_composes_the_writes_of_one_frame() {
    let out = planned(
        r#"[{"op":"set","address":"plugin:media.paged.web/webFrame/u1","path":"css",
             "value":"p { --a: 3px }"},
            {"op":"set","address":"plugin:media.paged.web/cssVar/u1/--a","path":"value",
             "value":"4px"},
            {"op":"set","address":"plugin:media.paged.web/webFrame/u1","path":"vars",
             "value":null},
            {"op":"set","address":"plugin:media.paged.web/webFrame/u1","path":"flow",
             "value":[{"frame":"frame:u4","flow":""},{"frame":"oval:u3","flow":"side"}]},
            {"op":"set","address":"plugin:media.paged.web/templateVar/doc.edition",
             "path":"value","value":null},
            {"op":"set","address":"plugin:media.paged.web/templateVar/doc.year",
             "path":"value","value":"26"},
            {"op":"create","kind":"plugin:media.paged.web/webFrame","within":"page:p2",
             "props":{"html":"<p>new</p>"}},
            {"op":"delete","address":"plugin:media.paged.web/webFrame/u2"}]"#,
    );
    assert_eq!(
        out.get("sources").map(Json::to_string).as_deref(),
        Some(
            r#"[{"item":{"kind":"rectangle","id":"u1"},"source":{"html":"<p>{{doc.title}} {{doc.edition}}</div>","css":"p { --a: 4px }","options":{"media":"screen","overflow":"thread"},"flow":{"recipients":[{"kind":"polygon","id":"u4"},{"kind":"oval","id":"u3","flow":"side"}]}}}]"#
        )
    );
    assert_eq!(
        out.get("values").map(Json::to_string).as_deref(),
        Some(r#"{"year":"26"}"#)
    );
    let made = out.get("frames").map(Json::to_string).unwrap_or_default();
    assert!(
        made.starts_with(r#"[{"page":"p2","bounds":[60,60,240,300],"source":{"html":"<p>new</p>""#)
    );
    assert!(made.ends_with(r#"{"gone":{"kind":"textFrame","id":"u2"}}]"#));
}

#[test]
fn a_write_that_cannot_be_says_why() {
    for (op, want) in [
        (
            r#"{"op":"set","address":"plugin:media.paged.web/webFrame/u1","path":"flow",
                "value":[{"frame":"frame:u1","flow":""}]}"#,
            "flow: a web frame cannot thread into itself",
        ),
        (
            r#"{"op":"set","address":"plugin:media.paged.web/webFrame/u1","path":"flow",
                "value":[{"frame":"frame:u9","flow":""}]}"#,
            "flow: frame:u9 is not a page item of this document",
        ),
        (
            r#"{"op":"set","address":"plugin:media.paged.web/webFrame/u2","path":"css","value":""}"#,
            "plugin:media.paged.web/webFrame/u2: the frame's source part is missing",
        ),
        (
            r#"{"op":"set","address":"plugin:media.paged.web/cssVar/u1/--a","path":"value",
                "value":"a;b"}"#,
            "--a: a value may not contain \";\"",
        ),
        (
            r#"{"op":"set","address":"plugin:media.paged.web/templateVar/data.city",
                "path":"value","value":"x"}"#,
            "data.city comes from a dataset provider's first record; set it at the source",
        ),
        (
            r#"{"op":"set","address":"plugin:media.paged.web/templateVar/doc.title",
                "path":"value","value":"x"}"#,
            "doc.title is read from the document",
        ),
        (
            r#"{"op":"set","address":"plugin:media.paged.web/templateVar/doc.1",
                "path":"value","value":"x"}"#,
            "\"1\" is not a document value key",
        ),
        (
            r#"{"op":"create","kind":"plugin:media.paged.web/webFrame","within":"page:p9"}"#,
            "create webFrame: page:p9 names no page",
        ),
        (
            r#"{"op":"create","kind":"plugin:media.paged.web/cssVar"}"#,
            "create cssVar: only web frames are created",
        ),
        (
            r#"{"op":"delete","address":"plugin:media.paged.web/cssVar/u1/--a"}"#,
            "plugin:media.paged.web/cssVar/u1/--a: only a web frame can be deleted",
        ),
        (
            r#"{"op":"invoke","id":"x"}"#,
            "invoke cannot share a batch with writes",
        ),
    ] {
        let out = planned(&format!("[{op}]"));
        let said = out.get("rejected").and_then(Json::as_str);
        assert_eq!(said, Some(want), "{op}");
    }
}

fn ran(name: &str, args: &str) -> String {
    let call = [doc().0, Json::Str(name.into()), json(args)];
    let out = answer("objectCommand", &call).expect("an answer");
    match out.get("code").and_then(Json::as_str) {
        Some(code) => format!(
            "{code}: {}",
            out.get("reason").and_then(Json::as_str).unwrap_or("")
        ),
        None => out.to_string(),
    }
}

#[test]
fn a_command_says_what_the_host_does() {
    let blank = ran(
        "insertWebFrame",
        r#"{"page":"page:#1","bounds":[1,2,3,4],"html":"","css":""}"#,
    );
    assert!(blank.starts_with(r#"{"step":{"do":"insert","page":"p1","bounds":[1,2,3,4]"#));
    assert!(blank.contains("Web frame</h1>") && blank.ends_with(r#""answer":{}}"#));
    let page = ran(
        "importHtml",
        r#"{"page":"page:#1","bounds":[1,2,3,4],
            "html":"<style>p{}</style><body><p onclick='x'>a</p></body>"}"#,
    );
    assert!(page.contains(r#""html":"<p>a</p>","css":"p{}""#), "{page}");
    assert!(page.contains("event-handler attribute"), "{page}");
    assert_eq!(
        ran("importHtml", r#"{"page":"page:#7","bounds":[],"html":""}"#),
        "invalidValue: page:#7 is not a page of this document"
    );
    let made = ran("makeWebFrame", r#"{"frame":"oval:u3","template":"card"}"#);
    assert!(made.contains("Card title"), "{made}");
    assert!(made.ends_with(r#""answer":{"webFrame":"plugin:media.paged.web/webFrame/u3"}}"#));
    assert_eq!(
        ran("makeWebFrame", r#"{"frame":"frame:u1"}"#),
        "invalidValue: frame:u1 is a web frame already"
    );
    assert_eq!(
        ran("renderWebFrame", r#"{"frame":"frame:u3"}"#),
        "invalidValue: frame:u3 is not a web frame"
    );
    assert_eq!(
        ran("bakeWebFrame", r#"{"frame":"frame:u1"}"#),
        r#"{"step":{"do":"bake","item":{"kind":"rectangle","id":"u1"},"chain":[{"kind":"oval","id":"u3"}]},"answer":{}}"#
    );
}

#[test]
fn a_chain_is_edited_once_per_frame() {
    let threaded = ran(
        "threadWebFlow",
        r#"{"frame":"frame:u1","targets":["frame:u3","polygon:u4","frame:u1"],"flow":""}"#,
    );
    assert!(
        threaded
            .contains(r#"{"kind":"oval","id":"u3","flow":"side"},{"kind":"polygon","id":"u4"}"#),
        "{threaded}"
    );
    assert!(threaded.ends_with(r#""answer":{"added":1}}"#), "{threaded}");
    let out = ran(
        "unthreadWebFlow",
        r#"{"frame":"plugin:media.paged.web/webFrame/u1","targets":["frame:u3"]}"#,
    );
    assert!(
        !out.contains("recipients") && out.ends_with(r#"{"removed":1}}"#),
        "{out}"
    );
    assert_eq!(
        ran(
            "unthreadWebFlow",
            r#"{"frame":"frame:u1","targets":["frame:u4"]}"#
        ),
        r#"{"step":{"do":"nothing"},"answer":{"removed":0}}"#
    );
    assert_eq!(
        ran(
            "threadWebFlow",
            r#"{"frame":"frame:u1","targets":["frame:u9"],"flow":""}"#
        ),
        "invalidValue: frame:u9 is not a page item"
    );
    assert!(
        ran("threadWebFlowNamed", r#"{"frame":"frame:u1","targets":[]}"#).starts_with("failed: ")
    );
}
