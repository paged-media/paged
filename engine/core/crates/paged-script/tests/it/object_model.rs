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

//! paged's object model in `paged.*` scripts (engine ADR 1322): references
//! that carry their document, collections, properties by the catalog's
//! paths, every-item operations, units and origins, methods, the members
//! the model adds; and `docs/reference/object-model.json`, its description.

use paged_canvas::{CanvasModel, CanvasOptions};
use paged_host_api::{DocumentHost, TestHost};
use paged_script::{execute_script, run_on_host, ScriptBudget, ScriptResult};

/// A test host whose sandbox holds `/in/<sample>.idml` for each sample.
fn host(samples: &[&str]) -> (TestHost, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("in")).unwrap();
    for name in samples {
        let sample = paged_gen::samples::build(name).unwrap();
        std::fs::write(
            dir.path().join("in").join(format!("{name}.idml")),
            paged_gen::write_idml(&sample).unwrap(),
        )
        .unwrap();
    }
    // Text is set in the face the command line bundles, so threads flow.
    let font = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../corpus/fonts/Inter.ttf"
    ))
    .expect("the bundled face");
    let options = CanvasOptions {
        fonts: vec![font],
        ..CanvasOptions::default()
    };
    let host = TestHost::with_options(dir.path(), options);
    (host, dir)
}

fn run(host: &mut TestHost, source: &str) -> ScriptResult {
    let clock = || 0.0;
    run_on_host(host, source, ScriptBudget::default(), &clock)
}

/// The run's lines, without the `[log] ` prefix; the run must not throw.
fn lines(host: &mut TestHost, source: &str) -> Vec<String> {
    let result = run(host, source);
    assert_eq!(result.error, None, "{source}\n{:?}", result.output);
    result
        .output
        .into_iter()
        .map(|l| l.trim_start_matches("[log] ").to_string())
        .collect()
}

#[test]
fn a_reference_carries_its_document() {
    let (mut host, _dir) = host(&["text-overset"]);
    let out = lines(
        &mut host,
        r#"
        const a = paged.create({ size: "200x100", pages: 2 });
        const fa = a.pages[0].insertTextFrame([10, 10, 50, 90]);
        const b = paged.create({ size: "300x300" });
        const fb = b.pages[0].insertTextFrame([10, 10, 50, 90]);
        // b is active: a's frame still reads and writes a.
        console.log(paged.activeDocument() === b, fa.document === a, fb.document === b);
        fa.frameBounds = [20, 20, 60, 100];
        console.log(JSON.stringify(fa.frameBounds), JSON.stringify(fb.frameBounds));
        console.log(a.frames.length, b.frames.length, a.pages.length, b.pages.length);
        fa.delete();
        console.log(fa.isValid, fb.isValid, a.frames.length);
        b.close();
        console.log(fb.isValid);
        "#,
    );
    assert_eq!(
        out,
        [
            "true true true",
            "[20,20,60,100] [10,10,50,90]",
            "1 1 2 1",
            "false true 0",
            "false"
        ]
    );
}

#[test]
fn collections_list_index_name_id_filter_and_iterate() {
    let (mut host, _dir) = host(&["text-overset"]);
    let out = lines(
        &mut host,
        r#"
        const d = paged.open("/in/text-overset.idml");
        const pages = d.pages;
        console.log(pages.length, pages[1].address === pages.item(1).address, pages[5]);
        console.log(d.spreads.length, d.spreads[0].pages.length, d.stories.length);
        const thread = d.stories.toArray().find(s => s.frames.length === 2);
        const head = thread.frames[0];
        console.log(thread.frames.length, head.story.address === thread.address);
        console.log(d.pages[0].frames.length > 0, head.page.kind, head.page.spread.kind);
        console.log(d.frames.itemById(head.address.slice(head.address.indexOf(":") + 1)).address === head.address);
        head.label = "chain head";
        console.log(d.frames.where("[label.Label='chain head']").length, d.frames.where(f => f.label === "chain head").length);
        let n = 0; for (const p of d.pages) n++;
        console.log(n, d.pages.map(p => p.kind).join(","), d.layers.length > 0, d.swatches.length > 0);
        console.log(thread.paragraphs.length, thread.paragraphs[0].kind, typeof thread.paragraphs[0].content);
        "#,
    );
    assert_eq!(
        out,
        [
            "2 true undefined",
            "2 1 4",
            "2 true",
            "true page spread",
            "true",
            "1 1",
            "2 page,page false true",
            "10 paragraph string"
        ]
    );
}

#[test]
fn properties_read_and_write_by_the_catalog_s_paths() {
    let (mut host, _dir) = host(&[]);
    let out = lines(
        &mut host,
        r#"
        const d = paged.create({ size: "200x200" });
        const f = d.pages[0].insertFrame([10, 10, 60, 60]);
        f.frameStrokeWeight = 3;
        console.log(f.frameStrokeWeight, f.get("frameStrokeWeight"), f.nosuch);
        f.properties = { frameStrokeWeight: 2, frameOpacity: 50 };
        const all = f.properties;
        console.log(all.frameStrokeWeight, all.frameOpacity, "frameBounds" in all);
        try { f.overflows = true } catch (e) { console.log(e.message) }
        try { f.nosuch = 1 } catch (e) { console.log(e.message) }
        try { f.frameOpacity = "lots" } catch (e) { console.log(e.code) }
        console.log(f.frameOpacity);
        "#,
    );
    assert_eq!(
        out,
        [
            "3 3 undefined",
            "2 50 true",
            "frame.overflows is read-only",
            "frame has no property nosuch",
            "invalidValue",
            "50"
        ]
    );
}

#[test]
fn every_item_reads_an_array_and_writes_every_item_as_one_step() {
    let (mut host, _dir) = host(&[]);
    let out = lines(
        &mut host,
        r#"
        const d = paged.create({ size: "300x300" });
        const p = d.pages[0];
        for (const y of [10, 60, 110]) p.insertFrame([y, 10, y + 40, 100]);
        d.save("/out/before.paged");
        d.frames.everyItem().frameStrokeWeight = 4;
        console.log(JSON.stringify(d.frames.everyItem().frameStrokeWeight));
        d.frames.everyItem().properties = { frameOpacity: 25 };
        console.log(JSON.stringify(d.frames.everyItem().frameOpacity));
        console.log(JSON.stringify(d.frames.everyItem().kind));
        // A refused value leaves every item as it was.
        try { d.frames.everyItem().frameOpacity = "lots" } catch (e) { console.log(e.code) }
        console.log(JSON.stringify(d.frames.everyItem().frameOpacity));
        // No items: a read and a method answer an empty array.
        const none = d.frames.where("[label.Label='none']").everyItem();
        console.log(JSON.stringify([none.get("frameOpacity", { units: "mm" }), none.delete(), none.label]));
        "#,
    );
    assert_eq!(
        out,
        [
            "[4,4,4]",
            "[25,25,25]",
            "[\"frame\",\"frame\",\"frame\"]",
            "invalidValue",
            "[25,25,25]",
            "[[],[],[]]"
        ]
    );
    // The run is one undo step: the three frames and both writes undo
    // together.
    let doc = host.documents()[0];
    let model = host.model(doc).unwrap();
    model.undo().expect("one step");
    assert_eq!(model.undo().map(|_| ()), None, "nothing before the run");
}

#[test]
fn values_come_in_the_script_s_units_and_origin() {
    let (mut host, _dir) = host(&[]);
    let out = lines(
        &mut host,
        r#"
        const d = paged.create({ size: "200x100", pages: 3, facing: true });
        const left = d.pages[1];
        const f = left.insertTextFrame([10, 20, 50, 80]);
        // A left-hand page: the spread starts at its left edge, the spine
        // is its right edge.
        console.log(JSON.stringify(f.frameBounds), JSON.stringify(f.get("frameBounds", { origin: "spread" })), JSON.stringify(f.get("frameBounds", { origin: "spine" })));
        paged.units = "in";
        console.log(JSON.stringify(f.get("frameBounds").map(n => Math.round(n * 1000) / 1000)));
        paged.units = "mm";
        f.frameBounds = [10, 10, 20, 30];
        paged.units = "pt";
        console.log(JSON.stringify(f.frameBounds.map(n => Math.round(n * 100) / 100)));
        f.frameStrokeWeight = 12;
        console.log(f.get("frameStrokeWeight", { units: "pc" }), Math.round(f.get("frameBounds", { units: "px", dpi: 144 })[0] * 100) / 100);
        paged.origin = "spine";
        const g = left.insertFrame([0, -200, 10, -190]);
        console.log(JSON.stringify(g.frameBounds), JSON.stringify(g.get("frameBounds", { origin: "page" })));
        paged.origin = "page";
        try { paged.origin = "pasteboard" } catch (e) { console.log(e.message) }
        console.log(paged.units, paged.origin, paged.dpi);
        "#,
    );
    assert_eq!(
        out,
        [
            "[10,20,50,80] [10,20,50,80] [10,-180,50,-120]",
            "[0.139,0.278,0.694,1.111]",
            "[28.35,28.35,56.69,85.04]",
            "1 56.69",
            "[0,-200,10,-190] [0,0,10,10]",
            "origin: one of page, spread, spine, ruler, not pasteboard",
            "pt page 72"
        ]
    );
}

#[test]
fn methods_call_the_paged_functions() {
    let (mut host, _dir) = host(&[]);
    let out = lines(
        &mut host,
        r#"
        const d = paged.create({ size: "300x300" });
        const p = d.pages[0];
        const f = p.insertTextFrame([10, 10, 100, 200]);
        const s = f.story;
        s.insertText(0, "One\nTwo");
        console.log(s.content, s.paragraphs.length, s.paragraphs[1].content);
        const copies = f.duplicate(5, 5);
        console.log(copies.length, copies[0].kind, d.frames.length);
        copies[0].delete();
        const q = d.insertPage();
        console.log(q.kind, d.pages.length, q.duplicate().kind, d.pages.length);
        d.undo();
        console.log(d.pages.length);
        console.log(typeof f.inspect().entries);
        "#,
    );
    assert_eq!(
        out,
        [
            "One\nTwo 2 Two",
            "1 frame 2",
            "page 2 page 3",
            "2",
            "object"
        ]
    );
}

#[test]
fn the_model_s_own_members_a_thread_overflow_a_label() {
    let (mut host, dir) = host(&["text-overset"]);
    let out = lines(
        &mut host,
        r#"
        const d = paged.open("/in/text-overset.idml");
        const thread = d.stories.toArray().find(s => s.frames.length === 2);
        const [a, b] = thread.frames.toArray();
        console.log(a.overflows, b.overflows, thread.overset);
        // The thread's frames hold its text in order, no character twice.
        const story = thread.content.replace(/\n/g, "");
        const held = (a.frameText + b.frameText).replace(/\n/g, "");
        console.log(story.startsWith(held), held.length < story.length, a.frameText.length > 0);
        console.log(d.pages[1].name, d.pages[0].spread.address === d.spreads[0].address);
        a.label = "plain text, no JSON";
        console.log(a.label, a.get("labels[Label]"));
        try { a.set("labels[Label]", "x") } catch (e) { console.log(e.message.indexOf("`label`") > 0) }
        d.save("/out/labelled.idml");
        d.close();
        const again = paged.open("/out/labelled.idml");
        console.log(again.frames.where("[label.Label='plain text, no JSON']").length);
        "#,
    );
    assert_eq!(
        out,
        [
            "false true true",
            "true true true",
            "overset · threaded-chain true",
            "plain text, no JSON plain text, no JSON",
            "true",
            "1"
        ]
    );
    drop(dir);
}

/// A reference leaves a run as its JSON (a host, a plug-in, a label keeps
/// it) and `paged.object` makes it the object again in a later run: it
/// names its document, and reads nothing once the document is closed.
#[test]
fn a_reference_crosses_runs_as_its_json() {
    let (mut host, _dir) = host(&[]);
    let made = lines(
        &mut host,
        r#"
        const a = paged.create({ size: "200x100" });
        const b = paged.create({ size: "300x300" });
        const f = a.pages[0].insertTextFrame([10, 10, 50, 90]);
        console.log(JSON.stringify(f));
        console.log(JSON.stringify(b));
        "#,
    );
    let (frame, doc_b) = (&made[0], &made[1]);
    let out = lines(
        &mut host,
        &format!(
            r#"
            const f = paged.object({frame});
            // b is active; the frame still reads and writes its own document.
            console.log(f.kind, f.isValid, JSON.stringify(f.frameBounds), f.document !== paged.activeDocument());
            paged.units = "in";
            f.frameBounds = [1, 1, 2, 2];
            console.log(paged.object({doc_b}).pages.length, f.document.frames.length);
            "#
        ),
    );
    assert_eq!(out, ["frame true [10,10,50,90] true", "1 1"]);
    let out = lines(
        &mut host,
        &format!(
            r#"
            const f = paged.object({frame});
            console.log(JSON.stringify(f.frameBounds));
            f.document.close();
            console.log(f.isValid, paged.object({frame}).isValid, paged.object({frame}).document.isValid);
            "#
        ),
    );
    assert_eq!(out, ["[72,72,144,144]", "false false false"]);
}

/// Inside one document a reference's JSON is the object again too: a
/// write through it is the item's, a deleted item says so, and anything
/// that is not an object's JSON is refused.
#[test]
fn inside_one_document_a_reference_s_json_is_the_object_again() {
    let mut m = CanvasModel::new_blank("om", 612.0, 792.0, CanvasOptions::default()).unwrap();
    let mut run = |src: &str| {
        let r = execute_script(&mut m, src);
        (r.error, r.output)
    };
    let (error, out) = run(
        "console.log(JSON.stringify(paged.activeDocument().pages[0].insertTextFrame([72, 72, 200, 300])))",
    );
    assert_eq!(error, None);
    let json = out[0].trim_start_matches("[log] ").to_string();
    assert!(
        json.starts_with("{\"document\":0,\"address\":\"textFrame:"),
        "{json}"
    );
    let (error, out) = run(&format!(
        r#"
        const f = paged.object({json});
        f.label = "kept";
        const p = paged.activeDocument().pages[0];
        console.log(f.kind, f.address === {json}.address, f.isValid, paged.activeDocument().frames[0].label);
        console.log(paged.object({{ document: 0 }}) === paged.activeDocument(),
          paged.object({{ document: 0, address: p.address, kind: "page" }}).kind);
        f.delete();
        console.log(f.isValid, paged.object({json}).isValid);
        for (const bad of ["textFrame:u1", {{ address: "doc" }}, {{ document: 0, address: 3 }}]) {{
          try {{ paged.object(bad) }} catch (e) {{ console.log(e.name, e.message.includes("toJSON")) }}
        }}
        "#
    ));
    assert_eq!(error, None, "{out:?}");
    assert_eq!(
        out,
        [
            "[log] frame true true kept",
            "[log] true page",
            "[log] false false",
            "[log] TypeError true",
            "[log] TypeError true",
            "[log] TypeError true"
        ]
    );
}

/// Inside one document (the editor's scripts) the model works on that
/// document; what needs a host says so.
#[test]
fn inside_one_document_the_model_is_that_document() {
    let mut m = CanvasModel::new_blank("om", 612.0, 792.0, CanvasOptions::default()).unwrap();
    let r = execute_script(
        &mut m,
        r#"
        const d = paged.activeDocument();
        const f = d.pages[0].insertTextFrame([72, 72, 200, 300]);
        f.label = "x";
        console.log(d.handle, d.pages.length, d.frames.length, f.label, paged.documents().length);
        try { d.save("/x.paged") } catch (e) { console.log(e.code) }
        "#,
    );
    assert_eq!(r.error, None, "{:?}", r.output);
    assert_eq!(r.output, ["[log] 0 1 1 x 1", "[log] noDocumentHost"]);
}

/// The description is generated from the catalog; the committed file is
/// what plugin-sdk and the InDesign adapter read.
#[test]
fn the_object_model_description_is_current() {
    let generated =
        serde_json::to_string_pretty(&paged_script::object_model::description()).unwrap();
    let committed = include_str!("../../../../docs/reference/object-model.json");
    assert_eq!(
        committed.trim_end(),
        generated.trim_end(),
        "docs/reference/object-model.json is stale — regenerate: cargo run -p paged-script \
         --example emit-object-model > docs/reference/object-model.json"
    );
}

/// Every collection's source, method's function and reference's kind is
/// real: a function the catalog lists, a kind the model has.
#[test]
fn the_model_names_only_what_exists() {
    let catalog = paged_script::api_catalog();
    let functions: Vec<&str> = catalog.host_functions.iter().map(|f| f.name).collect();
    let kinds = paged_script::object_model::kinds();
    let names: Vec<&str> = kinds.iter().map(|k| k.name).collect();
    for k in &kinds {
        assert!(
            catalog.object_schemas.contains_key(k.schema),
            "{}: no catalog object kind {}",
            k.name,
            k.schema
        );
        for c in k.collections {
            assert!(
                names.contains(&c.of),
                "{}.{}: no kind {}",
                k.name,
                c.name,
                c.of
            );
            if let paged_script::object_model::Source::Function { name } = c.source {
                assert!(functions.contains(&name), "{}.{}: {name}", k.name, c.name);
            }
        }
        for m in k.methods {
            assert!(
                functions.contains(&m.calls),
                "{}.{}: {}",
                k.name,
                m.name,
                m.calls
            );
        }
    }
    for (_, kind, _) in paged_script::object_model::REFERENCES {
        assert!(
            names.contains(kind) || catalog.object_schemas.contains_key(*kind),
            "{kind}"
        );
    }
}

/// A host whose sandbox holds the InDesign scripting conformance template
/// at `/basic.idml`: two A4 pages, each placed on its spread by an
/// ItemTransform, its frames by theirs (engine ADR 1327).
fn template_host() -> (TestHost, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    std::fs::copy(
        concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../corpus/ids-scripts/templates/basic.idml"
        ),
        dir.path().join("basic.idml"),
    )
    .expect("the template");
    let host = TestHost::with_options(dir.path(), CanvasOptions::default());
    (host, dir)
}

#[test]
fn positions_go_through_the_item_s_transform() {
    let (mut host, _dir) = template_host();
    let out = lines(
        &mut host,
        r#"
        const d = paged.open("/basic.idml");
        const r = (b) => JSON.stringify(b.map((n) => Math.round(n * 1000) / 1000));
        const head = d.frames.toArray().find((f) => f.label === "headline");
        // Stored in the frame's own coordinates, placed by its transform.
        console.log(r(head.frameBounds), r(head.get("frameBounds", { origin: "spread" })));
        console.log(r(d.pages[0].pageBounds), r(d.pages[1].get("pageBounds", { origin: "spread" })));
        head.frameBounds = [100, 100, 200, 300];
        console.log(r(head.frameBounds), r(head.get("frameBounds", { units: "mm" })));
        // The document's rulers: its ruler origin (the page's here),
        // moved by its zero point.
        d.documentZeroPoint = [10, 20];
        head.set("frameBounds", [80, 90, 100, 190], { origin: "ruler" });
        console.log(r(head.frameBounds), r(head.get("frameBounds", { origin: "ruler" })));
        "#,
    );
    assert_eq!(
        out,
        [
            "[72,72,120,523.276] [72,72,120,523.276]",
            "[0,0,841.89,595.276] [0,0,841.89,595.276]",
            "[100,100,200,300] [35.278,35.278,70.556,105.833]",
            "[100,100,120,200] [80,90,100,190]"
        ]
    );
}

#[test]
fn every_paragraph_of_a_style_range_is_one() {
    let (mut host, _dir) = template_host();
    let out = lines(
        &mut host,
        r#"
        const d = paged.open("/basic.idml");
        // IDML keeps both paragraphs of the body in one style range.
        const s = d.stories.toArray().find((x) => x.content.indexOf("\n") > 0);
        console.log(s.paragraphs.map((p) => p.address.replace(/^.*@/, "") + "=" + p.content).join(" | "));
        s.paragraphs[1].content = "Two";
        console.log(JSON.stringify(s.content), s.paragraphs.length);
        "#,
    );
    assert_eq!(
        out,
        [
            "0..28=First paragraph of the body. | 29..58=Second paragraph of the body.",
            "\"First paragraph of the body.\\nTwo\" 2"
        ]
    );
}
