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

//! Protocol 91 (engine ADR 1389): revisions, provenance and dry-run reads.
//! A local value cleared back to its styles' in one undo step; where each
//! property's value comes from, for text runs, items and style definitions;
//! what a style reaches and what a change of it moves; overset text's lines;
//! the face that sets a missing one; the document's text defaults; and the
//! findings and revision of an export. On the X-Ray fixture
//! (`document_xray`): `Base` ← `Body` ← `Head`, `Emph`, `Box` ← `BoxChild`.

use paged_canvas::channel::{CheckJob, ExportPdfWireOptions, Mutation, TextDefaults};
use paged_canvas::explain::{ExplainAspect, Explanation, PropertyFact, ValueSource};
use paged_canvas::export::CanvasExportSession;
use paged_canvas::preview::PreviewQuery;
use paged_canvas::provenance::{ProvenanceItem, ProvenanceQuery, StyleChange, StyleImpactQuery};
use paged_canvas::{CanvasModel, ElementId, PageId};
use serde_json::json;

use crate::document_xray::{caret, model};

fn mutation(op: &str, args: serde_json::Value) -> Mutation {
    serde_json::from_value(json!({ "op": op, "args": args })).expect("a wire mutation")
}

fn clear(address: &str, path: &str) -> Mutation {
    mutation("clearProperty", json!({ "address": address, "path": path }))
}

fn fact<'a>(x: &'a Explanation, name: &str) -> &'a PropertyFact {
    x.text
        .as_ref()
        .expect("text facts")
        .properties
        .iter()
        .find(|p| p.property == name)
        .unwrap_or_else(|| panic!("no {name}"))
}

fn style_of(source: &ValueSource) -> (String, u32) {
    match source {
        ValueSource::Style { style, depth } => (style.name.clone(), *depth),
        other => panic!("not a style: {other:?}"),
    }
}

fn provenance(
    m: &CanvasModel,
    address: &str,
    paths: &[&str],
) -> paged_canvas::provenance::PropertyProvenance {
    let report = m.provenance(&ProvenanceQuery {
        items: vec![ProvenanceItem {
            address: address.into(),
            paths: paths.iter().map(|p| p.to_string()).collect(),
        }],
    });
    assert_eq!(report.doc_id, "xray");
    assert_eq!(report.revision, m.document_revision());
    report.items.into_iter().next().expect("one answer")
}

// ───────────────────────────────────────────────────────── clearProperty

#[test]
fn clearing_a_local_size_returns_the_text_to_its_style_in_one_undo_step() {
    let mut m = model();
    // " big" (10..14) is 14 pt locally, over Base's 10.
    assert_eq!(
        fact(
            &m.explain(&caret("st1", 12), ExplainAspect::All),
            "pointSize"
        )
        .source,
        ValueSource::Character
    );
    let before = m.document_revision();
    m.apply_mutation(&clear("storyRange:st1@10..14", "characterFontSize"))
        .expect("cleared");
    assert!(
        m.document_revision() > before,
        "the revision moves with the write"
    );
    let x = m.explain(&caret("st1", 12), ExplainAspect::All);
    let size = fact(&x, "pointSize");
    assert_eq!(size.value, json!(10.0));
    assert_eq!(style_of(&size.source), ("Base".into(), 1));
    assert_eq!(size.path.as_deref(), Some("characterFontSize"));
    // One step back is the local value again.
    m.undo().expect("undo");
    let x = m.explain(&caret("st1", 12), ExplainAspect::All);
    assert_eq!(fact(&x, "pointSize").value, json!(14.0));
    assert_eq!(fact(&x, "pointSize").source, ValueSource::Character);
}

#[test]
fn clearing_works_on_items_and_style_definitions_and_inside_a_batch() {
    let mut m = model();
    // r2 is filled blue on the item itself.
    let fill = |m: &CanvasModel, id: &str| {
        m.explain(&ElementId::Rectangle(id.into()), ExplainAspect::All)
            .appearance
            .into_iter()
            .find(|f| f.property == "fillColor")
            .expect("a fill fact")
    };
    assert_eq!(fill(&m, "r2").source, ValueSource::Item);
    // Head sets 18 pt itself; cleared, it takes Base's 10 through Body.
    m.apply_mutation(&mutation(
        "batch",
        json!({ "ops": [
            { "op": "clearProperty", "args": { "address": "rectangle:r2", "path": "frameFillColor" } },
            { "op": "clearProperty", "args": { "address": "style:paragraph/Head", "path": "characterFontSize" } },
        ]}),
    ))
    .expect("both cleared");
    assert_eq!(fill(&m, "r2").source, ValueSource::Default);
    let head = m.explain(&caret("st1", 16), ExplainAspect::All);
    assert_eq!(fact(&head, "pointSize").value, json!(10.0));
    assert_eq!(
        style_of(&fact(&head, "pointSize").source),
        ("Base".into(), 2)
    );
    // The batch is one step.
    m.undo().expect("undo");
    assert_eq!(fill(&m, "r2").source, ValueSource::Item);
    let head = m.explain(&caret("st1", 16), ExplainAspect::All);
    assert_eq!(fact(&head, "pointSize").value, json!(18.0));
}

#[test]
fn a_property_with_no_unset_state_cannot_be_cleared() {
    let mut m = model();
    let revision = m.document_revision();
    let err = m
        .apply_mutation(&clear("storyRange:st1@0..5", "paragraphHyphenation"))
        .expect_err("a switch the paragraph always carries");
    assert!(err.to_string().contains("no local value to clear"), "{err}");
    assert!(m
        .apply_mutation(&clear("storyRange:st1@0..5", "content"))
        .is_err());
    assert!(m
        .apply_mutation(&clear("rectangle:r2", "noSuchPath"))
        .is_err());
    assert_eq!(m.document_revision(), revision, "a refusal writes nothing");
}

// ───────────────────────────────────────────────────────────── provenance

#[test]
fn provenance_answers_each_run_of_a_mixed_range_by_path() {
    let m = model();
    let p = provenance(
        &m,
        "storyRange:st1@6..14",
        &["characterFontSize", "fillColor", "bogus"],
    );
    assert!(p.found, "{p:?}");
    assert!(p.mixed);
    assert_eq!(p.unknown, ["bogus"]);
    // The range's first character: "emph", blue from Emph.
    assert_eq!(p.facts.len(), 2);
    let names: Vec<_> = p.facts.iter().map(|f| f.property.as_str()).collect();
    assert_eq!(names, ["pointSize", "fillColor"]);
    // Two runs: "emph" (6..10) and " big" (10..14), each with only the asked facts.
    assert_eq!(p.runs.len(), 2);
    assert_eq!((p.runs[0].start, p.runs[0].end), (6, 10));
    assert_eq!((p.runs[1].start, p.runs[1].end), (10, 14));
    assert_eq!(
        p.runs[0].character_style.as_ref().map(|s| s.name.as_str()),
        Some("Emph")
    );
    let size = |i: usize| {
        p.runs[i]
            .properties
            .iter()
            .find(|f| f.property == "pointSize")
            .unwrap()
            .clone()
    };
    assert_eq!(style_of(&size(0).source), ("Base".into(), 1));
    assert_eq!(size(1).source, ValueSource::Character);
    assert_eq!(size(1).value, json!(14.0));
    assert_eq!(p.runs[1].overrides, 1);
    assert!(p.runs.iter().all(|r| r.properties.len() == 2));
}

#[test]
fn provenance_reads_style_definitions_items_and_refuses_what_it_does_not_answer() {
    let m = model();
    // A style definition: depth 0 is the style itself.
    let head = provenance(&m, "style:paragraph/Head", &[]);
    assert!(head.found, "{head:?}");
    let by = |p: &paged_canvas::provenance::PropertyProvenance, path: &str| {
        p.facts
            .iter()
            .find(|f| f.path.as_deref() == Some(path))
            .cloned()
            .unwrap_or_else(|| panic!("no {path}"))
    };
    assert_eq!(
        style_of(&by(&head, "characterFontSize").source),
        ("Head".into(), 0)
    );
    assert_eq!(
        style_of(&by(&head, "characterFillColor").source),
        ("Body".into(), 1)
    );
    assert_eq!(
        style_of(&by(&head, "paragraphSpaceAfter").source),
        ("Base".into(), 2)
    );
    assert_eq!(by(&head, "characterTracking").source, ValueSource::Default);
    let chain: Vec<_> = head.styles[0]
        .chain
        .iter()
        .map(|s| s.name.as_str())
        .collect();
    assert_eq!(chain, ["Head", "Body", "Base"]);
    // A style named by its name answers as by its id.
    assert!(provenance(&m, "style:character/Emph", &["characterFillColor"]).found);
    // An item: its fill from the object style its style is based on.
    let r1 = provenance(&m, "rectangle:r1", &["frameFillColor"]);
    assert_eq!(r1.facts.len(), 1);
    assert_eq!(style_of(&r1.facts[0].source), ("Box".into(), 1));
    // A text frame answers its appearance and its text's facts.
    let tf1 = provenance(&m, "textFrame:tf1", &["frameStrokeWeight", "pointSize"]);
    assert_eq!(tf1.facts.len(), 2, "{tf1:?}");
    // What it does not answer, it says.
    let swatch = provenance(&m, "swatch:Color/Black", &[]);
    assert!(!swatch.found && swatch.error.is_some());
    let nothing = provenance(&m, "rectangle:gone", &[]);
    assert!(!nothing.found && nothing.error.is_some());
    assert!(provenance(&m, "not an address @@", &[]).error.is_some());
}

// ──────────────────────────────────────────────────────────── style impact

#[test]
fn style_impact_counts_uses_and_the_uses_that_override_the_changed_property() {
    let m = model();
    let revision = m.document_revision();
    let impact = |path: Option<&str>, value: serde_json::Value| {
        m.style_impact(&StyleImpactQuery {
            style: "style:paragraph/Body".into(),
            change: path.map(|p| StyleChange {
                path: p.into(),
                value: value.clone(),
            }),
            ticket: Some(7),
        })
    };
    // No change: the uses, and those with any local override (" big").
    let plain = impact(None, json!(null));
    assert!(plain.found, "{plain:?}");
    assert_eq!(plain.uses, 2, "Body's paragraph and Head's");
    assert_eq!(plain.overriding_uses, 1);
    assert_eq!(plain.overriding_basis, "anyOverride");
    assert_eq!(plain.pages, [0]);
    assert_eq!(plain.ticket, Some(7));
    assert!(!plain.applied && plain.changed_pages.is_empty());
    // A size change: " big" keeps its 14 pt, Head its 18 — both override.
    let size = impact(Some("characterFontSize"), json!(20));
    assert_eq!(size.overriding_uses, 2);
    assert_eq!(size.overriding_basis, "path");
    assert!(size.applied, "{size:?}");
    assert_eq!(size.changed_pages, [0], "the page of the text moves");
    assert_eq!(size.page_count_delta, 0);
    // A colour change: Body sets it itself; Emph's run is a character
    // style over it.
    let colour = impact(Some("characterFillColor"), json!("Color/Black"));
    assert_eq!(colour.overriding_uses, 1);
    // The document is untouched by a dry run.
    assert_eq!(m.document_revision(), revision);
    assert_eq!(size.revision, revision);
    assert_eq!(
        fact(
            &m.explain(&caret("st1", 3), ExplainAspect::All),
            "pointSize"
        )
        .value,
        json!(10.0)
    );
    // A value the path does not take is a refusal, said.
    let bad = impact(Some("characterFontSize"), json!("huge"));
    assert!(!bad.applied && bad.refused.is_some());
    // Not a style.
    let not = m.style_impact(&StyleImpactQuery {
        style: "rectangle:r1".into(),
        change: None,
        ticket: None,
    });
    assert!(!not.found && not.error.is_some());
}

/// The fixture names colours it does not define (`Color/Red` draws
/// nothing): a swatch that draws, for the writes whose pixels must change.
fn with_ink(mut m: CanvasModel) -> CanvasModel {
    m.apply_mutation(&mutation(
        "createSwatch",
        json!({ "spec": { "selfId": "Color/Ink", "name": "Ink", "space": "CMYK", "value": [0, 100, 100, 0] } }),
    ))
    .expect("a swatch");
    m
}

#[test]
fn an_object_style_reaches_its_items() {
    let m = with_ink(model());
    let impact = m.style_impact(&StyleImpactQuery {
        style: "style:object/Box".into(),
        change: Some(StyleChange {
            path: "frameFillColor".into(),
            value: json!("Color/Ink"),
        }),
        ticket: None,
    });
    assert_eq!(impact.uses, 1, "r1, through BoxChild");
    assert_eq!(impact.overriding_uses, 0);
    assert_eq!(impact.changed_pages, [0]);
}

#[test]
fn a_dry_run_that_changes_nothing_changes_no_page() {
    let m = with_ink(model());
    let nothing = m.preview(&PreviewQuery {
        mutation: mutation("batch", json!({ "ops": [] })),
        items: Vec::new(),
        story: None,
        snapshot: None,
    });
    assert!(nothing.applied);
    assert!(
        nothing.changed_pages.is_empty(),
        "{:?}",
        nothing.changed_pages
    );
    assert_eq!(nothing.page_count_delta, 0);
    let fill = m.preview(&PreviewQuery {
        mutation: mutation(
            "set",
            json!({ "address": "rectangle:r2", "path": "frameFillColor", "value": { "type": "colorRef", "value": "Color/Ink" } }),
        ),
        items: Vec::new(),
        story: None,
        snapshot: None,
    });
    assert!(fill.applied, "{:?}", fill.refused);
    assert_eq!(fill.changed_pages, [0]);
}

/// Direct Layout 18.15: a section's folios before it is made. The dry run
/// of `insertSection` answers the copy's page names, the engine's own
/// numbering (27 in lower letters is "aa", the bijective base 26), and the
/// document keeps its own.
#[test]
fn a_section_dry_run_answers_the_folios_it_would_give() {
    let mut m = model();
    for _ in 0..2 {
        m.apply_mutation(&mutation("insertPage", json!({ "afterPageId": null })))
            .expect("a page");
    }
    let names = |m: &CanvasModel| m.pages().into_iter().map(|p| p.name).collect::<Vec<_>>();
    assert_eq!(names(&m), ["1", "2", "3"]);
    let second = m.pages()[1].self_id.clone();
    let section = m.preview(&PreviewQuery {
        mutation: mutation(
            "insertSection",
            json!({ "atPage": second, "prefix": "B-", "numberingStyle": "LowerLetters", "startAt": 27 }),
        ),
        items: Vec::new(),
        story: None,
        snapshot: None,
    });
    assert!(section.applied, "{:?}", section.refused);
    assert_eq!(section.folios, ["1", "B-aa", "B-ab"]);
    assert_eq!(names(&m), ["1", "2", "3"]);
    let roman = m.preview(&PreviewQuery {
        mutation: mutation(
            "insertSection",
            json!({ "atPage": second, "numberingStyle": "UpperRoman", "startAt": 4 }),
        ),
        items: Vec::new(),
        story: None,
        snapshot: None,
    });
    assert_eq!(roman.folios, ["1", "IV", "V"]);
}

// ────────────────────────────────────────────────────────── overset lines

#[test]
fn overset_text_says_how_many_lines_it_would_set_and_shows_the_first() {
    let m = model();
    let all = m.explain(&ElementId::TextFrame("tf3".into()), ExplainAspect::All);
    let flow = all.flow.expect("flow facts");
    assert!(flow.overset);
    assert_eq!(
        flow.overset_lines, None,
        "only the overset aspect lays it out"
    );
    let x = m.explain(&ElementId::TextFrame("tf3".into()), ExplainAspect::Overset);
    let flow = x.flow.expect("flow facts");
    let lines = flow.overset_lines.expect("counted");
    assert!(lines >= 2, "{lines}");
    assert!(!flow.overset_preview.is_empty());
    assert!(flow.overset_preview.len() <= 3);
    // The first hidden line starts where the placed text stops.
    let text: String =
        "Threaded text runs from the first frame into the second and on past it. ".repeat(12);
    let from = flow.overset_from.expect("an overset start") as usize;
    let rest: String = text.chars().skip(from).collect();
    assert!(
        rest.starts_with(flow.overset_preview[0].as_str()),
        "{:?} / {rest:?}",
        flow.overset_preview[0]
    );
    // Nothing of the document moved.
    assert_eq!(x.revision, all.revision);
}

// ──────────────────────────────────────────────────────────────── fonts

#[test]
fn a_missing_face_names_the_face_that_sets_it_instead() {
    let mut m = model();
    assert!(m.font_alerts().is_empty(), "the fixture asks for no family");
    m.apply_mutation(&mutation(
        "set",
        json!({ "address": "storyRange:st1@0..5", "path": "characterFontFamily", "value": { "type": "text", "value": "Nowhere Grotesk" } }),
    ))
    .expect("set");
    let fonts = m.fonts();
    let missing = fonts
        .iter()
        .find(|f| f.family == "Nowhere Grotesk")
        .expect("the family is listed");
    assert!(missing.is_missing);
    assert_eq!(missing.faces.len(), 1);
    let face = &missing.faces[0];
    assert!(face.substituted);
    assert_eq!(face.resolved_family.as_deref(), Some("Inter"));
    assert!(face.resolved_style.is_some());
    assert_eq!(face.runs, 1);
    let alerts = m.font_alerts();
    assert_eq!(alerts.len(), 1);
    assert_eq!(alerts[0].family, "Nowhere Grotesk");
    assert_eq!(alerts[0].resolved_family.as_deref(), Some("Inter"));
    assert_eq!(
        m.handle().font_alerts,
        alerts,
        "the load's handle carries them"
    );
}

// ──────────────────────────────────────────────────────── text defaults

#[test]
fn text_defaults_set_new_text_frames_are_undoable_and_saved() {
    let mut m = model();
    assert!(m.document_meta().text_defaults.is_empty());
    let revision = m.document_revision();
    m.apply_mutation(&mutation(
        "setTextDefaults",
        json!({ "paragraphStyle": "ParagraphStyle/Body", "pointSize": 11.0 }),
    ))
    .expect("set");
    assert!(
        m.document_revision() > revision,
        "a label write is a change"
    );
    let want = TextDefaults {
        paragraph_style: Some("ParagraphStyle/Body".into()),
        point_size: Some(11.0),
        ..TextDefaults::default()
    };
    assert_eq!(m.document_meta().text_defaults, want);
    // A new frame's text starts in them.
    let out = m
        .apply_mutation(&Mutation::InsertTextFrame {
            page_id: PageId("p1".into()),
            bounds: (500.0, 48.0, 560.0, 260.0),
        })
        .expect("insert");
    let frame = out.created_id.expect("a frame");
    let x = m.explain(&frame, ExplainAspect::All);
    let text = x.text.as_ref().expect("the new story's facts");
    assert_eq!(text.paragraph_style.chain[0].name, "Body");
    assert_eq!(fact(&x, "pointSize").value, json!(11.0));
    assert_eq!(fact(&x, "pointSize").source, ValueSource::Character);
    // Saved with the document.
    let bytes = m.export_idml().expect("export");
    let back = CanvasModel::load("again", &bytes, Default::default()).expect("reload");
    assert_eq!(back.document_meta().text_defaults, want);
    // Undo the insert, then the defaults: one step each.
    m.undo().expect("undo insert");
    m.undo().expect("undo defaults");
    assert!(m.document_meta().text_defaults.is_empty());
}

// ──────────────────────────────────────────────────────────────── export

#[test]
fn an_export_names_the_item_a_finding_is_about_and_echoes_its_job() {
    let mut m = model();
    let (mut session, pages) =
        CanvasExportSession::begin(&m, &ExportPdfWireOptions::default()).expect("begin");
    let job = CheckJob {
        kind: "pdf".into(),
        profile: Some("press".into()),
        ..CheckJob::default()
    };
    session.set_job(Some(job.clone()));
    let begun = m.document_revision();
    assert_eq!(session.revision(), ("xray", begun));
    // An edit after the begin does not move what the export holds for.
    m.apply_mutation(&clear("rectangle:r2", "frameFillColor"))
        .expect("an edit meanwhile");
    assert!(m.document_revision() > begun);
    for _ in 0..pages {
        session.export_next_page().expect("page");
    }
    let done = session.finish().expect("finish");
    assert_eq!(done.job, Some(job));
    assert_eq!((done.doc_id.as_str(), done.revision), ("xray", begun));
    let overset = done
        .findings
        .iter()
        .find(|f| f.code == "overset_text_dropped")
        .expect("st2 is overset");
    assert_eq!(overset.item, Some(ElementId::TextFrame("tf3".into())));
}
