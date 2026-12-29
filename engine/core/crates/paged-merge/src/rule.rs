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

//! The one writer of data-driven formatting rules (spec §9.5, D-13;
//! PM-0023 D9): the editor hands it a rule its data engine evaluated
//! (`doc.dataApply` with `lowered: { kind: "rule" }`), `paged data apply` a
//! rule it evaluated from the recipe.
//!
//! The data engine decided which records fired and which document style
//! they take; this writes that style on the target, always a document
//! style, never a literal: a cell style on the fired rows' cells of a table
//! column (the style created in the same batch when the document has none
//! by that name), a paragraph or character style over a story range when
//! any record fired, or over each fired record's paragraph. One batch, one
//! undo step.

use data_core::StyleAction;
use paged_canvas::channel::Mutation;
use paged_canvas::CanvasModel;
use paged_mutate::StyleScope;
use paged_wire::Address;
use serde_json::{json, Value};

/// What a rule writes on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RuleTarget<'a> {
    /// A range of a story: styled whole when any record fired.
    StoryRange {
        story: &'a str,
        start: u32,
        end: u32,
    },
    /// A story whose paragraph `first + i` holds record `i`.
    StoryParagraphs { story: &'a str, first: u32 },
    /// A column of a table in a story: `table` by id, else (no id, or a
    /// label's `$table`) the story's `index`-th table; record `i` is row
    /// `header + i`.
    TableColumn {
        story: &'a str,
        table: Option<&'a str>,
        index: u32,
        col: u32,
        header: u32,
    },
}

impl RuleTarget<'_> {
    fn kind(&self) -> &'static str {
        match self {
            RuleTarget::StoryRange { .. } => "storyRange",
            RuleTarget::StoryParagraphs { .. } => "storyParagraphs",
            RuleTarget::TableColumn { .. } => "tableColumn",
        }
    }
}

/// A rule as the data engine evaluated it.
pub struct Rule<'a> {
    /// The record indices the rule fired on.
    pub fires: &'a [usize],
    /// The records it was evaluated over.
    pub total: usize,
    pub apply: &'a StyleAction,
}

/// What a rule wrote: `written` with the addresses it styled, or `kept`
/// with why nothing was (it fired on nothing the target holds, or its style
/// does not apply to the target's kind). An error is a target that does
/// not resolve or a batch the document refused, with nothing written; a
/// refusal ends with the document's typed error as JSON (a template
/// policy's `notPermitted`).
#[derive(Debug, Clone, PartialEq)]
pub struct RuleReport {
    pub written: bool,
    pub reason: Option<String>,
    /// The applied-style path the rule writes (`appliedCellStyle`, …).
    pub path: &'static str,
    /// The style written: a cell style's `Self`, or the paragraph or
    /// character style the rule names.
    pub style: String,
    pub targets: Vec<String>,
}

impl RuleReport {
    pub fn to_json(&self, rule: &Rule) -> Value {
        json!({
            "outcome": if self.written { "written" } else { "kept" },
            "reason": self.reason,
            "path": self.path,
            "style": self.style,
            "fired": rule.fires.len(),
            "of": rule.total,
            "applied": self.targets.len(),
            "targets": self.targets,
        })
    }
}

/// The `Self` of the cell style `name` names, and the create that mints it
/// when the document has none by that name.
fn cell_style(model: &CanvasModel, name: &str) -> (String, Option<Mutation>) {
    let bare = name.strip_prefix("CellStyle/").unwrap_or(name);
    let self_id = format!("CellStyle/{bare}");
    if let Some(s) = model
        .cell_styles()
        .iter()
        .find(|s| s.self_id == name || s.self_id == self_id || s.name == name)
    {
        return (s.self_id.clone(), None);
    }
    let create = Mutation::CreateCellStyle {
        self_id: Some(self_id.clone()),
        name: Some(bare.to_string()),
        based_on: None,
    };
    (self_id, Some(create))
}

/// Each paragraph's `[start, end)` in `story`, in the story's offset space
/// (a paragraph break is not a character; counted in Unicode scalars).
fn paragraph_ranges(model: &CanvasModel, story: &str) -> Result<Vec<(u32, u32)>, String> {
    let content = model
        .story_content(story)
        .ok_or_else(|| format!("no story {story}"))?;
    let mut at = 0u32;
    Ok(content
        .paragraphs
        .iter()
        .map(|p| {
            let len: usize = p.runs.iter().map(|r| r.text.chars().count()).sum();
            let range = (at, at + len as u32);
            at += len as u32;
            range
        })
        .collect())
}

/// Write `rule` on `target`: one batch, one undo step.
pub fn write(
    model: &mut CanvasModel,
    rule: &Rule,
    target: &RuleTarget,
) -> Result<RuleReport, String> {
    let (path, style) = rule.apply.property();
    let scope = match rule.apply {
        StyleAction::ParagraphStyle { .. } => Some(StyleScope::Paragraph),
        StyleAction::CharacterStyle { .. } => Some(StyleScope::Character),
        StyleAction::TableStyle { .. } => None,
    };
    let mut report = RuleReport {
        written: false,
        reason: None,
        path,
        style: style.to_string(),
        targets: Vec::new(),
    };
    let kept = |mut report: RuleReport, why: String| {
        report.reason = Some(why);
        Ok(report)
    };
    let mut ops = Vec::new();
    match (target, scope) {
        (
            RuleTarget::TableColumn {
                story,
                table,
                index,
                col,
                header,
            },
            None,
        ) => {
            let tables: Vec<String> = model
                .query(&format!("story:{story} > table"))
                .map_err(|e| e.to_string())?
                .into_iter()
                .filter_map(|a| match a {
                    Address::Table { id } => Some(id),
                    _ => None,
                })
                .collect();
            // A label names its table `$table`, by its place in the story
            // (InDesign renumbers a table's Self); the editor names today's.
            let table = match table.filter(|t| *t != "$table") {
                Some(t) => tables
                    .iter()
                    .find(|x| *x == t)
                    .cloned()
                    .ok_or_else(|| format!("story {story} has no table {t}"))?,
                None => tables
                    .get(*index as usize)
                    .cloned()
                    .ok_or_else(|| format!("story {story} has no table {index}"))?,
            };
            if rule.fires.is_empty() {
                return kept(report, "the rule fired on no record".into());
            }
            let (self_id, create) = cell_style(model, style);
            report.style = self_id.clone();
            ops.extend(create);
            for r in rule.fires {
                let cell = Address::Cell {
                    table_id: table.clone(),
                    row: *r as u32 + header,
                    col: *col,
                };
                ops.push(
                    crate::set_plan::set(model, &cell, path, json!(self_id))
                        .map_err(|e| format!("{cell}: {e}"))?,
                );
                report.targets.push(cell.to_string());
            }
        }
        (RuleTarget::StoryRange { story, start, end }, Some(scope)) => {
            if rule.fires.is_empty() {
                return kept(report, "the rule fired on nothing its target holds".into());
            }
            ops.push(apply_style(story, *start, *end, style, scope));
            report.targets.push(range(story, *start, *end));
        }
        (RuleTarget::StoryParagraphs { story, first }, Some(scope)) => {
            let paragraphs = paragraph_ranges(model, story)?;
            for r in rule.fires {
                let Some((start, end)) = paragraphs.get(*first as usize + r).copied() else {
                    continue;
                };
                ops.push(apply_style(story, start, end, style, scope));
                report.targets.push(range(story, start, end));
            }
            if ops.is_empty() {
                return kept(report, "the rule fired on nothing its target holds".into());
            }
        }
        (target, _) => {
            let what = match scope {
                Some(StyleScope::Paragraph) => "paragraph",
                Some(StyleScope::Character) => "character",
                None => "cell",
            };
            return kept(
                report,
                format!(
                    "a {what} style does not apply to a {} target",
                    target.kind()
                ),
            );
        }
    }
    if let Err(e) = model.apply_mutation(&Mutation::Batch { ops, label: None }) {
        let typed = serde_json::to_value(&e).unwrap_or(Value::Null);
        return Err(format!("the style batch was refused: {e} {typed}"));
    }
    report.written = true;
    Ok(report)
}

/// The address of `[start, end)` in `story`, as the address grammar spells it.
fn range(story: &str, start: u32, end: u32) -> String {
    Address::StoryRange {
        story_id: story.to_string(),
        start,
        end,
        cell: None,
        paragraph: None,
    }
    .to_string()
}

fn apply_style(story: &str, start: u32, end: u32, style: &str, scope: StyleScope) -> Mutation {
    Mutation::ApplyStyle {
        story_id: story.to_string(),
        start,
        end,
        style: style.to_string(),
        scope,
        cell: None,
        paragraph: None,
    }
}
