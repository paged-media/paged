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

//! Catalogues (data ADR 560) on the command line, held on the lighting
//! publication fixture's products: `paged data compose --page` copies a
//! template page once per record, each copy's template fields filled from
//! its record, and keeps the catalogue, so `paged data apply` makes it again
//! with the next data and `paged data compose` with no page does too.

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use serde_json::Value;

fn paged(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_paged"))
        .args(args)
        .output()
        .unwrap()
}

fn ok(out: Output) -> String {
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).unwrap()
}

fn s(p: &Path) -> &str {
    p.to_str().unwrap()
}

fn rows(name: &str) -> PathBuf {
    let p = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/data/conformance/publication/lighting")
        .join(name);
    assert!(p.is_file(), "the fixture has no {}", p.display());
    p
}

/// The template page: `title`, a text field, and `premium`, a visibility
/// field on a badge; the badge's data label declares the products source
/// and its query. Prints the page's id.
const AUTHOR: &str = r#"
const parse = (s) => (typeof s === "string" ? JSON.parse(s) : s);
const pid = parse(paged.pages())[0].selfId;
const before = new Set(parse(paged.stories()).map((s) => s.selfId));
const title = paged.insertTextFrame(pid, [72, 72, 96, 380]);
const story = parse(paged.stories()).map((s) => s.selfId).find((s) => !before.has(s));
paged.insertText(story, 0, "Product");
const badge = paged.insertFrame(pid, [110, 72, 130, 120]);
const policy = (id, field) =>
  paged.setPluginMetadata(String(id), "x-paged:template", JSON.stringify({ v: 1, data: { field } }));
policy(title, { name: "title", kind: "text", constraints: { maxLength: 48 } });
policy(badge, { name: "premium", kind: "visibility" });
paged.setPluginMetadata(String(badge), "x-paged:media.paged.data", JSON.stringify({ v: 1, data: {
  oid: "pd-0000ca01", bind: [],
  sources: [{ id: "products", kind: { kind: "file", format: "csv", name: "products.csv" },
    capability: "fs.read", refresh: { policy: "manual" } }],
  queries: [{ id: "products", sql: "SELECT sku, name, category, price FROM products ORDER BY sku",
    params: [], shape: { shape: "recordStream" }, key: ["sku"] }],
} }));
console.log(`page:${pid}`);
"#;

/// What a document's catalogue holds: its pages, every title (sorted) and
/// how many badges show.
const READ: &str = r#"
const parse = (s) => (typeof s === "string" ? JSON.parse(s) : s);
const rows = parse(paged.templateFields());
console.log(JSON.stringify({
  pages: parse(paged.pages()).length,
  titles: rows.filter((r) => r.field.name === "title").map((r) => r.value.text).sort(),
  premium: rows.filter((r) => r.field.name === "premium" && r.value.visible).length,
}));
"#;

fn read(d: &Path, doc: &Path) -> Value {
    let script = d.join("read.js");
    std::fs::write(&script, READ).unwrap();
    let out = ok(paged(&["script", s(doc), s(&script)]));
    let line = out
        .lines()
        .find(|l| l.contains("{\"pages\""))
        .unwrap_or_else(|| panic!("the script printed nothing: {out}"));
    serde_json::from_str(&line[line.find('{').unwrap()..]).unwrap()
}

/// One copy of the template page per product, each titled with its name and
/// its badge shown where the price is over 100; the catalogue kept, so an
/// apply of the next data makes it again (a product added, a name grown)
/// and a compose with no page previews it.
#[test]
fn a_catalogue_copies_its_template_page_per_record_and_is_made_again__feat__data_compose_catalogue()
{
    let d = std::env::temp_dir().join(format!("paged-catalogue-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let blank = d.join("blank.paged");
    ok(paged(&["new", "--size", "a5", "--out", s(&blank)]));
    let author = d.join("author.js");
    std::fs::write(&author, AUTHOR).unwrap();
    let template = d.join("template.paged");
    let printed = ok(paged(&[
        "script",
        s(&blank),
        s(&author),
        "--role",
        "author",
        "-o",
        s(&template),
    ]));
    let page = printed
        .lines()
        .find_map(|l| l.split("page:").nth(1))
        .unwrap_or_else(|| panic!("the script printed no page: {printed}"))
        .trim()
        .to_string();
    let source = |csv: &str| format!("products={}", s(&rows(csv)));

    let v1 = d.join("v1.paged");
    let made: Value = serde_json::from_str(&ok(paged(&[
        "data",
        "compose",
        s(&template),
        "--page",
        &page,
        "--query",
        "products",
        "--field",
        "title=name",
        "--field",
        "premium=price > 100",
        "--source",
        &source("rows-v1.csv"),
        "-o",
        s(&v1),
        "--json",
    ])))
    .unwrap();
    assert_eq!(made["copies"], 8, "{made:#}");
    assert_eq!(made["records"], 8, "{made:#}");
    assert_eq!(made["pages"][0], page.as_str(), "the template page first");
    let held = read(&d, &v1);
    assert_eq!(held["pages"], 8, "{held:#}");
    assert_eq!(
        held["titles"],
        serde_json::json!([
            "Cushion",
            "Desk lamp",
            "Floor lamp",
            "Linen sofa",
            "Oak chair",
            "Sideboard",
            "Wall shelf",
            "Wool rug"
        ]),
        "{held:#}"
    );
    assert_eq!(held["premium"], 4, "the four over 100: {held:#}");

    // The next data, applied: the kept catalogue is made again.
    let v2 = d.join("v2.paged");
    let applied: Value = serde_json::from_str(&ok(paged(&[
        "data",
        "apply",
        s(&v1),
        "--source",
        &source("rows-v2.csv"),
        "-o",
        s(&v2),
        "--json",
    ])))
    .unwrap();
    let catalogue = &applied["catalogues"][0];
    assert_eq!(catalogue["copies"], 9, "{applied:#}");
    assert_eq!(
        catalogue["removed"], 7,
        "the last run's copies: {applied:#}"
    );
    assert!(
        applied["failed"].as_array().is_none_or(Vec::is_empty),
        "nothing failed: {applied:#}"
    );
    let held = read(&d, &v2);
    assert_eq!(held["pages"], 9, "{held:#}");
    let titles = held["titles"].as_array().unwrap();
    assert!(titles.contains(&"Brass floor lamp with pleated linen shade".into()));
    assert!(titles.contains(&"Clip-on reading lamp".into()));

    // No page: every kept catalogue, here previewed over the first data.
    let preview: Value = serde_json::from_str(&ok(paged(&[
        "data",
        "compose",
        s(&v2),
        "--source",
        &source("rows-v1.csv"),
        "--preview",
        "--json",
    ])))
    .unwrap();
    assert_eq!(preview["catalogues"][0]["copies"], 8, "{preview:#}");
    assert_eq!(preview["catalogues"][0]["preview"], true, "{preview:#}");
    let _ = std::fs::remove_dir_all(&d);
}
