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

//! Tables: inserting and deleting tables, rows and columns, header and footer
//! rows, sizes and spans.

use super::*;

impl CanvasModel {
    pub(super) fn translate_tables(
        &self,
        mutation: &Mutation,
        mint_offset: &mut u64,
    ) -> Option<paged_mutate::Operation> {
        use paged_mutate::{NodeId, Operation};
        match mutation {
            // S-03 — table CREATE. Mirrors `InsertOval` (mint id →
            // InsertNode) but story-scoped: the parent is the host
            // story, and the node is a `NodeSpec::Table`. The minted
            // `self_id` becomes the table_id, surfaced as the outcome's
            // `created_id` (see `created_element_id`) so the caller can
            // address cells next.
            Mutation::InsertTable {
                story_id,
                rows,
                cols,
                header_rows,
                footer_rows,
                column_widths,
                row_heights,
                cell,
                paragraph,
                word,
            } => Some(Operation::InsertNode {
                parent: NodeId::Story(story_id.clone()),
                position: 0,
                node: paged_mutate::NodeSpec::Table {
                    self_id: self.mint_page_item_id_with_offset(mint_offset),
                    rows: *rows,
                    cols: *cols,
                    header_rows: *header_rows,
                    footer_rows: *footer_rows,
                    column_widths: column_widths.clone(),
                    row_heights: row_heights.clone(),
                    cell: cell.as_ref().map(|c| paged_mutate::operation::CellAddr {
                        table_id: c.table_id.clone(),
                        row: c.row,
                        col: c.col,
                    }),
                    cell_paragraph: *paragraph,
                    word: word.clone(),
                },
                z_slot: None,
            }),
            // ── W3.A1 table structure — 1:1 with the Operation. ──────
            Mutation::SetRowHeight {
                story_id,
                table_id,
                row,
                height,
                auto_grow,
            } => Some(Operation::SetRowHeight {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                row: *row,
                height: *height,
                auto_grow: *auto_grow,
                clear_auto_grow: false,
            }),
            Mutation::SetColumnWidth {
                story_id,
                table_id,
                col,
                width,
            } => Some(Operation::SetColumnWidth {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                col: *col,
                width: *width,
            }),
            Mutation::InsertTableRow {
                story_id,
                table_id,
                at,
            } => Some(Operation::InsertTableRow {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                at: *at,
                restore: None,
            }),
            Mutation::DeleteTable { story_id, table_id } => Some(Operation::RemoveNode {
                node: NodeId::Table {
                    story_id: story_id.clone(),
                    table_id: table_id.clone(),
                },
            }),
            Mutation::DeleteTableRow {
                story_id,
                table_id,
                at,
            } => Some(Operation::DeleteTableRow {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                at: *at,
            }),
            Mutation::InsertTableColumn {
                story_id,
                table_id,
                at,
            } => Some(Operation::InsertTableColumn {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                at: *at,
                restore: None,
            }),
            Mutation::DeleteTableColumn {
                story_id,
                table_id,
                at,
            } => Some(Operation::DeleteTableColumn {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                at: *at,
            }),
            // W1.12a — header / footer row inserts. The `restore` blob is
            // engine-internal (the Remove* inverse fills it); wire callers
            // always insert empties, so `restore: None`.
            Mutation::InsertHeaderRow { story_id, table_id } => Some(Operation::InsertHeaderRow {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                restore: None,
            }),
            Mutation::RemoveHeaderRow { story_id, table_id } => Some(Operation::RemoveHeaderRow {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
            }),
            Mutation::InsertFooterRow { story_id, table_id } => Some(Operation::InsertFooterRow {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                restore: None,
            }),
            Mutation::RemoveFooterRow { story_id, table_id } => Some(Operation::RemoveFooterRow {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
            }),
            // W1.12b — merge / split spans.
            Mutation::SetCellSpan {
                story_id,
                table_id,
                row,
                col,
                row_span,
                column_span,
            } => Some(Operation::SetCellSpan {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                row: *row,
                col: *col,
                row_span: *row_span,
                column_span: *column_span,
            }),
            _ => None,
        }
    }
}
