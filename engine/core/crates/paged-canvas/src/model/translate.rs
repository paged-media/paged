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

//! The frame lane's translation: a wire [`Mutation`] as the `paged_mutate`
//! operation that applies it. Each family of mutations translates in a
//! module of its own; the dispatcher routes a mutation to its family by
//! variant. `None` is a mutation this lane does not translate: the caller
//! hands it to the non-frame handler.

use super::*;

mod batch;
mod direct_layout;
mod document;
mod effects;
mod frames;
mod images;
mod pages;
mod panel_gaps;
mod paths;
mod review;
mod styles;
mod tables;
mod text;

impl CanvasModel {
    pub(super) fn try_translate_frame_mutation_to_operation(
        &self,
        mutation: &Mutation,
        mint_offset: &mut u64,
    ) -> Option<paged_mutate::Operation> {
        match mutation {
            Mutation::ResizeFrame { .. }
            | Mutation::MoveFrame { .. }
            | Mutation::InsertFrame { .. }
            | Mutation::InsertTextFrame { .. }
            | Mutation::InsertLine { .. }
            | Mutation::InsertPath { .. }
            | Mutation::InsertOval { .. }
            | Mutation::DeleteFrame { .. }
            | Mutation::PasteInto { .. }
            | Mutation::ReleaseFrom { .. }
            | Mutation::ReorderElement { .. }
            | Mutation::AttachTextToPath { .. }
            | Mutation::DetachTextFromPath { .. }
            | Mutation::CreateGroup { .. }
            | Mutation::SetGroupTransform { .. }
            | Mutation::DissolveGroup { .. }
            | Mutation::SetPluginMetadata { .. }
            | Mutation::SetElementProperty { .. }
            | Mutation::InsertAnchoredFrame { .. }
            | Mutation::LinkFrames { .. }
            | Mutation::UnlinkFrames { .. }
            | Mutation::DuplicateElements { .. }
            | Mutation::SplitPath { .. }
            | Mutation::PasteElements { .. }
            | Mutation::SetFlowGrowRule { .. } => self.translate_frames(mutation, mint_offset),
            Mutation::PathfinderBoolean { .. }
            | Mutation::PathfinderDivide { .. }
            | Mutation::PathfinderTrim { .. }
            | Mutation::PathfinderMerge { .. }
            | Mutation::PathfinderCrop { .. }
            | Mutation::PathfinderOutline { .. }
            | Mutation::PathfinderMinusBack { .. }
            | Mutation::PathfinderFaces { .. }
            | Mutation::PathPointInsert { .. }
            | Mutation::PathPointRemove { .. }
            | Mutation::PathOpenAt { .. }
            | Mutation::OutlineStroke { .. }
            | Mutation::OffsetPath { .. }
            | Mutation::SimplifyPath { .. }
            | Mutation::ClosePath { .. }
            | Mutation::JoinPaths { .. }
            | Mutation::PathPointCurveType { .. }
            | Mutation::PathPointSet { .. } => self.translate_paths(mutation),
            Mutation::ApplyOpacityMask { .. }
            | Mutation::ReleaseOpacityMask { .. }
            | Mutation::CreateSymbol { .. }
            | Mutation::ExpandAppearance { .. }
            | Mutation::RedefineSymbol { .. }
            | Mutation::PlaceSymbolInstance { .. }
            | Mutation::BreakSymbolLink { .. }
            | Mutation::DeleteSymbol { .. } => self.translate_effects(mutation, mint_offset),
            Mutation::InsertPage { .. }
            | Mutation::DeletePage { .. }
            | Mutation::SetFacingPages { .. }
            | Mutation::ResizePage { .. }
            | Mutation::SetPageMetadata { .. }
            | Mutation::LayerSetVisible { .. }
            | Mutation::LayerSetLocked { .. }
            | Mutation::LayerSetPrintable { .. }
            | Mutation::LayerSetName { .. }
            | Mutation::LayerMove { .. }
            | Mutation::LayerInsert { .. }
            | Mutation::LayerRemove { .. }
            | Mutation::InsertGuide { .. }
            | Mutation::MoveGuide { .. }
            | Mutation::DeleteGuide { .. }
            | Mutation::ApplyMasterToPage { .. }
            | Mutation::OnMaster { .. }
            | Mutation::CreateMaster { .. }
            | Mutation::DeleteMaster { .. }
            | Mutation::RenameMaster { .. }
            | Mutation::SetPageOverrides { .. }
            | Mutation::OverrideMasterItems { .. }
            | Mutation::MovePage { .. }
            | Mutation::PlacePage { .. }
            | Mutation::DuplicatePage { .. }
            | Mutation::InsertSection { .. }
            | Mutation::EditSection { .. }
            | Mutation::DeleteSection { .. } => self.translate_pages(mutation, mint_offset),
            Mutation::SetDocumentMetadata { .. }
            | Mutation::SetTextDefaults { .. }
            | Mutation::CreateTextVariable { .. }
            | Mutation::DeleteTextVariable { .. }
            | Mutation::CreateXmlTag { .. }
            | Mutation::DeleteXmlTag { .. }
            | Mutation::TagItem { .. }
            | Mutation::UntagItem { .. }
            | Mutation::TagRange { .. }
            | Mutation::UntagRange { .. }
            | Mutation::SetXmlAttribute { .. }
            | Mutation::SetConditionVisible { .. }
            | Mutation::ActivateConditionSet { .. } => {
                self.translate_document(mutation, mint_offset)
            }
            Mutation::Batch { .. } => self.translate_batch(mutation, mint_offset),
            Mutation::CreateSwatch { .. }
            | Mutation::ImportSwatchLibrary { .. }
            | Mutation::EditSwatch { .. }
            | Mutation::DeleteSwatch { .. }
            | Mutation::CreateGradient { .. }
            | Mutation::EditGradient { .. }
            | Mutation::DeleteGradient { .. }
            | Mutation::CreateColorGroup { .. }
            | Mutation::EditColorGroup { .. }
            | Mutation::DeleteColorGroup { .. }
            | Mutation::CreateNumberingList { .. }
            | Mutation::EditNumberingList { .. }
            | Mutation::DeleteNumberingList { .. }
            | Mutation::CreateParagraphStyle { .. }
            | Mutation::RenameParagraphStyle { .. }
            | Mutation::DeleteParagraphStyle { .. }
            | Mutation::CreateCharacterStyle { .. }
            | Mutation::RenameCharacterStyle { .. }
            | Mutation::DeleteCharacterStyle { .. }
            | Mutation::CreateObjectStyle { .. }
            | Mutation::RenameObjectStyle { .. }
            | Mutation::DeleteObjectStyle { .. }
            | Mutation::CreateCellStyle { .. }
            | Mutation::RenameCellStyle { .. }
            | Mutation::DeleteCellStyle { .. }
            | Mutation::CreateTableStyle { .. }
            | Mutation::RenameTableStyle { .. }
            | Mutation::DeleteTableStyle { .. }
            | Mutation::SetStyleProperty { .. }
            | Mutation::SetStyleBasedOn { .. }
            | Mutation::SetListLevel { .. }
            | Mutation::RestartNumbering { .. }
            | Mutation::SetTheme { .. }
            | Mutation::SetThemeColor { .. }
            | Mutation::SetThemeFonts { .. }
            | Mutation::CreateThemeFromSwatches { .. }
            | Mutation::SetStyleThemeFont { .. }
            | Mutation::ApplyStyle { .. } => self.translate_styles(mutation),
            Mutation::InsertHyperlink { .. }
            | Mutation::InsertItemHyperlink { .. }
            | Mutation::InsertFootnote { .. }
            | Mutation::DeleteFootnote { .. }
            | Mutation::InsertNote { .. }
            | Mutation::EditNote { .. }
            | Mutation::DeleteNote { .. }
            | Mutation::InsertEndnote { .. }
            | Mutation::DeleteEndnote { .. }
            | Mutation::ConvertFootnoteToEndnote { .. }
            | Mutation::CreateBookmark { .. }
            | Mutation::DeleteBookmark { .. }
            | Mutation::InsertTextAnchor { .. }
            | Mutation::DeleteTextAnchor { .. }
            | Mutation::InsertIndexMarker { .. }
            | Mutation::RenameBookmark { .. }
            | Mutation::MoveBookmark { .. }
            | Mutation::DeleteHyperlink { .. }
            | Mutation::EditHyperlink { .. }
            | Mutation::InsertField { .. }
            | Mutation::SetFieldValue { .. }
            | Mutation::SetContentControlValue { .. }
            | Mutation::ToggleContentControl { .. }
            | Mutation::ChooseContentControlItem { .. } => {
                self.translate_text(mutation, mint_offset)
            }
            Mutation::AcceptTrackedChange { .. }
            | Mutation::RejectTrackedChange { .. }
            | Mutation::RecordChange { .. }
            | Mutation::AcceptChange { .. }
            | Mutation::RejectChange { .. }
            | Mutation::InsertComment { .. }
            | Mutation::ReplyComment { .. }
            | Mutation::InsertCommentThread { .. }
            | Mutation::SetCommentAnchor { .. }
            | Mutation::SetPerson { .. }
            | Mutation::ResolveComment { .. }
            | Mutation::DeleteComment { .. }
            | Mutation::EditComment { .. } => self.translate_review(mutation),
            Mutation::PlaceImage { .. }
            | Mutation::ReplaceImageBytes { .. }
            | Mutation::RelinkImage { .. } => self.translate_images(mutation),
            Mutation::InsertTable { .. }
            | Mutation::SetRowHeight { .. }
            | Mutation::SetColumnWidth { .. }
            | Mutation::InsertTableRow { .. }
            | Mutation::DeleteTable { .. }
            | Mutation::DeleteTableRow { .. }
            | Mutation::InsertTableColumn { .. }
            | Mutation::DeleteTableColumn { .. }
            | Mutation::InsertHeaderRow { .. }
            | Mutation::RemoveHeaderRow { .. }
            | Mutation::InsertFooterRow { .. }
            | Mutation::RemoveFooterRow { .. }
            | Mutation::SetCellSpan { .. } => self.translate_tables(mutation, mint_offset),
            // Engine ADR 1394 — the Direct Layout panels' edits.
            Mutation::ReplaceFont { .. }
            | Mutation::SetBookmarkDestination { .. }
            | Mutation::CreateArticle { .. }
            | Mutation::RenameArticle { .. }
            | Mutation::DeleteArticle { .. }
            | Mutation::AddArticleMember { .. }
            | Mutation::RemoveArticleMember { .. }
            | Mutation::MoveArticleMember { .. }
            | Mutation::AnchorFrame { .. }
            | Mutation::ReleaseAnchoredFrame { .. }
            | Mutation::SetStyleExportTag { .. }
            | Mutation::ApplyFieldRemedy { .. } => {
                self.translate_direct_layout(mutation, mint_offset)
            }
            // Engine ADR 1398 — the last Direct Layout panels' edits.
            Mutation::SetTargetEffectProperty { .. }
            | Mutation::SetGuideLocked { .. }
            | Mutation::MoveFrameToPage { .. } => self.translate_panel_gaps(mutation),
            _ => None,
        }
    }
}

/// Editor-ops — the element a structural-insert Operation created,
/// mapped to the channel's `ElementId` so the `MutationApplied` reply
/// can carry it (the editor selects the fresh element).
/// B-04 — leaf ElementId -> NodeId (groups and non-page-item ids map
/// to None and reject wire-side). Used by the plugin-metadata carrier,
/// which targets leaf page items only.
fn element_to_leaf_node_id(
    id: &crate::element_selection::ElementId,
) -> Option<paged_mutate::NodeId> {
    use crate::element_selection::ElementId;
    Some(match id {
        ElementId::TextFrame(s) => paged_mutate::NodeId::TextFrame(s.clone()),
        ElementId::Rectangle(s) => paged_mutate::NodeId::Rectangle(s.clone()),
        ElementId::Oval(s) => paged_mutate::NodeId::Oval(s.clone()),
        ElementId::GraphicLine(s) => paged_mutate::NodeId::GraphicLine(s.clone()),
        ElementId::Polygon(s) => paged_mutate::NodeId::Polygon(s.clone()),
        _ => return None,
    })
}

/// B-04 / W1.20 — group-member ElementId -> NodeId. Leaf page items
/// AND `Group`s (the v2 nested-create case) map through; non-page-item
/// ids (StoryRange / Table / TableCell) map to None and reject
/// wire-side.
fn element_to_member_node_id(
    id: &crate::element_selection::ElementId,
) -> Option<paged_mutate::NodeId> {
    use crate::element_selection::ElementId;
    Some(match id {
        ElementId::Group(s) => paged_mutate::NodeId::Group(s.clone()),
        other => return element_to_leaf_node_id(other),
    })
}

/// Inspector P1 — map a wire `ElementId` to the apply layer's
/// `NodeId`. Unlike `path_node_id_for`, this version handles every
/// element kind including Oval / Group; the apply layer may refuse
/// some `(NodeId, PropertyPath)` combinations, but routing decides
/// that at apply time.
pub(crate) fn element_to_node_id(id: &crate::element_selection::ElementId) -> paged_mutate::NodeId {
    use crate::element_selection::ElementId;
    use paged_mutate::NodeId;
    match id {
        ElementId::TextFrame(s) => NodeId::TextFrame(s.clone()),
        ElementId::Rectangle(s) => NodeId::Rectangle(s.clone()),
        ElementId::Oval(s) => NodeId::Oval(s.clone()),
        ElementId::Polygon(s) => NodeId::Polygon(s.clone()),
        ElementId::GraphicLine(s) => NodeId::GraphicLine(s.clone()),
        ElementId::Group(s) => NodeId::Group(s.clone()),
        ElementId::Instance(s) => NodeId::Instance(s.clone()),
        ElementId::StoryRange {
            story_id,
            start,
            end,
            cell,
            paragraph,
        } => NodeId::StoryRange {
            story_id: story_id.clone(),
            start: *start,
            end: *end,
            cell: cell.as_ref().map(|c| paged_mutate::operation::CellAddr {
                table_id: c.table_id.clone(),
                row: c.row,
                col: c.col,
            }),
            paragraph: *paragraph,
        },
        ElementId::Table { story_id, table_id } => NodeId::Table {
            story_id: story_id.clone(),
            table_id: table_id.clone(),
        },
        ElementId::TableCell {
            story_id,
            table_id,
            row,
            col,
        } => NodeId::TableCell {
            story_id: story_id.clone(),
            table_id: table_id.clone(),
            row: *row,
            col: *col,
        },
    }
}
