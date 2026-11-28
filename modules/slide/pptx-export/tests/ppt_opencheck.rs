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

/// FNV-1a, 64 bit, of a written file.
fn hash(bytes: &[u8]) -> String {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    for b in bytes {
        h = (h ^ u64::from(*b)).wrapping_mul(0x0000_0100_0000_01b3);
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

/// The cases PowerPoint does not take cleanly, each a writer fault that is
/// open: the recording must show them refused (a fix records the lane
/// again and takes the case off this list).
///
/// - `duplicate-chart-slide`, `duplicate-diagram-slide`: a duplicated slide
///   shares its chart part, or its diagram's data and drawing parts, with
///   the slide it was copied from. PowerPoint loads the deck and then
///   refuses the next file it is given. The package check names the fault
///   (`… shared by … and …`), so these cases are written unchecked.
const KNOWN_REFUSED: [&str; 2] = ["duplicate-chart-slide", "duplicate-diagram-slide"];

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

/// [`planned`] for a case of [`KNOWN_REFUSED`]: written without the package
/// check, which must find the fault.
fn planned_with_a_known_fault(
    name: &str,
    fault: &str,
    change: impl FnOnce(&mut ExportPlan),
) -> Vec<u8> {
    let bytes = fixture(name);
    let mut plan = as_is(&bytes);
    change(&mut plan);
    let out = pptx_export::export(&bytes, &plan).unwrap();
    let found = support::package_check::introduced(
        Some(&bytes),
        &out.bytes,
        support::package_check::Kind::PowerPoint,
    );
    assert!(
        !found.is_empty() && found.iter().all(|p| p.contains(fault)),
        "{name}: expected only {fault:?}, found {found:?}"
    );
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
            planned_with_a_known_fault("charts", "shared by", |plan| {
                let copy = plan.slides[0].clone();
                plan.slides.push(copy);
            }),
        ),
        (
            "duplicate-diagram-slide",
            "smartart",
            planned_with_a_known_fault("smartart", "shared by", |plan| {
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
#[ignore = "maintainer: writes the open-check lane's Paged decks"]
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
#[ignore = "maintainer: records the open-check lane after ppt-opencheck.sh"]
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
        if KNOWN_REFUSED.contains(name) {
            assert_eq!(
                (r[2], r[3]),
                ("no", "yes"),
                "{name}: PowerPoint takes it now; take it off KNOWN_REFUSED"
            );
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
    assert!(gated >= 6, "{gated} cases gate");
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
