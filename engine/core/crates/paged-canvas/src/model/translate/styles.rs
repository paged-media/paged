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

//! Resources: swatches, gradients, colour groups, numbering lists, the five
//! style kinds, list levels and themes.

use super::*;

impl CanvasModel {
    pub(super) fn translate_styles(&self, mutation: &Mutation) -> Option<paged_mutate::Operation> {
        use paged_mutate::Operation;
        match mutation {
            // ── Collection mutations — 1:1 with the matching Operation
            //    (no NodeId resolution; they target collections by id).
            Mutation::CreateSwatch { spec } => Some(Operation::CreateSwatch { spec: spec.clone() }),
            // Concept 2 — one undoable Batch: every .ase colour as a
            // CreateSwatch (+ one CreateColorGroup per .ase group).
            // Ids are minted HERE (translate time) so the group
            // member lists are known before apply; the Batch's
            // inverse removes the whole import in one Cmd-Z.
            Mutation::ImportSwatchLibrary { bytes, group_name } => {
                let lib = match paged_color::ase::parse_ase(bytes.as_slice()) {
                    Ok(lib) => lib,
                    Err(e) => {
                        tracing::warn!(error = %e, "ImportSwatchLibrary: bad .ase payload");
                        return None;
                    }
                };
                let mut ops: Vec<Operation> = Vec::new();
                let mut next_n = self.scene.palette.colors.len();
                let mut mint = |taken: &mut std::collections::HashSet<String>| -> String {
                    let mut id = format!("Color/u{next_n}");
                    while self.scene.palette.colors.contains_key(&id) || taken.contains(&id) {
                        next_n += 1;
                        id = format!("Color/u{next_n}");
                    }
                    taken.insert(id.clone());
                    id
                };
                let mut taken: std::collections::HashSet<String> = Default::default();
                let spec_of = |entry: &paged_color::ase::AseEntry, id: String| {
                    use paged_color::ase::{AseKind, AseSpace};
                    paged_mutate::operation::SwatchSpec {
                        self_id: Some(id),
                        name: Some(entry.name.clone()),
                        space: match entry.space {
                            AseSpace::Rgb => "RGB".into(),
                            AseSpace::Cmyk => "CMYK".into(),
                            AseSpace::Lab => "LAB".into(),
                            AseSpace::Gray => "Gray".into(),
                        },
                        value: entry.value.clone(),
                        model: Some(match entry.kind {
                            AseKind::Spot => "Spot".into(),
                            _ => "Process".into(),
                        }),
                        alternate_space: None,
                        alternate_value: Vec::new(),
                        tint: None,
                        alpha: None,
                        pattern: None,
                        theme_ref: None,
                    }
                };
                let mut groups: Vec<(String, Vec<String>)> = Vec::new();
                for g in &lib.groups {
                    let mut members = Vec::new();
                    for entry in &g.entries {
                        let id = mint(&mut taken);
                        members.push(id.clone());
                        ops.push(Operation::CreateSwatch {
                            spec: spec_of(entry, id),
                        });
                    }
                    groups.push((g.name.clone(), members));
                }
                let mut loose_members = Vec::new();
                for entry in &lib.loose {
                    let id = mint(&mut taken);
                    loose_members.push(id.clone());
                    ops.push(Operation::CreateSwatch {
                        spec: spec_of(entry, id),
                    });
                }
                if let (Some(name), false) = (group_name.as_ref(), loose_members.is_empty()) {
                    groups.push((name.clone(), loose_members));
                }
                for (name, members) in groups {
                    ops.push(Operation::CreateColorGroup {
                        spec: paged_mutate::operation::ColorGroupSpec {
                            self_id: None,
                            name: Some(name),
                            members,
                        },
                    });
                }
                if ops.is_empty() {
                    return None;
                }
                Some(Operation::Batch { ops })
            }
            Mutation::EditSwatch { swatch_id, spec } => Some(Operation::EditSwatch {
                swatch_id: swatch_id.clone(),
                spec: spec.clone(),
            }),
            Mutation::DeleteSwatch { swatch_id } => Some(Operation::DeleteSwatch {
                swatch_id: swatch_id.clone(),
            }),
            Mutation::CreateGradient { spec } => {
                Some(Operation::CreateGradient { spec: spec.clone() })
            }
            Mutation::EditGradient { gradient_id, spec } => Some(Operation::EditGradient {
                gradient_id: gradient_id.clone(),
                spec: spec.clone(),
            }),
            Mutation::DeleteGradient { gradient_id } => Some(Operation::DeleteGradient {
                gradient_id: gradient_id.clone(),
            }),
            Mutation::CreateColorGroup { spec } => {
                Some(Operation::CreateColorGroup { spec: spec.clone() })
            }
            Mutation::EditColorGroup { group_id, spec } => Some(Operation::EditColorGroup {
                group_id: group_id.clone(),
                spec: spec.clone(),
            }),
            Mutation::DeleteColorGroup { group_id } => Some(Operation::DeleteColorGroup {
                group_id: group_id.clone(),
            }),
            // W1.22 (engine gap 22) — numbering-list CRUD, 1:1 with the
            // matching Operation (collection-by-id, no NodeId resolve).
            Mutation::CreateNumberingList { spec } => {
                Some(Operation::CreateNumberingList { spec: spec.clone() })
            }
            Mutation::EditNumberingList { list_id, spec } => Some(Operation::EditNumberingList {
                list_id: list_id.clone(),
                spec: spec.clone(),
            }),
            Mutation::DeleteNumberingList { list_id } => Some(Operation::DeleteNumberingList {
                list_id: list_id.clone(),
            }),
            Mutation::CreateParagraphStyle {
                self_id,
                name,
                based_on,
            } => Some(Operation::CreateParagraphStyle {
                self_id: self_id.clone(),
                name: name.clone(),
                based_on: based_on.clone(),
                restore_json: None,
            }),
            Mutation::RenameParagraphStyle { style_id, name } => {
                Some(Operation::RenameParagraphStyle {
                    style_id: style_id.clone(),
                    name: name.clone(),
                })
            }
            Mutation::DeleteParagraphStyle { style_id } => Some(Operation::DeleteParagraphStyle {
                style_id: style_id.clone(),
            }),
            Mutation::CreateCharacterStyle {
                self_id,
                name,
                based_on,
            } => Some(Operation::CreateCharacterStyle {
                self_id: self_id.clone(),
                name: name.clone(),
                based_on: based_on.clone(),
                restore_json: None,
            }),
            Mutation::RenameCharacterStyle { style_id, name } => {
                Some(Operation::RenameCharacterStyle {
                    style_id: style_id.clone(),
                    name: name.clone(),
                })
            }
            Mutation::DeleteCharacterStyle { style_id } => Some(Operation::DeleteCharacterStyle {
                style_id: style_id.clone(),
            }),
            Mutation::CreateObjectStyle {
                self_id,
                name,
                based_on,
            } => Some(Operation::CreateObjectStyle {
                self_id: self_id.clone(),
                name: name.clone(),
                based_on: based_on.clone(),
                restore_json: None,
            }),
            Mutation::RenameObjectStyle { style_id, name } => Some(Operation::RenameObjectStyle {
                style_id: style_id.clone(),
                name: name.clone(),
            }),
            Mutation::DeleteObjectStyle { style_id } => Some(Operation::DeleteObjectStyle {
                style_id: style_id.clone(),
            }),
            Mutation::CreateCellStyle {
                self_id,
                name,
                based_on,
            } => Some(Operation::CreateCellStyle {
                self_id: self_id.clone(),
                name: name.clone(),
                based_on: based_on.clone(),
                restore_json: None,
            }),
            Mutation::RenameCellStyle { style_id, name } => Some(Operation::RenameCellStyle {
                style_id: style_id.clone(),
                name: name.clone(),
            }),
            Mutation::DeleteCellStyle { style_id } => Some(Operation::DeleteCellStyle {
                style_id: style_id.clone(),
            }),
            Mutation::CreateTableStyle {
                self_id,
                name,
                based_on,
            } => Some(Operation::CreateTableStyle {
                self_id: self_id.clone(),
                name: name.clone(),
                based_on: based_on.clone(),
                restore_json: None,
            }),
            Mutation::RenameTableStyle { style_id, name } => Some(Operation::RenameTableStyle {
                style_id: style_id.clone(),
                name: name.clone(),
            }),
            Mutation::DeleteTableStyle { style_id } => Some(Operation::DeleteTableStyle {
                style_id: style_id.clone(),
            }),
            Mutation::SetStyleProperty {
                collection,
                style_id,
                path,
                value,
            } => Some(Operation::SetStyleProperty {
                collection: *collection,
                style_id: style_id.clone(),
                path: *path,
                value: value.clone(),
            }),
            // Engine ADR 1018.
            Mutation::SetStyleBasedOn {
                collection,
                style_id,
                based_on,
            } => Some(Operation::SetStyleBasedOn {
                collection: *collection,
                style_id: style_id.clone(),
                based_on: based_on.clone(),
            }),
            Mutation::SetListLevel {
                story_id,
                start,
                end,
                level,
                delta,
            } => Some(Operation::SetListLevel {
                story_id: story_id.clone(),
                start: *start,
                end: *end,
                level: *level,
                delta: *delta,
            }),
            Mutation::RestartNumbering {
                story_id,
                start,
                end,
                start_at,
                continue_numbering,
            } => Some(Operation::RestartNumbering {
                story_id: story_id.clone(),
                start: *start,
                end: *end,
                start_at: *start_at,
                continue_numbering: *continue_numbering,
            }),
            Mutation::SetTheme { theme } => Some(Operation::SetTheme {
                theme: theme.clone(),
            }),
            Mutation::SetThemeColor { slot, value } => Some(Operation::SetThemeColor {
                slot: slot.clone(),
                value: value.clone(),
            }),
            Mutation::SetThemeFonts { which, fonts } => Some(Operation::SetThemeFonts {
                which: which.clone(),
                fonts: fonts.clone(),
            }),
            Mutation::CreateThemeFromSwatches {
                name,
                slots,
                relink,
            } => Some(Operation::CreateThemeFromSwatches {
                name: name.clone(),
                slots: slots.clone(),
                relink: *relink,
            }),
            Mutation::SetStyleThemeFont {
                collection,
                style_id,
                which,
            } => Some(Operation::SetStyleThemeFont {
                collection: *collection,
                style_id: style_id.clone(),
                which: which.clone(),
            }),
            Mutation::ApplyStyle {
                story_id,
                start,
                end,
                style,
                scope,
                cell,
                paragraph,
            } => Some(Operation::ApplyStyle {
                paragraph: *paragraph,
                story_id: story_id.clone(),
                start: *start,
                end: *end,
                style: style.clone(),
                scope: *scope,
                cell: cell.as_ref().map(|c| paged_mutate::operation::CellAddr {
                    table_id: c.table_id.clone(),
                    row: c.row,
                    col: c.col,
                }),
            }),
            _ => None,
        }
    }
}
