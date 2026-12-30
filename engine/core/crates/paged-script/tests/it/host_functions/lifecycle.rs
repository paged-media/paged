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

//! The document lifecycle (engine ADR 1323): `paged.open`, `paged.create`,
//! the documents, saving, closing and exporting, on a document host (the
//! test host here; `paged-host`'s `App` in its own tests), and what each
//! says inside one document.

use paged_host_api::{DocumentHost, TestHost};
use paged_script::{run_on_host, ScriptBudget, ScriptResult};

use super::*;

/// A test host whose sandbox holds `/in/a.idml`, and a run on it.
fn on_host(source: &str) -> (ScriptResult, TestHost, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("in")).unwrap();
    let sample = paged_gen::samples::build("text").unwrap();
    std::fs::write(
        dir.path().join("in/a.idml"),
        paged_gen::write_idml(&sample).unwrap(),
    )
    .unwrap();
    let mut host = TestHost::new(dir.path());
    let clock = || 0.0;
    let result = run_on_host(&mut host, source, ScriptBudget::default(), &clock);
    (result, host, dir)
}

fn output(source: &str) -> Vec<String> {
    let (result, ..) = on_host(source);
    assert_eq!(result.error, None, "{source}: {:?}", result.output);
    result.output
}

/// Inside one document, what needs a host throws `noDocumentHost`.
fn needs_a_host(call: &str) {
    let mut m = blank();
    let e = err(&mut m, call);
    assert!(e.contains("noDocumentHost"), "{call}: {e}");
}

#[test]
fn open() {
    covers!("script:paged.open");
    let out = output(
        r#"const d = paged.open("/in/a.idml");
           console.log(d.name, d.path, d.modified, paged.activeDocument() === d);
           try { paged.open("/in/none.idml") } catch (e) { console.log(e.code) }
           try { paged.open("/in/a.idml", { colour: 1 }) } catch (e) { console.log(e.code) }
           const c = paged.open("in/a.idml", { copy: true });
           console.log(c.name, c.path, paged.documents().length);"#,
    );
    assert_eq!(
        out,
        [
            "[log] a.idml /in/a.idml false true",
            "[log] notFound",
            "[log] invalidOptions",
            "[log] Untitled-1 null 2"
        ]
    );
    needs_a_host(r#"paged.open("/in/a.idml")"#);
}

#[test]
fn create() {
    covers!("script:paged.create");
    let out = output(
        r#"const d = paged.create({ size: "a5", pages: 3, facing: true });
           console.log(d.name, d.pageCount, paged.activeDocument() === d);
           try { paged.create({ size: "huge" }) } catch (e) { console.log(e.code) }"#,
    );
    assert_eq!(out, ["[log] Untitled-1 3 true", "[log] invalid"]);
    needs_a_host("paged.create()");
}

#[test]
fn documents() {
    covers!("script:paged.documents");
    let out = output(
        r#"console.log(paged.documents().length);
           const a = paged.open("/in/a.idml"), b = paged.create();
           console.log(paged.documents().map(d => d.handle).join(","), paged.documents()[0] === a);"#,
    );
    assert_eq!(out, ["[log] 0", "[log] 1,2 true"]);
    let mut m = blank();
    assert_eq!(ok(&mut m, "paged.documents().map(d => d.handle)"), "[0]");
}

#[test]
fn active_document() {
    covers!("script:paged.activeDocument");
    let out = output(
        r#"console.log(paged.activeDocument());
           const a = paged.open("/in/a.idml");
           const b = paged.create();
           console.log(paged.activeDocument() === b);
           b.close();
           console.log(paged.activeDocument());"#,
    );
    assert_eq!(out, ["[log] null", "[log] true", "[log] null"]);
    let mut m = blank();
    assert_eq!(ok(&mut m, "paged.activeDocument().handle"), "0");
}

#[test]
fn activate_document() {
    covers!("script:paged.activateDocument");
    let out = output(
        r#"const a = paged.open("/in/a.idml"), b = paged.create();
           a.activate();
           console.log(paged.activeDocument() === a, paged.pages().length > 2);
           try { paged.activateDocument(99) } catch (e) { console.log(e.code) }"#,
    );
    assert_eq!(out, ["[log] true true", "[log] notFound"]);
    needs_a_host("paged.activateDocument(0)");
}

#[test]
fn select_document() {
    covers!("script:paged.selectDocument");
    let out = output(
        r#"const a = paged.open("/in/a.idml"), b = paged.create({ pages: 4 });
           const before = paged.selectDocument(a.handle);
           const pagesOfA = JSON.parse(paged.pages()).length;
           paged.selectDocument(before);
           const pagesOfB = JSON.parse(paged.pages()).length;
           console.log(before, pagesOfA, pagesOfB, a.within(() => JSON.parse(paged.pages()).length));"#,
    );
    assert_eq!(out, ["[log] null 19 4 19"]);
    let mut m = blank();
    assert_eq!(ok(&mut m, "paged.selectDocument(null)"), "null");
}

#[test]
fn document_info() {
    covers!("script:paged.documentInfo");
    let out = output(
        r#"const a = paged.open("/in/a.idml");
           const i = paged.documentInfo(a.handle);
           console.log(i.name, i.path, i.modified, i.pages);
           paged.insertPage();
           console.log(paged.documentInfo().modified);"#,
    );
    assert_eq!(out, ["[log] a.idml /in/a.idml false 19", "[log] true"]);
    let mut m = blank();
    assert_eq!(ok(&mut m, "paged.documentInfo(0).pages"), "1");
}

#[test]
fn save_document() {
    covers!("script:paged.saveDocument");
    let (result, host, dir) = on_host(
        r#"const a = paged.open("/in/a.idml");
           paged.insertPage();
           console.log(a.saveCopy("/out/copy.paged"), a.modified, a.path);
           console.log(a.save("/out/a.idml"), a.modified, a.path);
           const n = paged.create();
           try { n.save() } catch (e) { console.log(e.code) }"#,
    );
    assert_eq!(result.error, None);
    assert_eq!(
        result.output,
        [
            "[log] /out/copy.paged true /in/a.idml",
            "[log] /out/a.idml false /out/a.idml",
            "[log] invalid"
        ]
    );
    assert!(dir.path().join("out/copy.paged").is_file());
    assert!(dir.path().join("out/a.idml").is_file());
    drop(host);
    needs_a_host(r#"paged.saveDocument(0, "/x.paged")"#);
}

#[test]
fn close_document() {
    covers!("script:paged.closeDocument");
    let (result, host, dir) = on_host(
        r#"const a = paged.open("/in/a.idml");
           a.save("/out/a.paged");
           paged.insertPage();
           a.close({ save: true });
           console.log(paged.documents().length, a.isValid);
           const b = paged.open("/out/a.paged");
           console.log(b.pageCount);
           b.close();"#,
    );
    assert_eq!(result.error, None, "{:?}", result.output);
    assert_eq!(result.output, ["[log] 0 false", "[log] 20"]);
    assert!(host.documents().is_empty());
    drop(dir);
    needs_a_host("paged.closeDocument(0)");
}

#[test]
fn export_document() {
    covers!("script:paged.exportDocument");
    let (result, _host, dir) = on_host(
        r#"const a = paged.open("/in/a.idml");
           for (const p of ["/out/a.pdf", "/out/a.idml", "/out/a.paged"]) {
             const r = a.export(p);
             console.log(r.files[0], r.bytes > 0);
           }
           try { a.export("/out/a.pdf", { profile: "nope" }) } catch (e) { console.log(e.code) }
           try { a.export("/out/a.idml", { tagged: true }) } catch (e) { console.log(e.code) }
           try { a.export("/out/a.odt") } catch (e) { console.log(e.code) }"#,
    );
    assert_eq!(result.error, None, "{:?}", result.output);
    assert_eq!(
        result.output,
        [
            "[log] /out/a.pdf true",
            "[log] /out/a.idml true",
            "[log] /out/a.paged true",
            "[log] notFound",
            "[log] invalidOptions",
            "[log] invalidPath"
        ]
    );
    assert!(std::fs::read(dir.path().join("out/a.pdf"))
        .unwrap()
        .starts_with(b"%PDF"));
    needs_a_host(r#"paged.exportDocument(0, "/a.pdf")"#);
}

/// The test host renders, packages, places and fills nothing: the call
/// reaches it and it says so (`paged-host`'s `App` does them, in its own
/// tests).
#[test]
fn render_document() {
    covers!("script:paged.renderDocument");
    let out = output(
        r#"const a = paged.open("/in/a.idml");
           try { a.render("/out/p.png", { dpi: 72 }) } catch (e) { console.log(e.code) }
           try { a.render("/out/p.png", { dpx: 72 }) } catch (e) { console.log(e.code) }"#,
    );
    assert_eq!(out, ["[log] unsupported", "[log] invalidOptions"]);
    needs_a_host(r#"paged.renderDocument(0, "/p.png")"#);
}

#[test]
fn package_document() {
    covers!("script:paged.packageDocument");
    let out = output(
        r#"const a = paged.open("/in/a.idml");
           try { a.package("/out/pkg", { noPaged: true }) } catch (e) { console.log(e.code) }
           try { a.package("/out/pkg", { paged: false }) } catch (e) { console.log(e.code) }"#,
    );
    assert_eq!(out, ["[log] unsupported", "[log] invalidOptions"]);
    needs_a_host(r#"paged.packageDocument(0, "/pkg")"#);
}

#[test]
fn place_file() {
    covers!("script:paged.placeFile");
    let out = output(
        r#"paged.open("/in/a.idml");
           try { paged.placeFile("rectangle:u1", "/in/p.png", { fit: "FillProportionally" }) }
           catch (e) { console.log(e.code) }
           try { paged.placeFile("rectangle:u1", "/in/p.png", { fitting: 1 }) }
           catch (e) { console.log(e.code) }"#,
    );
    // The test host places a picture (engine ADR 1341); this one is not
    // in its sandbox.
    assert_eq!(out, ["[log] notFound", "[log] invalidOptions"]);
    needs_a_host(r#"paged.placeFile("rectangle:u1", "/p.png")"#);
}

#[test]
fn bake_web_frame() {
    covers!("script:paged.bakeWebFrame");
    // The test host lays no HTML out; the command line's conformance test
    // bakes with the real one (engine ADR 1545).
    let out = output(
        r#"paged.open("/in/a.idml");
           try { paged.bakeWebFrame("rectangle:u1") } catch (e) { console.log(e.code) }"#,
    );
    assert_eq!(out, ["[log] unsupported"]);
    needs_a_host(r#"paged.bakeWebFrame("rectangle:u1")"#);
}

#[test]
fn fill_template() {
    covers!("script:paged.fillTemplate");
    let out = output(
        r#"const a = paged.open("/in/a.idml");
           try { a.fillTemplate({ headline: "x" }) } catch (e) { console.log(e.code) }
           try { a.fillTemplate(7) } catch (e) { console.log(e.code) }"#,
    );
    assert_eq!(out, ["[log] unsupported", "[log] invalidValues"]);
    needs_a_host(r#"paged.fillTemplate({ headline: "x" })"#);
}

#[test]
fn data_merge() {
    covers!("script:paged.dataMerge");
    // Inside one document: records given whole merge on its model, one
    // record per page, the template page holding the first.
    let (mut m, ..) = with_story("Name: <<name>>");
    let out = json_of(&ok(
        &mut m,
        r#"JSON.stringify(paged.dataMerge(
             { records: { fields: ["name"], rows: [["Ada"], ["Grace"], [null]] } },
             { records: "1-2" }))"#,
    ));
    assert_eq!(out["ok"], true);
    assert_eq!(out["pages"].as_array().map(Vec::len), Some(2));
    assert_eq!(out["records"][1]["number"], 2);
    let stories = ok(&mut m, "JSON.parse(paged.stories()).length");
    assert_eq!(last_line(&stories), "2", "one story per record");
    // A data source's path is read from the host's sandbox (every host
    // merges through `DocumentHost::data_merge`); a page with no <<field>>
    // merges nothing; an unknown option is refused.
    let e = err(
        &mut blank(),
        r#"paged.dataMerge({ records: { fields: ["a"], rows: [] } })"#,
    );
    assert!(e.contains("mergeFailed"), "{e}");
    let e = err(
        &mut m,
        r#"paged.dataMerge({ records: { fields: [] } }, { colour: 1 })"#,
    );
    assert!(e.contains("invalidOptions"), "{e}");
    let e = err(&mut m, r#"paged.dataMerge(7)"#);
    assert!(e.contains("invalidValue"), "{e}");
    let out = output(
        r#"const a = paged.open("/in/a.idml");
           try { a.dataMerge("/in/data.csv") } catch (e) { console.log(e.code) }"#,
    );
    assert_eq!(out, ["[log] notFound"]);
}

/// paged.data's bindings are the host's (engine ADR 1350; `paged-host`'s
/// `App` answers them, `paged-cli`'s conformance tests compare them with
/// the commands); the test host has no data session, and inside one
/// document there is no host.
fn data_call(call: &str) -> Vec<String> {
    output(&format!(
        r#"const a = paged.open("/in/a.idml");
           try {{ {call} }} catch (e) {{ console.log(e.code) }}"#
    ))
}

#[test]
fn preflight() {
    covers!("script:paged.preflight");
    // On the model: inside one document too.
    let (mut m, ..) = with_story("Hello");
    let r = json_of(&ok(&mut m, "JSON.stringify(paged.preflight())"));
    assert_eq!(r["profile"], "basic");
    assert!(r["rules"].as_array().unwrap().len() >= 5);
    let e = err(&mut m, r#"paged.preflight({ profile: "press" })"#);
    assert!(e.contains("invalidValue"), "{e}");
    let e = err(&mut m, r#"paged.preflight({ profil: "basic" })"#);
    assert!(e.contains("invalidOptions"), "{e}");
}

/// Engine ADR 1388, inside one document: no clock, so the script says when.
#[test]
fn sign_off() {
    covers!("script:paged.signOff");
    let (mut m, ..) = with_story("Hello");
    let contract = |approval: &str| {
        format!(
            r#"paged.setDocumentMetadata("x-paged:contract",
                JSON.stringify({{ v: 1, data: {{ standard: "pdf17", approval: {approval} }} }}));"#
        )
    };
    let e = err(&mut m, r#"paged.signOff({ by: "Ada", at: 1 })"#);
    assert!(e.contains("no publication contract"), "{e}");
    ok(
        &mut m,
        &contract(r#"{ status: "draft", reviewers: [], secondPerson: true }"#),
    );
    let e = err(&mut m, r#"paged.signOff({ by: "Ada" })"#);
    assert!(e.contains("no clock"), "{e}");
    let sign = |m: &mut _, by: &str| {
        json_of(&ok(
            m,
            &format!(r#"JSON.stringify(paged.signOff({{ by: "{by}", at: 1797410714241 }}))"#),
        ))
    };
    assert_eq!(sign(&mut m, "Ada")["status"], "awaitingSecond");
    let r = sign(&mut m, "Ben");
    assert_eq!(r["status"], "approved");
    assert_eq!(r["signatures"][1]["verified"], false);
    assert_eq!(r["signatures"][1]["at"], 1_797_410_714_241_i64);
    let e = err(&mut m, r#"paged.signOff({ name: "Ada" })"#);
    assert!(e.contains("invalidOptions"), "{e}");
    // A plug-in's run does not sign: its host asks the person.
    let e = err(
        &mut m,
        r#"paged.runAs("com.example.plugin"); paged.signOff({ by: "Ada", at: 2 })"#,
    );
    assert!(e.contains("asks its host"), "{e}");
}

#[test]
fn export_snippet() {
    covers!("script:paged.exportSnippet");
    // On the model: inside one document the snippet's text comes back.
    let (mut m, _, frame, _) = with_story("Snippet text");
    let out = ok(&mut m, &format!("paged.exportSnippet([{frame:?}])"));
    assert!(out.contains("<?aid SnippetType=\"PageItem\"?>"), "{out}");
    assert!(out.contains("Snippet text"), "{out}");
    let e = err(&mut m, "paged.exportSnippet([\"page:1\"])");
    assert!(e.contains("invalidValue"), "{e}");
    let e = err(
        &mut m,
        &format!("paged.exportSnippet([{frame:?}], \"/x.idms\")"),
    );
    assert!(e.contains("noDocumentHost"), "{e}");
}

#[test]
fn place_snippet() {
    covers!("script:paged.placeSnippet");
    let (mut m, _, frame, _) = with_story("Snippet text");
    let out = ok(
        &mut m,
        &format!(
            "const s = paged.exportSnippet([{frame:?}]);
             JSON.stringify(paged.placeSnippet({{ snippet: s }}, {{ at: [10, 20] }}))"
        ),
    );
    let placed = json_of(&out);
    assert_eq!(
        placed["items"].as_array().map(Vec::len),
        Some(1),
        "{placed}"
    );
    let e = err(&mut m, "paged.placeSnippet({ snippet: \"<Document/>\" })");
    assert!(e.contains("refused"), "{e}");
    let e = err(
        &mut m,
        "paged.placeSnippet({ snippet: \"x\" }, { where: 1 })",
    );
    assert!(e.contains("invalidOptions"), "{e}");
}

#[test]
fn data_bindings() {
    covers!("script:paged.dataBindings");
    assert_eq!(data_call("a.dataBindings()"), ["[log] unsupported"]);
    needs_a_host("paged.dataBindings()");
}

#[test]
fn data_apply() {
    covers!("script:paged.dataApply");
    assert_eq!(
        data_call("a.dataApply({ record: 1 })"),
        ["[log] unsupported"]
    );
    assert_eq!(
        data_call("a.dataApply({ recrod: 1 })"),
        ["[log] invalidOptions"]
    );
    needs_a_host("paged.dataApply()");
}

#[test]
fn data_candidate() {
    covers!("script:paged.dataCandidate");
    assert_eq!(
        data_call("a.dataCandidate({ records: \"all\" })"),
        ["[log] unsupported"]
    );
    assert_eq!(
        data_call("a.dataCandidate({ recrods: \"all\" })"),
        ["[log] invalidOptions"]
    );
    needs_a_host("paged.dataCandidate()");
}

#[test]
fn data_publish() {
    covers!("script:paged.dataPublish");
    assert_eq!(
        data_call("a.dataPublish({ record: 0 })"),
        ["[log] unsupported"]
    );
    assert_eq!(
        data_call("a.dataPublish({ proff: \"p.json\" })"),
        ["[log] invalidOptions"]
    );
    needs_a_host("paged.dataPublish()");
}

#[test]
fn data_override() {
    covers!("script:paged.dataOverride");
    assert_eq!(
        data_call("a.dataOverride({ binding: \"t\", value: \"x\" })"),
        ["[log] unsupported"]
    );
    assert_eq!(
        data_call("a.dataOverride({ bindng: \"t\" })"),
        ["[log] invalidOptions"]
    );
    needs_a_host("paged.dataOverride({ binding: \"t\", clear: true })");
}

#[test]
fn data_compose() {
    covers!("script:paged.dataCompose");
    assert_eq!(
        data_call("a.dataCompose({ group: \"g\", query: \"q\" })"),
        ["[log] unsupported"]
    );
    assert_eq!(
        data_call("a.dataCompose({ grup: \"g\" })"),
        ["[log] invalidOptions"]
    );
    needs_a_host("paged.dataCompose({ group: \"g\", query: \"q\" })");
}

#[test]
fn data_batch() {
    covers!("script:paged.dataBatch");
    assert_eq!(data_call("paged.dataBatch({})"), ["[log] unsupported"]);
    needs_a_host("paged.dataBatch({})");
}

#[test]
fn export_profiles() {
    covers!("script:paged.exportProfiles");
    let out = output(
        r#"console.log(paged.exportProfiles("pdf").map(p => p.name).join(","));
           try { paged.exportProfiles("ink") } catch (e) { console.log(e.code) }"#,
    );
    assert_eq!(
        out,
        [
            "[log] standard,print,print-marks,print-coated,print-x1a,print-x3,press,proof,small,screen",
            "[log] invalidValue"
        ]
    );
    let mut m = blank();
    assert_eq!(ok(&mut m, "paged.exportProfiles('pdf').length"), "0");
}
