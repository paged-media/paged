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

//! # paged-merge — data merge (engine ADR 1350)
//!
//! A document page is the record template: its text frames hold
//! `<<field>>` placeholders, its image placeholders an `@field`. [`merge`]
//! reads the template off the page ([`template`]), lays the records out with
//! paged.data's planner (`data_lower::merge::plan_merge`: one record per
//! page, or as many as the margin box holds, rows or columns first),
//! writes the merged document as ONE batch — the pages it needs, every
//! record's frames with the template's formatting, their text, their images
//! and (for a caller that re-merges) their labels — and reports what it
//! made: the output pages, each record's frames and which of them are
//! overset.
//!
//! It is the one implementation: `paged data merge`, `paged.dataMerge` (a
//! script's `doc.dataMerge`), `paged serve`, the InDesign adapter's
//! `mergeRecords` and the editor's data module all merge through it. The
//! data source is read by [`data_lower::merge_source`], InDesign's rules.
//!
//! Overset (Data Merge never grows a frame): a merged text frame is overset
//! when the engine's layout says so, or when its text, wrapped with the
//! widths the engine's shaper measures in the template's font (an estimate
//! of half an em per character where no font is loaded), takes more lines
//! than the frame holds.

pub mod barcode;
pub mod catalogue;
pub mod compose;
pub mod data_set;
pub mod flow;
pub mod image;
mod inline_picture;
pub mod lowered;
pub mod property;
pub mod rule;
pub mod set_plan;
pub mod table;
pub mod template;
pub mod variable;
pub mod write;

use std::collections::BTreeMap;

use data_core::RecordSet;
use data_lower::merge::{
    merge_overset, merge_words, plan_merge, FrameMetrics, MergeArrange, MergePlan, MergeSpec,
    RecordsPerPage,
};
pub use data_lower::merge_source::{
    read_source, select_records, Delimiter, FieldKind, MergeSource, SourceEncoding, SourceError,
    SourceOptions,
};
use paged_canvas::channel::Mutation;
use paged_canvas::element_selection::ElementId;
use paged_canvas::CanvasModel;
use paged_wire::PageId;
use serde::{Deserialize, Serialize};

pub use catalogue::{
    catalogue, catalogue_of, copies_from_plan, fields_on_page, placed_fields, CatalogueCopy,
};
pub use compose::{compose, ComposeSpec, KeptValue};
pub use flow::{flow_frame_text, margin_box, record_flow};
pub use lowered::{preview_lowered, with_doc_label, write_lowered};
pub use template::{read_template, MergeTemplate, ReadTemplate};
pub use write::{merge_batch, MergeLabel, TemplateUse, WriteOptions, LABEL_KEY};

/// How many records share a page.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PerPage {
    /// One record per page, at the template's own position.
    #[default]
    Single,
    /// As many records as the margin box holds.
    Multiple,
}

/// A data merge's options: what `paged data merge`'s flags fill and a
/// script's option object deserialises into (an unknown key refused).
/// Lengths are points.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct DataMergeOptions {
    /// One record per page (default) or as many as fit.
    pub records_per_page: PerPage,
    /// Multiple records: rows first (default) or columns first.
    pub arrange: MergeArrange,
    /// Multiple records: the space between rows and between columns.
    pub row_spacing: f64,
    pub column_spacing: f64,
    /// Remove Blank Lines for Empty Fields.
    pub remove_blank_lines: bool,
    /// The records to merge: all (default), one record number, or a range
    /// list (`1-3, 7`), 1-based.
    pub records: Option<String>,
    /// Consume the template page (default: it holds the first output page)
    /// or keep it and merge onto new pages after it.
    pub template: TemplateUse,
    /// The template page: its id, or its 1-based number (default the
    /// first page).
    pub page: Option<String>,
    /// How image fields fit their frame (an IDML fitting:
    /// `Proportionally`, the default, `FillProportionally`, `Centered`,
    /// `ContentToFrame`).
    pub fit: Option<String>,
    /// Image placeholders beyond the document's own: frame id → field.
    pub image_fields: BTreeMap<String, String>,
    /// How the data source is read (a `source` merge).
    pub delimiter: Option<Delimiter>,
    pub encoding: SourceEncoding,
    // What a caller that re-merges into a live document passes (paged.data
    // in the editor); no command-line flag sets them.
    /// Only these template frames (ids).
    pub frames: Option<Vec<String>>,
    /// Label every merged frame. The frames an earlier merge of this name
    /// made are removed in the same step, and the pages it added that hold
    /// nothing else.
    pub label: Option<MergeLabel>,
    /// The template a previous merge consumed, used when the page no
    /// longer holds it.
    pub stored_template: Option<MergeTemplate>,
    /// The base relative image references resolve against (a `records`
    /// merge; a `source` merge resolves them beside the data source).
    pub image_base: Option<String>,
}

/// One merged frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergedFrameReport {
    /// The template frame it copies (index).
    pub template: usize,
    pub element: ElementId,
    pub story_id: Option<String>,
    pub overset: bool,
    /// The image reference it was given, resolved against the base.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    /// The references of the pictures standing in its text, resolved so.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pictures: Vec<String>,
}

/// One merged record.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergedRecordReport {
    /// Its index among the merged records.
    pub record: usize,
    /// Its 1-based number in the data source.
    pub number: usize,
    /// The output page it is on (0-based).
    pub page: usize,
    pub frames: Vec<MergedFrameReport>,
}

/// What a merge made.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeReport {
    pub ok: bool,
    /// The output pages' ids, in order.
    pub pages: Vec<String>,
    pub records: Vec<MergedRecordReport>,
    /// The merged records (indexes) with an overset text frame.
    pub overset: Vec<usize>,
    /// Undo steps the merge took (0 or 1).
    pub undo_steps: usize,
    pub plan: Option<MergePlan>,
    /// The template merged, as a later merge may pass it back.
    pub template: Option<MergeTemplate>,
    pub diagnostics: Vec<String>,
}

impl MergeReport {
    fn failed(diagnostics: Vec<String>) -> MergeReport {
        MergeReport {
            ok: false,
            pages: Vec::new(),
            records: Vec::new(),
            overset: Vec::new(),
            undo_steps: 0,
            plan: None,
            template: None,
            diagnostics,
        }
    }
}

/// The records a merge takes: a data source's, or a record set given whole.
pub enum Records<'a> {
    Source(&'a MergeSource),
    Set(&'a RecordSet),
}

pub use data_core::RecordSet as MergeRecords;

/// Records given whole, as JSON: paged.data's record set (`{schema,
/// columns, row_count}`), or a table of text (`{fields: [name…], rows:
/// [[value…]…]}`, an empty value null). Every value merges as its text.
pub fn records_from_json(value: serde_json::Value) -> Result<RecordSet, String> {
    if value.get("schema").is_some() {
        return serde_json::from_value(value).map_err(|e| format!("records: {e}"));
    }
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Table {
        fields: Vec<String>,
        #[serde(default)]
        rows: Vec<Vec<serde_json::Value>>,
    }
    let table: Table = serde_json::from_value(value).map_err(|e| {
        format!("records are {{schema, columns, row_count}} or {{fields, rows}}: {e}")
    })?;
    let text = |v: &serde_json::Value| match v {
        serde_json::Value::Null => String::new(),
        serde_json::Value::String(s) => s.clone(),
        other => other.to_string(),
    };
    let source = MergeSource {
        rows: table
            .rows
            .iter()
            .map(|r| {
                let mut row: Vec<String> = r.iter().map(text).collect();
                row.resize(table.fields.len(), String::new());
                row
            })
            .collect(),
        fields: table.fields,
        delimiter: Delimiter::Comma,
        encoding: SourceEncoding::Utf8,
        diagnostics: Vec::new(),
    };
    Ok(source.record_set())
}

/// The page id `page` names (an id, or a 1-based number), or the first
/// page.
pub fn template_page(model: &CanvasModel, page: Option<&str>) -> Result<String, String> {
    let pages = model.pages();
    let pick = match page.map(str::trim).filter(|p| !p.is_empty()) {
        None => pages.first(),
        Some(p) => match p.trim_start_matches('#').parse::<usize>() {
            Ok(n) if n >= 1 => pages.get(n - 1),
            _ => pages.iter().find(|s| s.self_id == p),
        },
    };
    pick.map(|p| p.self_id.clone()).ok_or_else(|| match page {
        Some(p) => format!("the document has no page {p:?}"),
        None => "the document has no page".into(),
    })
}

/// The half-an-em-per-character estimate a host without fonts measures
/// with.
fn estimate(word: &str, size_pt: f64) -> f64 {
    word.chars().count() as f64 * size_pt * 0.5
}

/// What removes the earlier run of the merge `name`: its frames, found by
/// their labels, each with its story, and the pages it added that hold
/// nothing else.
fn earlier_run(model: &CanvasModel, name: &str) -> Vec<Mutation> {
    let mut frames: Vec<&str> = Vec::new();
    let mut on_added: Vec<&str> = Vec::new();
    for parsed in &model.scene().spreads {
        for (id, labels) in &parsed.spread.labels {
            let label = labels.iter().find(|(key, _)| key == LABEL_KEY);
            let label = label.and_then(|(_, raw)| serde_json::from_str(raw).ok());
            let label: serde_json::Value = label.unwrap_or_default();
            let data = &label["data"];
            if data["kind"] != "merge" || data["merge"] != name {
                continue;
            }
            frames.push(id);
            if data["createdPage"] == true {
                on_added.push(id);
            }
        }
    }
    if frames.is_empty() {
        return Vec::new();
    }
    let mut empty = Vec::new();
    for (index, page) in model.pages().into_iter().enumerate() {
        let items = template::page_items(model, index);
        let is = |of: &[&str], item: &ElementId| of.contains(&item.raw_id());
        if items.iter().any(|i| is(&on_added, i)) && items.iter().all(|i| is(&frames, i)) {
            empty.push(Mutation::DeletePage {
                page_id: PageId(page.self_id),
            });
        }
    }
    let frames = frames.into_iter().map(|id| Mutation::DeleteFrame {
        frame_id: id.to_string(),
        with_story: true,
    });
    frames.chain(empty).collect()
}

/// Merge `records` into the document through the template on the page
/// `options.page` names. Writes one undo step; refuses (writing nothing)
/// when there is no template or the engine refuses the batch.
pub fn merge(
    model: &mut CanvasModel,
    records: Records<'_>,
    options: &DataMergeOptions,
) -> MergeReport {
    let mut diagnostics = Vec::new();
    // The records, selected.
    let (set, numbers) = match records {
        Records::Source(source) => {
            diagnostics.extend(source.diagnostics.iter().cloned());
            let picked =
                match select_records(options.records.as_deref().unwrap_or(""), source.rows.len()) {
                    Ok(p) => p,
                    Err(e) => return MergeReport::failed(vec![e]),
                };
            (
                source.record_set_of(&picked),
                picked.iter().map(|i| i + 1).collect::<Vec<_>>(),
            )
        }
        Records::Set(set) => {
            let picked =
                match select_records(options.records.as_deref().unwrap_or(""), set.row_count) {
                    Ok(p) => p,
                    Err(e) => return MergeReport::failed(vec![e]),
                };
            let selected = if picked.len() == set.row_count {
                set.clone()
            } else {
                RecordSet {
                    schema: set.schema.clone(),
                    columns: set
                        .columns
                        .iter()
                        .map(|c| picked.iter().filter_map(|&r| c.get(r).cloned()).collect())
                        .collect(),
                    row_count: picked.len(),
                }
            };
            (selected, picked.iter().map(|i| i + 1).collect())
        }
    };

    // The template: read off its page, else the one a previous merge
    // consumed.
    let page_id = match options
        .stored_template
        .as_ref()
        .filter(|_| options.page.is_none())
        .map(|t| Ok(t.page_id.clone()))
        .unwrap_or_else(|| template_page(model, options.page.as_deref()))
    {
        Ok(p) => p,
        Err(e) => return MergeReport::failed(vec![e]),
    };
    let read = read_template(
        model,
        &ReadTemplate {
            page_id: &page_id,
            image_fields: &options.image_fields,
            frames: options.frames.as_deref(),
        },
    );
    let (template, template_present) = match (read, &options.stored_template) {
        (Ok(t), _) => (t, true),
        (Err(_), Some(stored)) if options.template == TemplateUse::Consume => {
            (stored.clone(), false)
        }
        (Err(e), _) => return MergeReport::failed(vec![e]),
    };

    let spec = MergeSpec {
        margin_box: template.spec.margin_box,
        frames: template.spec.frames.clone(),
        records_per_page: match options.records_per_page {
            PerPage::Single => RecordsPerPage::Single,
            PerPage::Multiple => RecordsPerPage::Multiple {
                arrange: options.arrange,
                row_spacing_pt: options.row_spacing,
                column_spacing_pt: options.column_spacing,
            },
        },
        remove_blank_lines: options.remove_blank_lines,
    };
    let plan = plan_merge(&spec, &set);
    diagnostics.extend(plan.diagnostics.iter().cloned());
    if plan.records.is_empty() {
        diagnostics.push("no records to merge".into());
        return MergeReport {
            ok: true,
            plan: Some(plan),
            template: Some(template),
            ..MergeReport::failed(diagnostics)
        };
    }

    let label = options.label.as_ref();
    let clear = label.map_or_else(Vec::new, |l| earlier_run(model, &l.merge));
    let write = WriteOptions {
        template: options.template,
        image_base: options.image_base.as_deref(),
        fit: options.fit.as_deref(),
        label,
        clear: &clear,
        template_present,
        remove_blank_lines: options.remove_blank_lines,
    };
    let batch = merge_batch(&plan, &template, &write);
    let outcome = match model.apply_mutation(&batch) {
        Ok(o) => o,
        Err(e) => {
            diagnostics.push(format!("the engine refused the merge: {e:?}"));
            return MergeReport {
                plan: Some(plan),
                template: Some(template),
                ..MergeReport::failed(diagnostics)
            };
        }
    };

    // The output pages: from the template on, or after it.
    let ids: Vec<String> = model.pages().into_iter().map(|p| p.self_id).collect();
    let at = ids.iter().position(|p| *p == template.page_id).unwrap_or(0);
    let from = match options.template {
        TemplateUse::Consume => at,
        TemplateUse::Keep => at + 1,
    };
    let pages: Vec<String> = ids
        .iter()
        .skip(from)
        .take(plan.page_count)
        .cloned()
        .collect();
    if pages.len() != plan.page_count {
        diagnostics.push(format!(
            "expected {} output pages, found {}",
            plan.page_count,
            pages.len()
        ));
    }

    // Overset: the words measured in each template frame's font, and the
    // layout's own word.
    let words = merge_words(&plan, template.frames.len());
    let metrics: Vec<FrameMetrics> = template
        .frames
        .iter()
        .enumerate()
        .map(|(i, f)| {
            // The words of one font tell nothing of a text in several: there
            // the layout alone says what is overset.
            if !f.varying.is_empty() {
                return FrameMetrics::default();
            }
            let advances = words
                .get(i)
                .map(|ws| {
                    ws.iter()
                        .map(|w| {
                            let measured = model
                                .measure_text(
                                    &f.font.family,
                                    f.font.style.as_deref(),
                                    w,
                                    f.font.size_pt as f32,
                                )
                                .map(|m| f64::from(m.advance));
                            (
                                w.clone(),
                                measured.unwrap_or_else(|| estimate(w, f.font.size_pt)),
                            )
                        })
                        .collect()
                })
                .unwrap_or_default();
            FrameMetrics {
                leading_pt: f.font.leading_pt,
                advances,
            }
        })
        .collect();
    let measured = merge_overset(&plan, &metrics);
    let laid_out = model.built().diagnostics.overset_story_ids();
    let minted: BTreeMap<String, (ElementId, Option<String>)> = outcome
        .minted
        .into_iter()
        .filter_map(|m| Some((m.handle?, (m.element, m.story_id))))
        .collect();

    let mut records = Vec::with_capacity(plan.records.len());
    let mut overset = Vec::new();
    for (r, rec) in plan.records.iter().enumerate() {
        let mut frames = Vec::with_capacity(rec.frames.len());
        for (k, f) in rec.frames.iter().enumerate() {
            let Some((element, story_id)) =
                minted.get(&write::frame_handle(rec.record, f.template))
            else {
                diagnostics.push(format!(
                    "record {} frame {} was not minted",
                    rec.record, f.template
                ));
                continue;
            };
            let over = measured
                .get(r)
                .and_then(|m| m.get(k))
                .copied()
                .unwrap_or(false)
                || story_id.as_ref().is_some_and(|s| laid_out.contains(s));
            frames.push(MergedFrameReport {
                template: f.template,
                element: element.clone(),
                story_id: story_id.clone(),
                overset: over,
                image: f
                    .image
                    .as_deref()
                    .map(|i| write::image_uri(i, options.image_base.as_deref())),
                pictures: f
                    .pictures
                    .iter()
                    .map(|p| write::image_uri(&p.image, options.image_base.as_deref()))
                    .collect(),
            });
        }
        if frames.iter().any(|f| f.overset) {
            overset.push(rec.record);
        }
        records.push(MergedRecordReport {
            record: rec.record,
            number: numbers.get(rec.record).copied().unwrap_or(rec.record + 1),
            page: rec.page,
            frames,
        });
    }
    if !overset.is_empty() {
        diagnostics.push(format!("{} record(s) overset", overset.len()));
    }
    MergeReport {
        ok: true,
        pages,
        records,
        overset,
        undo_steps: 1,
        plan: Some(plan),
        template: Some(template),
        diagnostics,
    }
}
