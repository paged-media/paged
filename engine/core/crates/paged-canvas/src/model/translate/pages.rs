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

//! Pages and layers: pages, spreads' page setup, layers, guides, masters and
//! their overrides, and sections.

use super::*;

impl CanvasModel {
    pub(super) fn translate_pages(
        &self,
        mutation: &Mutation,
        mint_offset: &mut u64,
    ) -> Option<paged_mutate::Operation> {
        use paged_mutate::{NodeId, Operation, PropertyPath, Value};
        match mutation {
            Mutation::InsertPage {
                after_page_id,
                master_id,
            } => Some(Operation::InsertPage {
                after_page_id: after_page_id.as_ref().map(|p| p.0.clone()),
                master_id: master_id.clone(),
                spread_self_id: None,
                page_self_id: None,
                restore_spread_json: None,
            }),
            Mutation::DeletePage { page_id } => Some(Operation::RemovePage {
                page_id: page_id.0.clone(),
            }),
            Mutation::SetFacingPages { facing } => {
                Some(Operation::SetFacingPages { facing: *facing })
            }
            Mutation::ResizePage { page_id, bounds } => Some(Operation::SetProperty {
                node: NodeId::Page(page_id.0.clone()),
                path: PropertyPath::PageBounds,
                value: Value::Bounds([bounds.0, bounds.1, bounds.2, bounds.3]),
            }),
            Mutation::SetPageMetadata {
                page,
                key,
                value,
                caller,
            } => Some(Operation::SetProperty {
                node: NodeId::Page(page.0.clone()),
                path: PropertyPath::PluginMetadata,
                value: Value::PluginMetadata {
                    key: key.clone(),
                    value: value.clone(),
                    caller: caller.clone(),
                    prev: None,
                },
            }),
            Mutation::LayerSetVisible { layer_id, visible } => Some(Operation::SetProperty {
                node: NodeId::Layer(layer_id.clone()),
                path: PropertyPath::LayerVisible,
                value: Value::Bool(*visible),
            }),
            Mutation::LayerSetLocked { layer_id, locked } => Some(Operation::SetProperty {
                node: NodeId::Layer(layer_id.clone()),
                path: PropertyPath::LayerLocked,
                value: Value::Bool(*locked),
            }),
            Mutation::LayerSetPrintable {
                layer_id,
                printable,
            } => Some(Operation::SetProperty {
                node: NodeId::Layer(layer_id.clone()),
                path: PropertyPath::LayerPrintable,
                value: Value::Bool(*printable),
            }),
            Mutation::LayerSetName { layer_id, name } => Some(Operation::SetProperty {
                node: NodeId::Layer(layer_id.clone()),
                path: PropertyPath::LayerName,
                value: Value::Text(name.clone()),
            }),
            Mutation::LayerMove {
                layer_id,
                new_index,
            } => Some(Operation::MoveLayer {
                layer_id: layer_id.clone(),
                new_index: *new_index as usize,
            }),
            Mutation::LayerInsert { position, name } => Some(Operation::InsertLayer {
                position: *position as usize,
                name: name.clone(),
                self_id: None,
                restore: None,
            }),
            Mutation::LayerRemove { layer_id } => Some(Operation::RemoveLayer {
                layer_id: layer_id.clone(),
            }),
            Mutation::InsertGuide {
                spread_id,
                orientation,
                position,
                page_index,
                spread,
            } => Some(Operation::InsertGuide {
                spread_id: spread_id.clone(),
                orientation: *orientation,
                position: *position,
                page_index: *page_index,
                guide_id: None,
                locked: false,
                spread: *spread,
            }),
            // On another page it is a composite (engine ADR 1529).
            Mutation::MoveGuide {
                guide_id,
                position,
                page: None,
            } => Some(Operation::MoveGuide {
                guide_id: guide_id.clone(),
                position: *position,
            }),
            Mutation::DeleteGuide { guide_id } => Some(Operation::DeleteGuide {
                guide_id: guide_id.clone(),
            }),
            Mutation::ApplyMasterToPage { page, master } => Some(Operation::ApplyMasterToPage {
                page: page.0.clone(),
                master: master.clone(),
            }),
            Mutation::OnMaster { master, mutation } => {
                let inner =
                    self.try_translate_frame_mutation_to_operation(mutation, mint_offset)?;
                Some(Operation::OnMaster {
                    master_id: master.clone(),
                    op: Box::new(inner),
                })
            }
            Mutation::CreateMaster {
                master,
                name,
                width_pt,
                height_pt,
                duplicate_of,
            } => Some(Operation::CreateMaster {
                master_id: master.clone(),
                name: name.clone(),
                width_pt: *width_pt,
                height_pt: *height_pt,
                duplicate_of: duplicate_of.clone(),
                restore_json: None,
            }),
            Mutation::DeleteMaster { master } => Some(Operation::DeleteMaster {
                master_id: master.clone(),
            }),
            Mutation::RenameMaster { master, name } => Some(Operation::RenameMaster {
                master_id: master.clone(),
                name: name.clone(),
            }),
            Mutation::SetPageOverrides { page, overrides } => Some(Operation::SetPageOverrides {
                page: page.0.clone(),
                overrides: overrides.clone(),
            }),
            // Engine ADR 1026 — the copies' ids are minted here, from the
            // same number lines as a paste's.
            Mutation::OverrideMasterItems {
                page,
                items,
                empty_text,
            } => {
                let copy =
                    paged_mutate::override_copy(&self.scene, page.as_str(), items, *empty_text)
                        .ok()?;
                let demand = paged_mutate::snippet_demand(&copy.snippet);
                let story_ids = self.mint_story_ids(demand.stories, *mint_offset);
                let ids = (0..demand.items)
                    .map(|_| self.mint_page_item_id_with_offset(mint_offset))
                    .collect();
                Some(Operation::OverrideMasterItems {
                    page: page.0.clone(),
                    items: items.clone(),
                    ids,
                    story_ids,
                    empty_text: *empty_text,
                })
            }
            Mutation::MovePage { page, after } => Some(Operation::MovePage {
                page_id: page.0.clone(),
                after_page_id: after.as_ref().map(|a| a.0.clone()),
            }),
            Mutation::PlacePage { page, origin_pt } => Some(Operation::SetProperty {
                node: NodeId::Page(page.0.clone()),
                path: PropertyPath::PageCanvasOrigin,
                value: Value::Lengths(origin_pt.map(|(x, y)| vec![x, y]).unwrap_or_default()),
            }),
            Mutation::DuplicatePage { page } => Some(Operation::DuplicatePage {
                page: page.0.clone(),
                clone_spread_json: None,
            }),
            Mutation::InsertSection {
                at_page,
                prefix,
                numbering_style,
                start_at,
            } => Some(Operation::InsertSection {
                at_page: at_page.0.clone(),
                prefix: prefix.clone(),
                numbering_style: numbering_style.clone(),
                start_at: *start_at,
                self_id: None,
            }),
            Mutation::EditSection {
                section_id,
                prefix,
                numbering_style,
                start_at,
            } => Some(Operation::EditSection {
                section_id: section_id.clone(),
                prefix: prefix.clone(),
                numbering_style: numbering_style.clone(),
                start_at: *start_at,
            }),
            Mutation::DeleteSection { section_id } => Some(Operation::DeleteSection {
                section_id: section_id.clone(),
            }),
            _ => None,
        }
    }
}
