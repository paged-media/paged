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

//! Data ADR 560 — a catalogue without a host: `paged.dataCompose({ page,
//! plan })` writes the plan a plug-in's data engine made (the editor's
//! catalogue) on the document's model. The command line's form, planned
//! from the document's bound fields, is held in paged-cli's `catalogue`
//! tests; both write through `paged_merge::catalogue`.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use paged_canvas::{CanvasModel, CanvasOptions};
use paged_script::execute_script;
use serde_json::Value;

/// A template page: `title`, a text field of at most 24 characters, and
/// `badge`, a visibility field. Defines `pid` and `fields()`.
const TEMPLATE: &str = r#"
const parse = (s) => (typeof s === "string" ? JSON.parse(s) : s);
const pid = parse(paged.pages())[0].selfId;
const before = new Set(parse(paged.stories()).map((s) => s.selfId));
const title = paged.insertTextFrame(pid, [72, 72, 96, 300]);
const story = parse(paged.stories()).map((s) => s.selfId).find((s) => !before.has(s));
paged.insertText(story, 0, "Product");
const badge = paged.insertFrame(pid, [110, 72, 130, 120]);
const policy = (id, field) =>
  paged.setPluginMetadata(String(id), "x-paged:template", JSON.stringify({ v: 1, data: { field } }));
policy(title, { name: "title", kind: "text", constraints: { maxLength: 24 } });
policy(badge, { name: "badge", kind: "visibility" });
const fields = () => parse(paged.templateFields());
const text = (v) => ({ outcome: "text", text: v });
const shown = (v) => ({ outcome: "visible", visible: v });
const instance = (label, title, badge) => ({
  label, records: [Number(label) - 1],
  values: [{ field: "title", ...title }, { field: "badge", ...badge }],
});
"#;

fn run(body: &str) -> Value {
    let mut model = CanvasModel::new_blank("catalogue", 420.0, 595.0, CanvasOptions::default())
        .expect("a blank document");
    // An author's session, which may write the template's policy.
    model.set_session_policy(paged_template::SessionPolicy {
        role: paged_template::Role::Author,
        overrides: vec![],
    });
    let r = execute_script(&mut model, &format!("{TEMPLATE}\n{body}"));
    assert!(r.error.is_none(), "{:?} {:?}", r.error, r.output);
    let line = r.output.last().expect("a report");
    serde_json::from_str(line.trim_start_matches("[log] ")).unwrap()
}

/// The plan's instances, one copy of the template page each, the template
/// page the first: each copy's title is its instance's text in the field's
/// style, its badge shown or hidden; a value the plan leaves keeps the
/// template page's. A second run replaces the copies of the first.
#[test]
fn a_catalogue_plan_is_written_onto_copies_of_the_template_page__feat__data_compose_catalogue() {
    let r = run(r#"
        const plan = { totalRecords: 3, instances: [
          instance("1", text("Desk lamp"), shown(false)),
          instance("2", text("Floor lamp"), shown(true)),
          instance("3", { outcome: "leave" }, shown(true)),
        ] };
        const titles = () =>
          fields().filter((f) => f.field.name === "title").map((f) => f.value.text).sort();
        const first = paged.dataCompose({ page: pid, plan });
        const once = titles();
        const badges = fields().filter((f) => f.field.name === "badge").map((f) => f.value.visible);
        const second = paged.dataCompose({ page: pid, plan });
        console.log(JSON.stringify({
          first, second, once, badges, pages: parse(paged.pages()).length,
        }));
        "#);
    assert_eq!(r["first"]["copies"], 3, "{r:#}");
    assert_eq!(r["first"]["removed"], 0, "{r:#}");
    assert_eq!(
        r["second"]["removed"], 2,
        "the copies of the first run: {r:#}"
    );
    assert_eq!(r["pages"], 3, "{r:#}");
    assert_eq!(r["second"]["pages"].as_array().unwrap().len(), 3);
    assert_eq!(
        r["once"],
        serde_json::json!(["Desk lamp", "Floor lamp", "Product"]),
        "{r:#}"
    );
    let shown = r["badges"].as_array().unwrap();
    assert_eq!(shown.iter().filter(|v| **v == true).count(), 2, "{r:#}");
}

/// A value the plan refused, and one longer than the field allows, write
/// nothing: the error names the instance and the field, and the document
/// keeps its one page.
#[test]
fn a_refused_value_writes_no_page__feat__data_compose_catalogue() {
    let r = run(r#"
        const tried = (plan) => {
          try { paged.dataCompose({ page: pid, plan }); return "written"; }
          catch (e) { return String(e.message || e); }
        };
        const refused = tried({ totalRecords: 2, instances: [
          instance("1", text("Desk lamp"), shown(true)),
          instance("2", { outcome: "refused", code: "required", detail: "" }, shown(true)),
        ] });
        const long = tried({ totalRecords: 2, instances: [
          instance("1", text("Desk lamp"), shown(true)),
          instance("2", text("Brass floor lamp with pleated linen shade"), shown(true)),
        ] });
        console.log(JSON.stringify({ refused, long, pages: parse(paged.pages()).length }));
        "#);
    let refused = r["refused"].as_str().unwrap();
    assert!(
        refused.contains("2, field title: a value is required"),
        "{r:#}"
    );
    let long = r["long"].as_str().unwrap();
    assert!(
        long.contains("2, field title: longer than the field allows"),
        "{r:#}"
    );
    assert_eq!(r["pages"], 1, "nothing written: {r:#}");
}
