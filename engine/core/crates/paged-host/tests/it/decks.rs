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

//! A deck's objects and commands without an editor (slide ADR 729): what a
//! script does to a presentation, and the presentation written after it.

use std::path::Path;

use base64::Engine as _;
use paged_host::export::ExportFormat;
use paged_host::{App, AppOptions, ConsoleSink, NoticeSink, OpenOptions, PdfExportOptions};
use paged_script::ScriptBudget;
use serde_json::{json, Value};

/// A deck of the fixtures, opened, for scripts to work on.
struct Deck {
    app: App,
    doc: paged_host_api::DocHandle,
}

const HELP: &str = r#"
const S = "media.paged.slide.";
const slide = (id) => `plugin:media.paged.slide/slide/${id}`;
const run = async (name, args = {}) => JSON.parse(await paged.invoke(S + name, args));
const get = async (at, path) => JSON.parse(await paged.get(at, path));
const all = async (selector) => JSON.parse(await paged.query(selector));
const slides = () => all("plugin:media.paged.slide/slide");
const why = async (name, args = {}) => {
  try { await run(name, args); return "done"; } catch (e) { return [e.code, e.message]; }
};
const say = (value) => console.log(JSON.stringify(value));
"#;

impl Deck {
    fn open(name: &str) -> Deck {
        let mut app = App::new(AppOptions {
            notices: NoticeSink::Keep,
            console: ConsoleSink::Keep,
            assets: OpenOptions {
                no_system_fonts: true,
                ..OpenOptions::default()
            },
            ..AppOptions::default()
        });
        let file = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../../modules/slide/slide-conformance/fixtures")
            .join(name);
        let doc = app.open_file(&file, &OpenOptions::default()).unwrap();
        app.activate(Some(doc));
        Deck { app, doc }
    }

    /// What `source` says, each value as JSON.
    fn run(&mut self, source: &str) -> Vec<Value> {
        let budget = ScriptBudget {
            wall_clock_ms: None,
            ..ScriptBudget::default()
        };
        let done = self.app.run_script(&format!("{HELP}{source}"), budget);
        assert_eq!(done.error, None, "{:?}", done.output);
        let lines = done.output.iter();
        lines
            .map(|l| serde_json::from_str(l.trim_start_matches("[log] ")).unwrap())
            .collect()
    }

    fn steps(&mut self) -> usize {
        let session = self.app.session(self.doc).unwrap();
        session.model().unwrap().applied_log_len()
    }

    /// The deck written as a presentation and read again.
    fn written(&mut self) -> pptx_core::Presentation {
        let options = PdfExportOptions::default();
        let out = self
            .app
            .export_bytes(self.doc, ExportFormat::Pptx, &options);
        pptx_import::import_pptx(&out.unwrap()).unwrap()
    }
}

#[test]
fn the_deck_s_objects_are_read_and_written_by_their_address() {
    let mut deck = Deck::open("placeholders.pptx");
    let out = deck.run(
        r#"
const first = (await slides())[0];
say(await get("plugin:media.paged.slide/deck/deck", "slideCount"));
say((await slides()).length);
paged.set(first, "notes", "Say hello");
paged.set(first, "hidden", true);
say([await get(first, "notes"), await get(first, "hidden"), await get(first, "index")]);
const layout = await get(first, "layout");
say([layout.startsWith("plugin:media.paged.slide/layout/"), typeof (await get(layout, "name"))]);
const title = (await all(`"${first}" plugin:media.paged.slide/placeholder[type*="itle"]`))[0];
paged.set(title, "content", "Größe\nzwei");
say([await get(title, "slide") === first, await get(title, "content")]);
paged.set(title, "content", "Again");
say(await get(title, "content"));
"#,
    );
    assert_eq!(out[0], out[1]);
    assert_eq!(out[2], json!(["Say hello", true, 1]));
    assert_eq!(out[3], json!([true, "string"]));
    assert_eq!(out[4], json!([true, "Größe\nzwei"]));
    assert_eq!(out[5], "Again");
    let written = deck.written();
    assert!(written.slides[0].hidden);
    assert!(format!("{:?}", written.slides[0]).contains("Again"));
}

#[test]
fn slides_are_made_moved_sectioned_and_deleted() {
    let mut deck = Deck::open("placeholders.pptx");
    let before = deck.steps();
    let out = deck.run(
        r#"
const at = await slides();
const made = (await run("newSlide", { after: at[0] })).slide;
const copy = (await run("duplicateSlide", { slide: at[0] })).slide;
say([await get(made, "index"), await get(copy, "index")]);
const { id } = await run("command.addSection", { name: "Middle", slide: 2 });
say([id.length, (await run("sections")).sections.map((s) => [s.name, s.slides.length])]);
await run("command.addSection", { name: "Start", slide: 1 });
await run("renameSection", { name: "Middle", to: "Centre" });
await run("moveSection", { name: "Centre", by: "up" });
say((await run("sections")).sections.map((s) => s.name));
await run("setCustomShow", { name: "Short", slides: [1, 2] });
say((await run("command.customShows")).shows);
await run("deleteSection", { name: "Centre", withSlides: true });
say((await slides()).length);
await run("renameCustomShow", { name: "Short", to: "Brief" });
say((await run("command.customShows")).shows.map((s) => s.name));
say(await why("newSlide", { after: slide("none") }));
say(await why("moveSection", { name: "Nowhere", by: "up" }));
say(await why("renameCustomShow", { name: "Short", to: "Long" }));
"#,
    );
    assert_eq!(out[0], json!([3, 2]));
    assert_eq!(out[1][0], 38);
    assert_eq!(out[2][0], "Centre");
    assert_eq!(out[3][0]["slides"], json!([1, 2]));
    assert_eq!(out[5], json!(["Brief"]));
    for refused in &out[6..] {
        assert_eq!(refused[0], "unknownAddress");
    }
    // A script is one step, whatever it ran.
    assert_eq!(deck.steps() - before, 1);
    assert_eq!(json!(deck.written().slides.len()), out[4]);
}

#[test]
fn layouts_are_changed_and_a_slide_goes_back_to_its_own() {
    let mut deck = Deck::open("placeholders.pptx");
    let out = deck.run(
        r#"
const [first] = await slides();
const { layouts } = await run("layouts");
const layout = layouts.find((l) => l.kind === "layout" && l.placeholders.length > 0);
say([layouts.some((l) => l.kind === "master"), layout.name]);
say(await run("changeLayout", { slide: first, layout: layout.layout }));
say(await run("command.resetSlide", { slide: first }));
say(await run("renameLayout", { layout: layout.layout, name: "Opening" }));
say(await run("setPreserve", { layout: layout.layout, preserve: true }));
say(await run("insertPlaceholder", { layout: layout.layout, type: "body" }));
say((await run("layouts")).layouts.find((l) => l.layout === layout.layout));
"#,
    );
    assert_eq!(out[0][0], true);
    assert!(out[1]["applied"].is_boolean(), "{out:?}");
    let done = json!({ "applied": true });
    assert_eq!([&out[3], &out[4], &out[5]], [&done; 3]);
    assert_eq!(out[6]["name"], "Opening");
    assert_eq!(out[6]["preserve"], true);
    let placeholders = out[6]["placeholders"].as_array().unwrap();
    let body = placeholders.iter().filter(|p| p["type"] == "body");
    assert!(body.count() > 0, "{placeholders:?}");
}

#[test]
fn comments_are_answered_resolved_and_written() {
    let mut deck = Deck::open("comments.pptx");
    let out = deck.run(
        r#"
const [first] = await slides();
const { comment } = await run("command.addComment", { text: "Check this", slide: first, author: "Ada Example" });
const { reply } = await run("command.replyComment", { slide: first, comment, text: "Done", author: "Ben Sample" });
await run("command.resolveComment", { slide: first, comment, resolved: true });
say([comment.length, reply.length, comment !== reply]);
say(await why("command.resolveComment", { slide: first, comment: "{none}", resolved: true }));
say(await why("command.addComment", { text: "  ", slide: first }));
"#,
    );
    assert_eq!(out[0], json!([38, 38, true]));
    assert_eq!(out[1][0], "unknownAddress");
    assert_ne!(out[2], "done");
    let written = format!("{:?}", deck.written());
    assert!(written.contains("Check this") && written.contains("Ben Sample"));
}

/// The width and height of an item's bounds, to a tenth of a point.
fn size(bounds: &Value) -> [f64; 2] {
    let side = |i: usize| bounds["value"][i].as_f64().unwrap_or_default();
    [side(3) - side(1), side(2) - side(0)].map(|n| (n * 10.0).round() / 10.0)
}

#[test]
fn a_slide_is_filled_with_shapes_and_pictures() {
    let mut deck = Deck::open("geometry.pptx");
    let svg = br#"<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><path d="M0 0h40v20z"/></svg>"#;
    let svg = base64::engine::general_purpose::STANDARD.encode(svg);
    let out = deck.run(&format!(
        r#"
const [first] = await slides();
const {{ shape }} = await run("insertShape", {{ prst: "star5", slide: first, x: 200, y: 100, w: 80, h: 60 }});
say(await get(shape, "frameBounds"));
const {{ picture }} = await run("command.insertPicture", {{ data: "{svg}", slide: first, w: 80 }});
say(await get(picture, "frameBounds"));
say(await why("command.insertPicture", {{ data: "bm90IGEgcGljdHVyZQ==", slide: first }}));
say(await why("insertShape", {{ prst: "no-such", slide: first }}));
"#
    ));
    assert_eq!(size(&out[0]), [80.0, 60.0]);
    assert_eq!(size(&out[1]), [80.0, 40.0]);
    assert_eq!(out[2][0], "failed");
    assert_eq!(out[3][0], "failed");
}

#[test]
fn a_movie_is_put_on_a_slide_with_its_bytes() {
    let mut deck = Deck::open("geometry.pptx");
    let out = deck.run(
        r#"
const [first] = await slides();
const { media } = await run("command.insertVideo", { data: "AAAAGGZ0eXBtcDQy", name: "clip.mp4", slide: first, w: 160, h: 90 });
say([await get(media, "frameBounds"), await get(media, "frameMedia")]);
say(await why("command.insertVideo", { data: "AAAA", name: "clip.txt", slide: first }));
"#,
    );
    assert_eq!(size(&out[0][0]), [160.0, 90.0]);
    assert!(
        out[0][1].to_string().contains("paged/core/media/"),
        "{out:?}"
    );
    assert_eq!(out[1][0], "failed");
}

#[test]
fn a_diagram_s_text_is_read_and_set() {
    let mut deck = Deck::open("smartart.pptx");
    let out = deck.run(
        r#"
const groups = await all("group[label.x-paged:media.paged.slide*=\"smartart\"]");
const diagram = groups[0];
const { points } = await run("smartArtPoints", { diagram });
const shown = points.find((p) => p.shown);
say(await run("setSmartArtText", { diagram, point: shown.id, text: "Größer" }));
const after = await run("smartArtPoints", { diagram });
say(after.points.find((p) => p.id === shown.id).text);
say(await why("setSmartArtText", { diagram, point: "none", text: "x" }));
"#,
    );
    assert_eq!(out[0]["applied"], true);
    assert_eq!(out[1], "Größer");
    assert_eq!(out[2][0], "unknownAddress");
}

#[test]
fn animations_are_added_timed_and_moved() {
    let mut deck = Deck::open("geometry.pptx");
    let out = deck.run(
        r#"
const [first] = await slides();
const list = async () => (await run("listAnimations", { slide: first })).effects;
const before = (await list()).length;
const [shape] = await all(`"page:${first.split("/").at(-1)}" frame`);
const one = await run("addAnimation", { slide: first, shape, effect: "Fade", presetClass: "entr" });
const two = await run("addAnimation", { slide: first, shape, effect: "Spin", start: "after" });
await run("setAnimationTiming", { slide: first, index: two.index, durationMs: 1500 });
say([one.index - before, two.index - before]);
say((await list()).slice(before).map((e) => [e.name, e.presetClass, e.durationMs]));
await run("moveAnimation", { slide: first, from: two.index, to: one.index });
await run("removeAnimation", { slide: first, index: two.index });
say((await list()).slice(before).map((e) => e.name));
say(await why("addAnimation", { slide: first, shape, effect: "No Such" }));
"#,
    );
    assert_eq!(out[0], json!([0, 1]));
    assert_eq!(out[1][1], json!(["Spin", "emph", 1500]), "{out:?}");
    assert_eq!(out[2], json!(["Spin"]));
    assert_eq!(out[3][0], "failed");
}

#[test]
fn a_theme_is_applied_and_a_theme_file_read() {
    let mut deck = Deck::open("placeholders.pptx");
    let file = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/slide/slide-conformance/fixtures/charts.pptx");
    let file = base64::engine::general_purpose::STANDARD.encode(std::fs::read(file).unwrap());
    let out = deck.run(&format!(
        r#"
const {{ themes, missing }} = await run("themes");
say([themes[0].id, missing.length]);
const other = themes.find((t) => t.id !== "deck");
say(await run("applyTheme", {{ theme: other.id }}));
say((await run("themes")).current === other.name);
say(await why("applyTheme", {{ theme: "none" }}));
say(await run("command.browseThemes", {{ data: "{file}" }}));
"#
    ));
    assert_eq!(out[0], json!(["deck", 0]));
    assert_eq!(out[1]["applied"], true);
    assert_eq!(out[2], true);
    assert_eq!(out[3][0], "unknownAddress");
    assert_eq!(out[4]["applied"], true);
}

#[test]
fn the_deck_is_written_as_each_of_its_files() {
    let mut deck = Deck::open("placeholders.pptx");
    let out = deck.run(
        r#"
say(await run("exportPptx"));
say(await run("command.saveAsTemplate"));
say(await run("exportOutline", { format: "txt" }));
say(await run("exportPdf", { layout: "handouts", perPage: 2, dpi: 40 }));
say(await why("exportPdf", { layout: "handouts", perPage: 5 }));
"#,
    );
    let bytes = |v: &Value| {
        let text = v["bytes"].as_str().unwrap();
        base64::engine::general_purpose::STANDARD
            .decode(text)
            .unwrap()
    };
    assert_eq!(out[0]["fileName"], "placeholders.pptx");
    let slides = pptx_import::import_pptx(&bytes(&out[0]))
        .unwrap()
        .slides
        .len();
    assert!(slides > 0 && out[0]["notExported"].is_array());
    assert_eq!(out[1]["fileName"], "placeholders.potx");
    assert!(!bytes(&out[2]).is_empty());
    assert_eq!(out[3]["fileName"], "placeholders (handouts).pdf");
    assert!(bytes(&out[3]).starts_with(b"%PDF"));
    assert_eq!(out[3]["pages"], slides.div_ceil(2));
    assert_eq!(out[4][0], "invalidValue");
}

#[test]
fn what_only_the_editor_does_says_so_and_no_deck_is_told() {
    let mut deck = Deck::open("geometry.pptx");
    let out = deck.run(
        r#"
say(await why("command.presenterView"));
paged.create();
say(await why("newSlide"));
say(await slides());
"#,
    );
    assert_eq!(out[0][0], "unmapped");
    let said = out[1][1].as_str().unwrap_or_default();
    assert!(said.contains("not a slide deck"), "{said}");
    assert_eq!(out[2], json!([]));
}
