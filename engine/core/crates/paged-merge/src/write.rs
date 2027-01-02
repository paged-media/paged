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

//! The plan as mutations: one batch that adds the pages a merge needs,
//! names them, and puts every record's frames on them — one undo step.
//!
//! Template frames are not copied: a placeholder is a hyperlink source, and
//! a copy of its story would carry it. Each merged frame is minted fresh at
//! its planned bounds, and the template's story-level and frame-level
//! formatting is set on it; what varies inside the template's text is set on
//! the stretch of the merged text it became.

use data_lower::merge::{Bounds, MergePlan};
use paged_canvas::channel::Mutation;
use paged_canvas::element_selection::ElementId;
use paged_mutate::{PropertyPath, Value};
use paged_wire::PageId;
use serde::{Deserialize, Serialize};

use crate::inline_picture;
use crate::template::{
    cuts_of, is_paragraph_path, CopiedProperty, MergeTemplate, TemplateFrame, VaryingProperty,
    DEFAULT_SIZE_PT,
};

/// The plugin-metadata key a merged frame's label is written under: paged.data's.
pub const LABEL_KEY: &str = "x-paged:media.paged.data";

/// Whether the template page holds the first output page (its merge frames
/// removed, as in InDesign's merged document) or stays as it is with the
/// output on new pages after it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TemplateUse {
    #[default]
    Consume,
    Keep,
}

/// What a merged frame's label names, so a later merge of the same name
/// finds and replaces what this one wrote.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MergeLabel {
    /// The merge's id.
    pub merge: String,
    /// The data query its records came from.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub query: Option<String>,
    /// Each record's key, by its row in the record set (data ADR 572): a
    /// merged frame's label names the record it shows by its key, so it
    /// is found again after the source's rows move. Empty: no keys.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub keys: Vec<String>,
    /// The revision of the query result the records are (data ADR 572).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<u64>,
}

/// How the batch is written.
#[derive(Debug, Clone, Default)]
pub struct WriteOptions<'a> {
    pub template: TemplateUse,
    /// The base a relative image reference resolves against.
    pub image_base: Option<&'a str>,
    /// The fitting of image fields (`Proportionally` when absent).
    pub fit: Option<&'a str>,
    pub label: Option<&'a MergeLabel>,
    /// What removes an earlier run of this merge.
    pub clear: &'a [Mutation],
    /// False when a consumed template's frames are already gone.
    pub template_present: bool,
    /// Whether the plan took out the lines of empty fields; else such a line
    /// stands empty and keeps its paragraph's formatting.
    pub remove_blank_lines: bool,
}

/// The label a merged frame carries (`{v, data}`, paged.data's envelope).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LabelData<'a> {
    kind: &'static str,
    merge: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    query: Option<&'a str>,
    record: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    key: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    revision: Option<u64>,
    frame: usize,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    created_page: bool,
}

#[derive(Serialize)]
struct Envelope<'a> {
    v: u32,
    data: LabelData<'a>,
}

/// A frame's handle in the batch: `m<record>f<frame>`.
pub fn frame_handle(record: usize, frame: usize) -> String {
    format!("m{record}f{frame}")
}

/// Resolve an image reference against `base`: an absolute path or a URI
/// passes through.
pub fn image_uri(reference: &str, base: Option<&str>) -> String {
    let is_uri = reference.split_once(':').is_some_and(|(scheme, _)| {
        scheme.len() > 1
            && scheme
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
            && scheme.starts_with(|c: char| c.is_ascii_alphabetic())
    });
    match base {
        Some(base) if !is_uri && !reference.starts_with('/') && !base.is_empty() => {
            if base.ends_with('/') {
                format!("{base}{reference}")
            } else {
                format!("{base}/{reference}")
            }
        }
        _ => reference.to_string(),
    }
}

fn bounds_of(b: Bounds) -> (f32, f32, f32, f32) {
    (b[0] as f32, b[1] as f32, b[2] as f32, b[3] as f32)
}

/// The template's frames removed, each with its story: a consumed template
/// leaves no story behind that no frame holds.
fn remove_template_frames(template: &MergeTemplate) -> Vec<Mutation> {
    template
        .frames
        .iter()
        .map(|f| Mutation::DeleteFrame {
            frame_id: f.element.raw_id().to_string(),
            with_story: true,
        })
        .collect()
}

/// The page mutations: what must exist before anything is placed. Empty
/// when the merge fits the template page.
pub fn page_mutations(
    page_count: usize,
    template: &MergeTemplate,
    o: &WriteOptions<'_>,
) -> Vec<Mutation> {
    let page = PageId(template.page_id.clone());
    let mut ops = Vec::new();
    match o.template {
        TemplateUse::Consume => {
            if page_count <= 1 {
                return ops;
            }
            ops.extend(o.clear.iter().cloned());
            // The merge frames go first, so the page copies come out empty.
            if o.template_present {
                ops.extend(remove_template_frames(template));
            }
            for _ in 1..page_count {
                ops.push(Mutation::DuplicatePage { page: page.clone() });
            }
        }
        TemplateUse::Keep => {
            ops.extend(o.clear.iter().cloned());
            for _ in 0..page_count {
                ops.push(Mutation::InsertPage {
                    after_page_id: Some(page.clone()),
                    master_id: None,
                });
            }
        }
    }
    ops
}

/// The whole merge as one batch: the pages, each named `p<i>`, then every
/// record's content on them. Every page is inserted right after the
/// template, so the i-th of n new pages ends up (n-1-i)-th after it.
pub fn merge_batch(plan: &MergePlan, template: &MergeTemplate, o: &WriteOptions<'_>) -> Mutation {
    let page_ops = page_mutations(plan.page_count, template, o);
    let mut ops = Vec::with_capacity(page_ops.len() * 2);
    let mut minted = 0usize;
    for op in page_ops {
        let creates = matches!(
            op,
            Mutation::InsertPage { .. } | Mutation::DuplicatePage { .. }
        );
        ops.push(op);
        if creates {
            ops.push(Mutation::BindCreated {
                handle: format!("p{minted}"),
            });
            minted += 1;
        }
    }
    let consume = o.template == TemplateUse::Consume;
    let pages: Vec<PageId> = (0..plan.page_count)
        .map(|k| {
            if consume && k == 0 {
                PageId(template.page_id.clone())
            } else {
                let i = if consume { k - 1 } else { k };
                PageId(format!("$h:p{}", minted - 1 - i))
            }
        })
        .collect();
    // A merge that fits the template page clears and removes the template
    // in its content batch.
    if consume && plan.page_count <= 1 {
        ops.extend(o.clear.iter().cloned());
        if o.template_present {
            ops.extend(remove_template_frames(template));
        }
    }
    ops.extend(content(plan, template, &pages, o));
    Mutation::Batch { ops, label: None }
}

/// Every record's frames, text, formatting, images and labels, on
/// `pages[plan page]`.
fn content(
    plan: &MergePlan,
    template: &MergeTemplate,
    pages: &[PageId],
    o: &WriteOptions<'_>,
) -> Vec<Mutation> {
    let mut ops = Vec::new();
    let fit = o.fit.unwrap_or("Proportionally");
    for rec in &plan.records {
        let Some(page_id) = pages.get(rec.page) else {
            continue;
        };
        for f in &rec.frames {
            let h = frame_handle(rec.record, f.template);
            let handle = format!("$h:{h}");
            let info = template.frames.get(f.template);
            let created_page = o.template == TemplateUse::Keep || rec.page > 0;
            let label = o.label.map(|l| {
                serde_json::to_string(&Envelope {
                    v: 1,
                    data: LabelData {
                        kind: "merge",
                        merge: &l.merge,
                        query: l.query.as_deref(),
                        record: rec.record,
                        key: l.keys.get(rec.record).map(String::as_str),
                        revision: l.revision,
                        frame: f.template,
                        created_page,
                    },
                })
                .unwrap_or_default()
            });
            let element = if f.text.is_some() {
                ElementId::TextFrame(handle.clone())
            } else {
                ElementId::Rectangle(handle.clone())
            };
            let frame_props = info
                .map_or(&[][..], |i| i.frame.as_slice())
                .iter()
                .map(|p| Mutation::SetElementProperty {
                    element_id: element.clone(),
                    path: p.path,
                    value: p.value.clone(),
                });
            if let Some(text) = &f.text {
                ops.push(Mutation::InsertTextFrame {
                    page_id: page_id.clone(),
                    bounds: bounds_of(f.bounds),
                });
                ops.push(Mutation::BindCreated { handle: h.clone() });
                ops.extend(frame_props);
                if !text.is_empty() {
                    ops.push(Mutation::InsertText {
                        story_id: handle.clone(),
                        offset: 0,
                        text: text.clone(),
                        cell: None,
                    });
                    if let Some(info) = info {
                        ops.extend(formatting(&handle, text, info, &f.cuts, o));
                    }
                }
                // The pictures standing in the text, last first.
                for (k, p) in f.pictures.iter().enumerate().rev() {
                    let side = info.map_or(DEFAULT_SIZE_PT, |i| i.font.size_pt);
                    let size = info
                        .and_then(|i| i.pictures.get(p.placeholder).copied().flatten())
                        .unwrap_or([side, side]);
                    ops.extend(inline_picture::insert(
                        &handle,
                        inline_picture::stand_in(text, p.at),
                        size.map(|v| v as f32),
                        &format!("{h}p{k}"),
                        Some((&image_uri(&p.image, o.image_base), fit)),
                    ));
                }
            } else {
                ops.push(Mutation::InsertFrame {
                    page_id: page_id.clone(),
                    bounds: bounds_of(f.bounds),
                });
                ops.push(Mutation::BindCreated { handle: h.clone() });
                ops.extend(frame_props);
                if let Some(image) = &f.image {
                    ops.push(Mutation::PlaceImage {
                        element_id: handle.clone(),
                        uri: image_uri(image, o.image_base),
                        fit: Some(fit.to_string()),
                    });
                }
            }
            if let Some(label) = label {
                ops.push(Mutation::SetPluginMetadata {
                    element_id: element,
                    key: LABEL_KEY.to_string(),
                    value: Some(label),
                    caller: None,
                });
            }
        }
    }
    ops
}

/// What formats a merged `text`: the template's formatting over the whole
/// of it, and what varies inside the template over the stretch it became
/// (`cuts`: where the template's [`cuts_of`] stand in `text`). Styles come
/// first so the overrides after them win.
fn formatting(
    story: &str,
    text: &str,
    info: &TemplateFrame,
    cuts: &[usize],
    o: &WriteOptions<'_>,
) -> Vec<Mutation> {
    let set =
        |(start, end, paragraph), path: PropertyPath, value: &Value| Mutation::SetElementProperty {
            element_id: ElementId::StoryRange {
                story_id: story.to_string(),
                start,
                end,
                cell: None,
                paragraph,
            },
            path,
            value: value.clone(),
        };
    let whole = |p: &CopiedProperty| set((0, text.len() as u32, None), p.path, &p.value);
    let places = cuts_of(&info.varying);
    let stretch = |v: &VaryingProperty| {
        let at = |place| cuts.get(places.binary_search(&place).ok()?).copied();
        let from = at(v.start)?;
        let start = inline_picture::stand_in(text, from);
        let end = inline_picture::stand_in(text, at(v.end)?);
        if start.offset < end.offset {
            return Some(set((start.offset, end.offset, None), v.path, &v.value));
        }
        // An empty line has no character: its paragraph is named instead.
        let broken = |c: Option<char>| c.is_none_or(|c| matches!(c, '\n' | '\r'));
        let empty = broken(text[..from].chars().next_back()) && broken(text[from..].chars().next());
        let line = (start.offset, start.offset, Some(start.paragraph));
        (empty && !o.remove_blank_lines && is_paragraph_path(&v.path))
            .then(|| set(line, v.path, &v.value))
    };
    let style = |p: &PropertyPath| {
        matches!(
            p,
            PropertyPath::AppliedParagraphStyle | PropertyPath::AppliedCharacterStyle
        )
    };
    let (styles, rest): (Vec<_>, Vec<_>) = info.format.iter().partition(|p| style(&p.path));
    let (own_styles, own): (Vec<_>, Vec<_>) = info.varying.iter().partition(|v| style(&v.path));
    styles
        .into_iter()
        .map(whole)
        .chain(own_styles.into_iter().filter_map(stretch))
        .chain(rest.into_iter().map(whole))
        .chain(own.into_iter().filter_map(stretch))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::template::{FrameFont, TemplateSpec};
    use data_lower::merge::{MergeFrameContent, MergeTemplateFrame, MergedFrame, MergedRecord};

    fn template() -> MergeTemplate {
        MergeTemplate {
            page_id: "p1".into(),
            frames: vec![
                TemplateFrame {
                    element: ElementId::TextFrame("t1".into()),
                    story_id: Some("s1".into()),
                    format: Vec::new(),
                    varying: Vec::new(),
                    frame: Vec::new(),
                    font: FrameFont::default(),
                    pictures: Vec::new(),
                },
                TemplateFrame {
                    element: ElementId::Rectangle("r1".into()),
                    story_id: None,
                    format: Vec::new(),
                    varying: Vec::new(),
                    frame: Vec::new(),
                    font: FrameFont::default(),
                    pictures: Vec::new(),
                },
            ],
            spec: TemplateSpec {
                margin_box: [36.0, 36.0, 756.0, 576.0],
                frames: vec![
                    MergeTemplateFrame {
                        id: "t1".into(),
                        bounds: [36.0, 36.0, 60.0, 236.0],
                        content: MergeFrameContent::Text {
                            text: "<<name>>".into(),
                            cuts: Vec::new(),
                        },
                    },
                    MergeTemplateFrame {
                        id: "r1".into(),
                        bounds: [72.0, 36.0, 172.0, 186.0],
                        content: MergeFrameContent::Image {
                            field: "photo".into(),
                        },
                    },
                ],
            },
        }
    }

    fn plan(pages: usize) -> MergePlan {
        MergePlan {
            rows: 1,
            columns: 1,
            per_page: 1,
            page_count: pages,
            records: (0..pages)
                .map(|k| MergedRecord {
                    record: k,
                    page: k,
                    row: 0,
                    column: 0,
                    frames: vec![
                        MergedFrame {
                            template: 0,
                            bounds: [36.0, 36.0, 60.0, 236.0],
                            text: Some(format!("R{k}")),
                            image: None,
                            pictures: Vec::new(),
                            cuts: Vec::new(),
                        },
                        MergedFrame {
                            template: 1,
                            bounds: [72.0, 36.0, 172.0, 186.0],
                            text: None,
                            image: Some("red.png".into()),
                            pictures: Vec::new(),
                            cuts: Vec::new(),
                        },
                    ],
                })
                .collect(),
            fields: vec!["name".into(), "photo".into()],
            missing_fields: Vec::new(),
            diagnostics: Vec::new(),
        }
    }

    fn ops(m: Mutation) -> Vec<Mutation> {
        match m {
            Mutation::Batch { ops, .. } => ops,
            other => vec![other],
        }
    }

    fn kinds(ops: &[Mutation]) -> Vec<String> {
        ops.iter()
            .map(|m| {
                serde_json::to_value(m).unwrap()["op"]
                    .as_str()
                    .unwrap()
                    .to_string()
            })
            .collect()
    }

    #[test]
    fn a_merge_that_fits_the_template_page_removes_its_frames_in_the_same_batch() {
        let o = WriteOptions {
            template_present: true,
            ..Default::default()
        };
        let ops = ops(merge_batch(&plan(1), &template(), &o));
        assert_eq!(
            kinds(&ops),
            [
                "deleteFrame",
                "deleteFrame",
                "insertTextFrame",
                "bindCreated",
                "insertText",
                "insertFrame",
                "bindCreated",
                "placeImage"
            ]
        );
    }

    #[test]
    fn pages_are_named_in_the_batch_and_content_lands_on_them() {
        let o = WriteOptions {
            template_present: true,
            image_base: Some("/data"),
            ..Default::default()
        };
        let ops = ops(merge_batch(&plan(3), &template(), &o));
        let k = kinds(&ops);
        assert_eq!(
            &k[..6],
            [
                "deleteFrame",
                "deleteFrame",
                "duplicatePage",
                "bindCreated",
                "duplicatePage",
                "bindCreated"
            ]
        );
        // Record 0 on the template page, record 1 on the page inserted
        // last (right after the template), record 2 on the first copy.
        let pages: Vec<String> = ops
            .iter()
            .filter_map(|m| match m {
                Mutation::InsertTextFrame { page_id, .. } => Some(page_id.0.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(pages, ["p1", "$h:p1", "$h:p0"]);
        let uri = ops.iter().find_map(|m| match m {
            Mutation::PlaceImage { uri, fit, .. } => Some((uri.clone(), fit.clone())),
            _ => None,
        });
        assert_eq!(
            uri,
            Some((
                "/data/red.png".to_string(),
                Some("Proportionally".to_string())
            ))
        );
    }

    #[test]
    fn kept_templates_get_pages_after_them_and_labels_name_the_merge() {
        let label = MergeLabel {
            merge: "m".into(),
            query: Some("q".into()),
            keys: Vec::new(),
            revision: None,
        };
        let o = WriteOptions {
            template: TemplateUse::Keep,
            label: Some(&label),
            template_present: true,
            ..Default::default()
        };
        let ops = ops(merge_batch(&plan(2), &template(), &o));
        assert_eq!(
            kinds(&ops)[..4],
            ["insertPage", "bindCreated", "insertPage", "bindCreated"]
        );
        let first = ops
            .iter()
            .find_map(|m| match m {
                Mutation::SetPluginMetadata { value, key, .. } if key == LABEL_KEY => value.clone(),
                _ => None,
            })
            .expect("a label");
        assert_eq!(
            first,
            r#"{"v":1,"data":{"kind":"merge","merge":"m","query":"q","record":0,"frame":0,"createdPage":true}}"#
        );
    }

    #[test]
    fn labels_name_each_record_by_its_key_and_revision() {
        // Data ADR 572: the label of a merged frame names the record it
        // shows by its key, so it is found again after the rows move.
        let label = MergeLabel {
            merge: "m".into(),
            query: Some("q".into()),
            keys: vec!["B".into(), "C".into()],
            revision: Some(3),
        };
        let o = WriteOptions {
            template: TemplateUse::Keep,
            label: Some(&label),
            template_present: true,
            ..Default::default()
        };
        let labels: Vec<String> = ops(merge_batch(&plan(2), &template(), &o))
            .iter()
            .filter_map(|m| match m {
                Mutation::SetPluginMetadata { value, key, .. } if key == LABEL_KEY => value.clone(),
                _ => None,
            })
            .collect();
        assert_eq!(
            labels.first().map(String::as_str),
            Some(
                r#"{"v":1,"data":{"kind":"merge","merge":"m","query":"q","record":0,"key":"B","revision":3,"frame":0,"createdPage":true}}"#
            )
        );
        assert!(
            labels.iter().any(|l| l.contains(r#""record":1,"key":"C""#)),
            "{labels:?}"
        );
        // A label given keys deserialises with them, and one without as before.
        let read: MergeLabel =
            serde_json::from_str(r#"{"merge":"m","keys":["B"],"revision":3}"#).unwrap();
        assert_eq!(read.keys, ["B"]);
        let old: MergeLabel = serde_json::from_str(r#"{"merge":"m"}"#).unwrap();
        assert!(old.keys.is_empty() && old.revision.is_none());
    }

    /// What formats the merged text "R0": range and property of each write.
    fn formats(template: &MergeTemplate, cuts: Vec<usize>) -> Vec<String> {
        let mut plan = plan(1);
        plan.records[0].frames[0].cuts = cuts;
        ops(merge_batch(&plan, template, &WriteOptions::default()))
            .iter()
            .filter_map(|m| match m {
                Mutation::SetElementProperty {
                    element_id:
                        ElementId::StoryRange {
                            start,
                            end,
                            paragraph: None,
                            ..
                        },
                    path,
                    ..
                } => Some(format!("{start}..{end} {path:?}")),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn a_text_with_one_look_is_formatted_as_a_whole_in_the_order_it_was_read() {
        let set = |path| CopiedProperty {
            path,
            value: Value::Text("x".into()),
        };
        let mut t = template();
        t.frames[0].format = [
            PropertyPath::AppliedParagraphStyle,
            PropertyPath::AppliedCharacterStyle,
            PropertyPath::CharacterFontStyle,
            PropertyPath::ParagraphJustification,
        ]
        .map(set)
        .to_vec();
        let whole = [
            "0..2 AppliedParagraphStyle",
            "0..2 AppliedCharacterStyle",
            "0..2 CharacterFontStyle",
            "0..2 ParagraphJustification",
        ];
        assert_eq!(formats(&t, Vec::new()), whole);

        // What varies comes after what the whole text sets, its styles
        // after the whole text's styles; a stretch whose field is empty
        // is not written.
        let varies = |path, start, end| VaryingProperty {
            path,
            value: Value::Text("y".into()),
            start,
            end,
        };
        t.frames[0].varying = vec![
            varies(PropertyPath::CharacterFontFamily, 0, 4),
            varies(PropertyPath::AppliedCharacterStyle, 4, 8),
            varies(PropertyPath::CharacterFontFamily, 8, 9),
        ];
        t.frames[0].format.remove(1);
        assert_eq!(
            formats(&t, vec![0, 1, 2, 2]),
            [
                "0..2 AppliedParagraphStyle",
                "1..2 AppliedCharacterStyle",
                "0..2 CharacterFontStyle",
                "0..2 ParagraphJustification",
                "0..1 CharacterFontFamily",
            ]
        );
    }

    #[test]
    fn image_references_resolve_against_the_base() {
        assert_eq!(image_uri("a.png", Some("/d")), "/d/a.png");
        assert_eq!(image_uri("a.png", Some("/d/")), "/d/a.png");
        assert_eq!(image_uri("/abs/a.png", Some("/d")), "/abs/a.png");
        assert_eq!(image_uri("https://x/a.png", Some("/d")), "https://x/a.png");
        assert_eq!(image_uri("a.png", None), "a.png");
    }
}
