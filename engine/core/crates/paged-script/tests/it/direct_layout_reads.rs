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

//! The direct editor's reads and writes in a script (engine ADR 1389):
//! `paged.provenance`, `paged.styleImpact`, `paged.explain`,
//! `paged.clearProperty` and `paged.setTextDefaults` answer as the
//! editor's protocol messages do, on the same engine calls. On the price
//! list of `story_text_reads`: "Widget" (Name) and "12.00" (Price) in tf1,
//! "Gadget" (Name) in tf2, r1 in object style Box.

use paged_canvas::{CanvasModel, CanvasOptions};
use paged_script::execute_script;

use crate::story_text_reads::package;

fn run(src: &str) -> Vec<String> {
    // A face, so the text is set and a dry run has lines to move.
    let options = CanvasOptions {
        fonts: vec![include_bytes!("../../../../corpus/fonts/Inter.ttf").to_vec()],
        ..Default::default()
    };
    let mut model = CanvasModel::load("price-list", &package(), options).expect("load");
    let r = execute_script(&mut model, src);
    assert!(r.error.is_none(), "script error: {:?}", r.error);
    r.output
}

#[test]
fn provenance_answers_many_objects_by_path() {
    let out = run(r#"
        const one = JSON.parse(paged.provenance({ address: "storyRange:st1@0..6", paths: ["characterFontSize"] }));
        console.log(one.docId, one.items.length);
        const it = one.items[0];
        console.log(it.found, it.facts.length, it.facts[0].path, it.facts[0].source.kind);
        const many = JSON.parse(paged.provenance(["textFrame:tf1", "style:paragraph/Name", "swatch:Color/Black"]));
        console.log(many.items.map((i) => i.found).join(","));
        console.log(many.items[2].error ? "error" : "none");
        console.log(paged.provenance(42));
    "#);
    assert_eq!(
        out,
        [
            "[log] price-list 1",
            "[log] true 1 characterFontSize default",
            "[log] true,true,false",
            "[log] error",
            "[log] null",
        ]
    );
}

#[test]
fn style_impact_counts_uses_and_dry_runs_a_change() {
    let out = run(r#"
        const plain = JSON.parse(paged.styleImpact("style:paragraph/Name"));
        console.log(plain.found, plain.uses, plain.overridingUses, plain.pages.join(","));
        paged.set("storyRange:st2@0..6", "characterFontSize", 20);
        const size = JSON.parse(paged.styleImpact("style:paragraph/Name", { path: "characterFontSize", value: 30 }));
        console.log(size.uses, size.overridingUses, size.applied, size.changedPages.join(","), size.pageCountDelta);
        // A dry run: the document keeps Name's size.
        const name = JSON.parse(paged.provenance({ address: "style:paragraph/Name", paths: ["characterFontSize"] }));
        console.log(name.items[0].facts[0].source.kind);
        console.log(JSON.parse(paged.styleImpact("rectangle:r1")).found);
        console.log(paged.styleImpact());
    "#);
    assert_eq!(
        out,
        [
            "[log] true 2 0 0",
            "[log] 2 1 true 0 0",
            "[log] default",
            "[log] false",
            "[log] null",
        ]
    );
}

#[test]
fn explain_answers_items_stories_and_overset_lines() {
    let out = run(r#"
        const frame = JSON.parse(paged.explain("textFrame:tf1"));
        console.log(frame.item.kind, frame.flow.overset);
        const story = JSON.parse(paged.explain("story:st1"));
        console.log(story.text.paragraphStyle.chain[0].name);
        const overset = JSON.parse(paged.explain("textFrame:tf2", "overset"));
        console.log(overset.flow.oversetLines ?? "none");
        console.log(JSON.parse(paged.explain("textFrame:nope")).found, paged.explain("not an address"));
    "#);
    assert_eq!(
        out,
        [
            "[log] textFrame false",
            "[log] Name",
            "[log] none",
            "[log] false null",
        ]
    );
}

#[test]
fn clear_property_takes_a_local_value_off_in_one_undo_step() {
    let out = run(r#"
        const size = () => JSON.parse(paged.provenance({ address: "storyRange:st1@0..6", paths: ["characterFontSize"] })).items[0].facts[0];
        paged.set("storyRange:st1@0..6", "characterFontSize", 24);
        console.log(size().source.kind, size().value);
        console.log(paged.clearProperty("storyRange:st1@0..6", "characterFontSize"));
        console.log(size().source.kind);
        paged.undo();
        console.log(size().source.kind, size().value);
        console.log(paged.clearProperty("storyRange:st1@0..6", "paragraphHyphenation"));
        console.log(paged.clearProperty("nonsense", "characterFontSize"));
    "#);
    assert_eq!(out[0], "[log] character 24");
    assert_eq!(out[1], "[log] true");
    assert_eq!(out[2], "[log] default");
    assert_eq!(out[3], "[log] character 24");
    assert!(
        out[4].starts_with("[warn] paged.clearProperty — paragraphHyphenation"),
        "{out:?}"
    );
    assert_eq!(out[5], "[log] false");
    assert!(
        out[6].starts_with("[warn] paged.clearProperty — nonsense"),
        "{out:?}"
    );
    assert_eq!(out[7], "[log] false");
}

#[test]
fn text_defaults_are_written_read_back_and_set_new_frames() {
    let out = run(r#"
        console.log(paged.setTextDefaults({ paragraphStyle: "ParagraphStyle/Price", pointSize: 9 }));
        const meta = JSON.parse(paged.documentMeta());
        console.log(JSON.stringify(meta.textDefaults));
        const pid = JSON.parse(paged.pages())[0].selfId;
        const frame = paged.insertTextFrame(pid, [600, 36, 700, 300]);
        const x = JSON.parse(paged.explain(String(frame)));
        console.log(x.text.paragraphStyle.chain[0].name);
        console.log(x.text.properties.find((p) => p.property === "pointSize").value);
        console.log(paged.setTextDefaults({}));
        console.log(JSON.stringify(JSON.parse(paged.documentMeta()).textDefaults ?? {}));
        console.log(paged.setTextDefaults({ pointSize: "big" }));
    "#);
    assert_eq!(
        out,
        [
            "[log] true",
            r#"[log] {"paragraphStyle":"ParagraphStyle/Price","pointSize":9}"#,
            "[log] Price",
            "[log] 9",
            "[log] true",
            "[log] {}",
            "[log] false",
        ]
    );
}
