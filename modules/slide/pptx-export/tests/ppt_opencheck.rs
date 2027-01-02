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

//! The PowerPoint OPEN-CHECK lane (ADR 705): PowerPoint opens what Paged
//! writes without a repair or an error.
//!
//! Three steps, the middle one a maintainer's (macOS + Microsoft PowerPoint,
//! with no presentation open):
//!
//! ```text
//! PAGED_ORACLE_BUILD=<dir> cargo nextest run -p pptx-export \
//!     --run-ignored only write_the_paged_files
//! modules/slide/scripts/ppt-opencheck.sh <dir>
//! PAGED_ORACLE_BUILD=<dir> cargo nextest run -p pptx-export \
//!     --run-ignored only record_what_powerpoint_made_of_them
//! ```
//!
//! The recording (`slide-conformance/oracle/powerpoint/opencheck.tsv`) is
//! committed, with a hash of each deck PowerPoint was given. The replay test
//! writes every case again: a case whose bytes are no longer the recorded
//! ones was not opened by PowerPoint as it is written now, and the lane says
//! so until it is recorded again. A deliberately broken control deck proves
//! the lane sees a file PowerPoint does not take.

mod support;

use std::collections::BTreeMap;
use std::path::PathBuf;

use paged_model::FrameRef;
use paged_scene::Document;
use pptx_export::{native, ExportPlan, SlidePlan};
use support::{export, export_with};

fn fixture(name: &str) -> Vec<u8> {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join(format!("../slide-conformance/fixtures/{name}.pptx"));
    std::fs::read(p).unwrap()
}

fn build_dir() -> PathBuf {
    std::env::var_os("PAGED_ORACLE_BUILD")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../slide-conformance/oracle/powerpoint/build/opencheck")
        })
}

fn recorded() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../slide-conformance/oracle/powerpoint/opencheck.tsv")
}

/// FNV-1a, 64 bit, of a written deck's CONTENT: each part's name, length
/// and bytes, in name order. Not of the zip's bytes: those depend on the
/// deflate implementation the build links, which differs between a build of
/// this crate alone and one of the whole workspace, so a hash of them names
/// the build as much as the deck. A file that is no package (the broken
/// control) is hashed as it is.
fn hash(bytes: &[u8]) -> String {
    use paged_pixel::{fnv1a_64, fnv1a_64_update, FNV1A_64_OFFSET};
    let Ok(pkg) = paged_ooxml::opc::OpcPackage::read(bytes) else {
        return format!("{:016x}", fnv1a_64(bytes));
    };
    let mut names: Vec<&str> = pkg.names().collect();
    names.sort_unstable();
    let mut h = FNV1A_64_OFFSET;
    for name in names {
        let part = pkg.part(name).unwrap_or_default();
        h = fnv1a_64_update(h, name.as_bytes());
        h = fnv1a_64_update(h, &[0]);
        h = fnv1a_64_update(h, &(part.len() as u64).to_le_bytes());
        h = fnv1a_64_update(h, part);
    }
    format!("{h:016x}")
}

fn notes_of(s: &pptx_core::Slide) -> Option<String> {
    s.notes
        .as_ref()
        .map(slide_resolve::text::plain)
        .filter(|n| !n.trim().is_empty())
}

/// The plan that describes the deck as it is.
fn as_is(bytes: &[u8]) -> ExportPlan {
    let ir = pptx_import::import_pptx(bytes).unwrap();
    ExportPlan {
        charts: Vec::new(),
        slides: ir
            .slides
            .iter()
            .map(|s| SlidePlan {
                source_part: s.part.clone(),
                hidden: s.hidden,
                notes: notes_of(s),
                content_edited: false,
                ..SlidePlan::default()
            })
            .collect(),
        ..ExportPlan::default()
    }
}

/// A fixture written after `change` to its plan.
fn planned(name: &str, change: impl FnOnce(&mut ExportPlan)) -> Vec<u8> {
    let bytes = fixture(name);
    let mut plan = as_is(&bytes);
    change(&mut plan);
    let out = export(&bytes, &plan).unwrap();
    assert!(out.diagnostics.is_empty(), "{name}: {:?}", out.diagnostics);
    assert!(out.bytes != bytes, "{name}: nothing was written");
    out.bytes
}

/// The deck's native document, as import builds it.
fn imported(bytes: &[u8]) -> Document {
    let ir = pptx_import::import_pptx(bytes).unwrap();
    let deck = slide_resolve::resolve(&ir);
    let pkg = paged_ooxml::opc::OpcPackage::read(bytes).unwrap();
    let images = |p: &str| pkg.part(p).map(|b| b.to_vec());
    slide_native::build(&deck, &images, "deck").document
}

/// The plan the bundle sends: every page, in order, with its state.
fn plan_of(doc: &Document) -> ExportPlan {
    ExportPlan {
        charts: Vec::new(),
        slides: doc
            .spreads
            .iter()
            .filter_map(|s| {
                let page = s.spread.pages.first()?;
                let id = page.self_id.clone()?;
                let st = native::page_state(&s.spread, &id);
                Some(SlidePlan {
                    source_part: st["part"].as_str().unwrap_or("").to_string(),
                    hidden: st["hidden"].as_bool().unwrap_or(false),
                    notes: st["notes"].as_str().map(str::to_string),
                    content_edited: false,
                    page_id: Some(id),
                    layout: st["layout"].as_str().map(str::to_string),
                    comments: None,
                    timing: None,
                    transition: None,
                })
            })
            .collect(),
        ..ExportPlan::default()
    }
}

/// The elements of the shape with `key` on page `page`.
fn elements(doc: &Document, page: usize, key: &str) -> Vec<FrameRef> {
    let sp = &doc.spreads[page].spread;
    let mut out = Vec::new();
    for r in &sp.frames_in_order {
        let id = match *r {
            FrameRef::Polygon(i) => sp.polygons[i].self_id.clone(),
            FrameRef::Rectangle(i) => sp.rectangles[i].self_id.clone(),
            FrameRef::TextFrame(i) => sp.text_frames[i].self_id.clone(),
            FrameRef::Group(i) => sp.groups[i].self_id.clone(),
            _ => None,
        };
        let Some(id) = id else { continue };
        if native::label_of(sp, &id).shape.as_deref() == Some(key) {
            out.push(*r);
        }
    }
    out
}

/// A fixture written from its document after the first shape of its first
/// slide is moved, as `moveFrame` does: the slide is written from the model.
fn moved(name: &str) -> Vec<u8> {
    let bytes = fixture(name);
    let mut doc = imported(&bytes);
    let key = native::page_shapes(&doc.spreads[0].spread)
        .into_iter()
        .filter_map(|s| s.key)
        .find(|k| !k.ends_with("#bg"))
        .unwrap();
    let refs = elements(&doc, 0, &key);
    assert!(!refs.is_empty(), "{name}: no shape {key}");
    let sp = &mut doc.spreads[0].spread;
    for r in refs {
        let t = match r {
            FrameRef::Polygon(i) => &mut sp.polygons[i].item_transform,
            FrameRef::Rectangle(i) => &mut sp.rectangles[i].item_transform,
            FrameRef::TextFrame(i) => &mut sp.text_frames[i].item_transform,
            FrameRef::Group(i) => &mut sp.groups[i].item_transform,
            _ => continue,
        };
        let m = t.get_or_insert([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
        m[4] += 30.0;
        m[5] += 20.0;
    }
    let paged = paged_store::package::wrap_document(&doc, "deck", 960.0, 540.0).unwrap();
    let out = export_with(&bytes, &plan_of(&doc), Some(&paged)).unwrap();
    assert!(out.bytes != bytes, "{name}: nothing was written");
    out.bytes
}

/// The written decks PowerPoint is given: slides reordered, removed,
/// duplicated (with their charts, diagrams and pictures) and hidden, notes
/// made, and slides written from the model after an edit.
fn cases() -> Vec<(&'static str, &'static str, Vec<u8>)> {
    vec![
        (
            "reorder-drop-duplicate-hide",
            "placeholders",
            planned("placeholders", |plan| {
                let n = plan.slides.len();
                let mut slides = vec![
                    plan.slides[n - 1].clone(),
                    plan.slides[0].clone(),
                    plan.slides[2].clone(),
                ];
                let mut copy = plan.slides[2].clone();
                copy.hidden = true;
                slides.push(copy);
                slides.extend(plan.slides[3..n - 1].iter().cloned());
                plan.slides = slides;
            }),
        ),
        (
            "notes-made",
            "text",
            planned("text", |plan| {
                plan.slides[0].notes = Some("Said aloud.\nOn two lines & <marked>.".into());
            }),
        ),
        (
            "hidden",
            "tables",
            planned("tables", |plan| plan.slides[0].hidden = true),
        ),
        (
            "duplicate-chart-slide",
            "charts",
            planned("charts", |plan| {
                let copy = plan.slides[0].clone();
                plan.slides.push(copy);
            }),
        ),
        (
            "duplicate-diagram-slide",
            "smartart",
            planned("smartart", |plan| {
                let copy = plan.slides[0].clone();
                plan.slides.insert(0, copy);
            }),
        ),
        (
            "drop-first-slide",
            "effects",
            planned("effects", |plan| {
                assert!(plan.slides.len() > 1);
                plan.slides.remove(0);
            }),
        ),
        ("moved-geometry", "geometry", moved("geometry")),
        ("moved-text", "text", moved("text")),
    ]
}

/// A deck PowerPoint must not take as it is: a slide part cut off
/// mid-element.
fn broken_control() -> Vec<u8> {
    let bytes = fixture("text");
    let mut pkg = paged_ooxml::opc::OpcPackage::read(&bytes).unwrap();
    let part = as_is(&bytes).slides[0].source_part.clone();
    let xml = pkg.part(&part).unwrap().to_vec();
    pkg.set_part(&part, xml[..xml.len() / 2].to_vec());
    pkg.write().unwrap()
}

#[test]
#[ignore = "maintainer: writes the open-check lane's Paged decks: PAGED_ORACLE_BUILD=<dir> cargo nextest run -p pptx-export --run-ignored only write_the_paged_files, then modules/slide/scripts/ppt-opencheck.sh <dir>"]
fn write_the_paged_files() {
    let dir = build_dir();
    std::fs::create_dir_all(&dir).unwrap();
    for (name, from, bytes) in cases() {
        std::fs::write(dir.join(format!("{name}.pptx")), bytes).unwrap();
        // The fixture as PowerPoint saved it, for a baseline: a case made
        // from a deck PowerPoint does not take says nothing about the writer.
        std::fs::write(dir.join(format!("orig-{from}.pptx")), fixture(from)).unwrap();
    }
    std::fs::write(dir.join("control-broken.pptx"), broken_control()).unwrap();
}

#[test]
#[ignore = "maintainer: records the open-check lane after modules/slide/scripts/ppt-opencheck.sh <dir>: PAGED_ORACLE_BUILD=<dir> cargo nextest run -p pptx-export --run-ignored only record_what_powerpoint_made_of_them"]
fn record_what_powerpoint_made_of_them() {
    let dir = build_dir();
    let mut rows = vec!["case\thash\topened\trepaired\tbaseline\tpowerpoint".to_string()];
    let took = |case: &str| -> bool {
        std::fs::read_to_string(dir.join(format!("{case}.meta")))
            .unwrap_or_default()
            .contains(" OK name=")
    };
    let cases = cases();
    let mut names: Vec<String> = std::fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".pptx"))
        .collect();
    names.sort();
    for n in names {
        let case = n.trim_end_matches(".pptx");
        let bytes = std::fs::read(dir.join(&n)).unwrap();
        // The driver's line: `OK name=<name> slides=<n>`, or what
        // PowerPoint answered instead (an error, or nothing before the
        // timeout).
        let meta = std::fs::read_to_string(dir.join(format!("{case}.meta"))).unwrap_or_default();
        let meta = meta.lines().next().unwrap_or("").trim().to_string();
        let opened = meta.contains(" OK name=");
        let repaired = !opened || meta.to_lowercase().contains("repair");
        // Whether PowerPoint took the fixture the case was written from.
        let baseline = match cases.iter().find(|c| c.0 == case) {
            Some((_, from, _)) if took(&format!("orig-{from}")) => "opens",
            Some(_) => "refused",
            None => "-",
        };
        rows.push(format!(
            "{case}\t{}\t{}\t{}\t{baseline}\t{}",
            hash(&bytes),
            if opened { "yes" } else { "no" },
            if repaired { "yes" } else { "no" },
            if meta.is_empty() { "-" } else { &meta }
        ));
    }
    std::fs::create_dir_all(recorded().parent().unwrap()).unwrap();
    std::fs::write(recorded(), rows.join("\n") + "\n").unwrap();
}

/// CI: PowerPoint opened every case without a repair, the decks are still
/// the ones it opened, and the broken control was caught.
#[test]
fn powerpoint_opens_what_paged_writes_without_repair() {
    let text = std::fs::read_to_string(recorded()).expect("oracle/powerpoint/opencheck.tsv");
    let rows: Vec<Vec<&str>> = text
        .lines()
        .skip(1)
        .map(|l| l.split('\t').collect())
        .collect();
    let row = |case: &str| rows.iter().find(|r| r[0] == case);
    let control = row("control-broken").expect("the broken control was not recorded");
    assert_eq!(
        (control[2], control[3]),
        ("no", "yes"),
        "the lane must see a deck PowerPoint does not take"
    );
    let cases = cases();
    assert!(cases.len() >= 8);
    // Maintainer: the hash of every case as written now, to compare with
    // the recording when the hash itself changes and the decks do not.
    if std::env::var_os("PAGED_PPT_OPENCHECK_HASHES").is_some() {
        for (name, from, bytes) in &cases {
            println!("HASH\t{name}\t{}", hash(bytes));
            println!("HASH\torig-{from}\t{}", hash(&fixture(from)));
        }
        println!("HASH\tcontrol-broken\t{}", hash(&broken_control()));
    }
    let mut gated = 0;
    for (name, _, bytes) in &cases {
        let r = row(name).unwrap_or_else(|| panic!("{name}: not recorded"));
        assert_eq!(
            r[1],
            hash(bytes),
            "{name}: the written deck is not the one PowerPoint opened; run the lane again \
             (this file's header)"
        );
        if r[4] == "refused" {
            // PowerPoint does not take the fixture itself: recorded, not a gate.
            continue;
        }
        gated += 1;
        assert_eq!((r[2], r[3]), ("yes", "no"), "{name}: {}", r[5]);
        // The slide count PowerPoint saw is the one Paged reads back.
        let slides = pptx_import::import_pptx(bytes).unwrap().slides.len();
        assert!(
            r[5].ends_with(&format!(" slides={slides}")),
            "{name}: {} but {slides} slides written",
            r[5]
        );
    }
    assert!(gated >= 8, "{gated} cases gate");
}

/// The package check on what PowerPoint itself saved: every fixture deck is
/// sound, so what the check reports on a written deck is the writer's.
#[test]
fn the_package_check_finds_nothing_in_powerpoints_own_decks() {
    use support::package_check::{problems, Kind};
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../slide-conformance/fixtures");
    let mut checked = 0;
    for e in std::fs::read_dir(dir).unwrap().filter_map(|e| e.ok()) {
        let path = e.path();
        if path.extension().is_some_and(|x| x == "pptx") {
            let found = problems(&std::fs::read(&path).unwrap(), Kind::PowerPoint);
            assert!(found.is_empty(), "{}: {found:?}", path.display());
            checked += 1;
        }
    }
    assert!(checked >= 20, "{checked} decks");
}

/// And it sees a fault: the broken control, and a slide whose layout
/// relationship is gone.
#[test]
fn the_package_check_finds_a_broken_deck() {
    use support::package_check::{introduced, Kind};
    let bytes = fixture("text");
    let found = introduced(Some(&bytes), &broken_control(), Kind::PowerPoint);
    assert!(
        found.iter().any(|p| p.contains("XML does not parse")),
        "{found:?}"
    );
    let part = as_is(&bytes).slides[0].source_part.clone();
    let rels = paged_ooxml::rels_part_name(&part);
    let mut pkg = paged_ooxml::opc::OpcPackage::read(&bytes).unwrap();
    pkg.set_part(
        &rels,
        br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>"#.to_vec(),
    );
    let found = introduced(Some(&bytes), &pkg.write().unwrap(), Kind::PowerPoint);
    assert!(
        found.iter().any(|p| p.ends_with("no slide layout")),
        "{found:?}"
    );
}

/// A part a slide owns under two slides is a fault of the written deck:
/// the chart, each part of the diagram, the notes slide, and the workbook
/// of two charts. The fixture has none of them.
#[test]
fn the_package_check_faults_a_part_two_slides_share() {
    use support::package_check::{assert_written, introduced, Kind};
    // The second slide of `name` given the first slide's relationships.
    let shared = |name: &str| -> (Vec<u8>, Vec<u8>) {
        let bytes = fixture(name);
        let slides = as_is(&bytes).slides;
        let (a, b) = (&slides[0].source_part, &slides[1].source_part);
        let mut pkg = paged_ooxml::opc::OpcPackage::read(&bytes).unwrap();
        let rels = pkg.part(&paged_ooxml::rels_part_name(a)).unwrap().to_vec();
        pkg.set_part(&paged_ooxml::rels_part_name(b), rels);
        (bytes, pkg.write().unwrap())
    };
    for (name, parts) in [
        ("charts", vec!["ppt/charts/chart1.xml"]),
        (
            "smartart",
            vec![
                "ppt/diagrams/data1.xml",
                "ppt/diagrams/layout1.xml",
                "ppt/diagrams/quickStyle1.xml",
                "ppt/diagrams/colors1.xml",
                "ppt/diagrams/drawing1.xml",
            ],
        ),
    ] {
        let (bytes, faulty) = shared(name);
        let found = introduced(Some(&bytes), &faulty, Kind::PowerPoint);
        for part in parts {
            let want = format!("{part}: shared by ");
            assert!(
                found.iter().any(|p| p.starts_with(&want)),
                "{name}: {part} not reported in {found:?}"
            );
        }
        let refused = std::panic::catch_unwind(|| {
            assert_written(Some(&bytes), &faulty, Kind::PowerPoint);
        });
        assert!(refused.is_err(), "{name}: the shared part is not a fault");
    }

    // A notes slide under two slides.
    let bytes = fixture("text");
    let slides = as_is(&bytes).slides;
    let with_notes = slides.iter().find(|s| s.notes.is_some()).unwrap();
    let other = slides
        .iter()
        .find(|s| s.source_part != with_notes.source_part)
        .unwrap();
    let mut pkg = paged_ooxml::opc::OpcPackage::read(&bytes).unwrap();
    let rels = pkg
        .part(&paged_ooxml::rels_part_name(&with_notes.source_part))
        .unwrap()
        .to_vec();
    pkg.set_part(&paged_ooxml::rels_part_name(&other.source_part), rels);
    let found = introduced(Some(&bytes), &pkg.write().unwrap(), Kind::PowerPoint);
    assert!(
        found
            .iter()
            .any(|p| p.contains("notesSlide") && p.contains(": shared by ")),
        "{found:?}"
    );

    // Two charts on one embedded workbook.
    let bytes = fixture("charts");
    let mut pkg = paged_ooxml::opc::OpcPackage::read(&bytes).unwrap();
    let rels = pkg
        .part("ppt/charts/_rels/chart1.xml.rels")
        .unwrap()
        .to_vec();
    pkg.set_part("ppt/charts/_rels/chart2.xml.rels", rels);
    let found = introduced(Some(&bytes), &pkg.write().unwrap(), Kind::PowerPoint);
    assert!(
        found
            .iter()
            .any(|p| p.starts_with("ppt/embeddings/") && p.contains(": shared by ")),
        "{found:?}"
    );
}

/// A duplicated slide owns its parts (slide ADR 726): the copy of a chart
/// slide has its own chart and workbook, the copy of a diagram slide its own
/// five diagram parts, each the bytes of the source's, and the layout stays
/// shared.
#[test]
fn a_duplicated_slide_gets_its_own_chart_and_diagram_parts() {
    let targets = |pkg: &paged_ooxml::opc::OpcPackage, part: &str| -> BTreeMap<String, String> {
        paged_ooxml::Relationships::parse(pkg.part(&paged_ooxml::rels_part_name(part)).unwrap())
            .items
            .iter()
            .map(|r| {
                (
                    r.rel_type.rsplit('/').next().unwrap().to_string(),
                    paged_ooxml::resolve_target(paged_ooxml::part_dir(part), &r.target),
                )
            })
            .collect()
    };
    for (name, owned) in [
        ("charts", vec!["chart"]),
        (
            "smartart",
            vec![
                "diagramData",
                "diagramLayout",
                "diagramQuickStyle",
                "diagramColors",
                "diagramDrawing",
            ],
        ),
    ] {
        let bytes = fixture(name);
        let mut plan = as_is(&bytes);
        let source = plan.slides[0].source_part.clone();
        let copy = plan.slides[0].clone();
        plan.slides.push(copy);
        let out = export(&bytes, &plan).unwrap();
        let pkg = paged_ooxml::opc::OpcPackage::read(&out.bytes).unwrap();
        let ir = pptx_import::import_pptx(&out.bytes).unwrap();
        let dup = ir.slides.last().unwrap().part.clone();
        assert_ne!(dup, source);
        let (a, b) = (targets(&pkg, &source), targets(&pkg, &dup));
        assert_eq!(a["slideLayout"], b["slideLayout"], "{name}: one layout");
        let types =
            paged_ooxml::ContentTypes::parse(pkg.part("[Content_Types].xml").unwrap()).unwrap();
        for t in owned {
            assert_ne!(a[t], b[t], "{name}: {t} is shared");
            assert_eq!(pkg.part(&a[t]), pkg.part(&b[t]), "{name}: {t} is a copy");
            assert_eq!(
                types.content_type_of(&format!("/{}", a[t])),
                types.content_type_of(&format!("/{}", b[t])),
                "{name}: {t} has its source's content type"
            );
        }
        if name == "charts" {
            let (wa, wb) = (targets(&pkg, &a["chart"]), targets(&pkg, &b["chart"]));
            assert_ne!(wa["package"], wb["package"], "one workbook each");
            assert_eq!(pkg.part(&wa["package"]), pkg.part(&wb["package"]));
        }
        // The source slide and everything it names keep their bytes.
        let before = paged_ooxml::opc::OpcPackage::read(&bytes).unwrap();
        for part in a.values().chain([&source]) {
            assert_eq!(before.part(part), pkg.part(part), "{name}: {part}");
        }
    }
}

/// Tags are a slide's own, an embedded object's file is not: the copy of a
/// slide that holds both has its own tags part, with its content type, and
/// names the same embedded file (slide ADR 726).
#[test]
fn a_duplicated_slide_gets_its_own_tags_and_shares_an_embedded_file() {
    const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const CT_TAGS: &str = "application/vnd.openxmlformats-officedocument.presentationml.tags+xml";
    let bytes = fixture("tables");
    let source = as_is(&bytes).slides[0].source_part.clone();
    let rels = paged_ooxml::rels_part_name(&source);
    let mut pkg = paged_ooxml::opc::OpcPackage::read(&bytes).unwrap();
    let text = |pkg: &paged_ooxml::opc::OpcPackage, part: &str| {
        String::from_utf8(pkg.part(part).unwrap().to_vec()).unwrap()
    };
    let r = text(&pkg, &rels).replace(
        "</Relationships>",
        &format!(
            r#"<Relationship Id="rId90" Type="{REL}/tags" Target="../tags/tag1.xml"/><Relationship Id="rId91" Type="{REL}/package" Target="../embeddings/sheet1.xlsx"/></Relationships>"#
        ),
    );
    pkg.set_part(&rels, r.into_bytes());
    let mut types = paged_ooxml::content_types::ContentTypes::parse(
        text(&pkg, "[Content_Types].xml").as_bytes(),
    )
    .unwrap();
    types.add_default(
        "xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    types.add_override("/ppt/tags/tag1.xml", CT_TAGS);
    let types = types.render();
    pkg.set_part("[Content_Types].xml", types.into_bytes());
    pkg.set_part(
        "ppt/tags/tag1.xml",
        br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:tagLst xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:tag name="PROBE" val="1"/></p:tagLst>"#.to_vec(),
    );
    pkg.set_part("ppt/embeddings/sheet1.xlsx", b"not read".to_vec());
    let tagged = pkg.write().unwrap();

    let mut plan = as_is(&tagged);
    let copy = plan.slides[0].clone();
    plan.slides.push(copy);
    let out = export(&tagged, &plan).unwrap();
    let pkg = paged_ooxml::opc::OpcPackage::read(&out.bytes).unwrap();
    let dup = pptx_import::import_pptx(&out.bytes)
        .unwrap()
        .slides
        .last()
        .unwrap()
        .part
        .clone();
    let target = |part: &str, id: &str| {
        let r = paged_ooxml::Relationships::parse(
            pkg.part(&paged_ooxml::rels_part_name(part)).unwrap(),
        );
        paged_ooxml::resolve_target(paged_ooxml::part_dir(part), r.target_of(id).unwrap())
    };
    assert_eq!(target(&source, "rId90"), "ppt/tags/tag1.xml");
    assert_eq!(target(&dup, "rId90"), "ppt/tags/tag2.xml");
    assert_eq!(pkg.part("ppt/tags/tag1.xml"), pkg.part("ppt/tags/tag2.xml"));
    let types = paged_ooxml::ContentTypes::parse(pkg.part("[Content_Types].xml").unwrap()).unwrap();
    assert_eq!(types.content_type_of("/ppt/tags/tag2.xml"), Some(CT_TAGS));
    assert_eq!(target(&source, "rId91"), target(&dup, "rId91"));
}
