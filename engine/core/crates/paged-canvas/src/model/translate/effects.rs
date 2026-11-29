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

//! Appearance: opacity masks, expanding an appearance, and symbols
//! (definitions, instances and their links).

use super::*;

impl CanvasModel {
    pub(super) fn translate_effects(
        &self,
        mutation: &Mutation,
        mint_offset: &mut u64,
    ) -> Option<paged_mutate::Operation> {
        use paged_mutate::Operation;
        match mutation {
            // v58 (C-28) — opacity masks. `maskType` is a free string
            // on the wire (the editor sends what a dropdown produced);
            // anything that isn't "alpha" is Luminosity, Illustrator's
            // default. `restore_slot` is inverse-only and never rides
            // the wire, exactly like `ReleaseFrom`'s.
            Mutation::ApplyOpacityMask {
                target_id,
                mask_id,
                mask_type,
                invert,
                clip,
            } => Some(Operation::ApplyOpacityMask {
                target: element_to_leaf_node_id(target_id)?,
                mask: element_to_leaf_node_id(mask_id)?,
                mask_type: match mask_type.as_deref() {
                    Some("alpha") | Some("Alpha") => paged_mutate::OpacityMaskMode::Alpha,
                    _ => paged_mutate::OpacityMaskMode::Luminosity,
                },
                invert: invert.unwrap_or(false),
                clip: clip.unwrap_or(true),
            }),
            Mutation::ReleaseOpacityMask { target_id } => Some(Operation::ReleaseOpacityMask {
                target: element_to_leaf_node_id(target_id)?,
                restore_slot: None,
            }),
            // Engine ADR 1039 — symbols. The ids are minted here, on the
            // inserts' number lines; the kernel validates.
            Mutation::CreateSymbol {
                name,
                element_ids,
                symbol_id,
                replace,
                nine_slice,
            } => {
                let replace = replace.unwrap_or(true);
                Some(Operation::CreateSymbol {
                    symbol_id: symbol_id
                        .clone()
                        .unwrap_or_else(|| self.mint_symbol_id(*mint_offset)),
                    name: name.clone(),
                    sources: element_ids.iter().map(element_to_node_id).collect(),
                    replace,
                    instance_id: replace.then(|| self.mint_page_item_id_with_offset(mint_offset)),
                    nine_slice: *nine_slice,
                })
            }
            // Engine ADR 1042 — the item becomes what its vector effects
            // describe; the kernel bakes and refuses.
            Mutation::ExpandAppearance { element_id } => Some(Operation::ExpandAppearance {
                node: element_to_node_id(element_id),
                restore: None,
            }),
            Mutation::RedefineSymbol {
                symbol_id,
                element_ids,
                name,
                nine_slice,
                replace,
            } => {
                let replace = !element_ids.is_empty() && replace.unwrap_or(true);
                Some(Operation::RedefineSymbol {
                    symbol_id: symbol_id.clone(),
                    sources: element_ids.iter().map(element_to_node_id).collect(),
                    name: name.clone(),
                    nine_slice: nine_slice.clone(),
                    replace,
                    instance_id: replace.then(|| self.mint_page_item_id_with_offset(mint_offset)),
                })
            }
            Mutation::PlaceSymbolInstance {
                symbol_id,
                page_id,
                at,
                linear,
                nine_slice,
            } => {
                let (spread_id, (ox, oy), _) = self.page_insert_context(page_id)?;
                let (x, y) = match at {
                    Some(p) => *p,
                    None => {
                        let page = self
                            .scene
                            .spreads
                            .iter()
                            .flat_map(|s| s.spread.pages.iter())
                            .find(|p| p.self_id.as_deref() == Some(page_id.as_str()))?;
                        (page.bounds.width() / 2.0, page.bounds.height() / 2.0)
                    }
                };
                let [a, b, c, d] = linear.unwrap_or([1.0, 0.0, 0.0, 1.0]);
                Some(Operation::PlaceSymbolInstance {
                    symbol_id: symbol_id.clone(),
                    spread: spread_id,
                    transform: [a, b, c, d, x + ox, y + oy],
                    instance_id: Some(self.mint_page_item_id_with_offset(mint_offset)),
                    nine_slice: *nine_slice,
                })
            }
            Mutation::BreakSymbolLink { element_id } => {
                let instance = element_id.raw_id().to_string();
                let demand = paged_mutate::symbol_break_demand(&self.scene, &instance)?;
                let ids = (0..demand.items)
                    .map(|_| self.mint_page_item_id_with_offset(mint_offset))
                    .collect();
                let story_ids = self.mint_story_ids(demand.stories, *mint_offset);
                Some(Operation::BreakSymbolLink {
                    instance,
                    ids,
                    story_ids,
                })
            }
            Mutation::DeleteSymbol { symbol_id } => Some(Operation::DeleteSymbol {
                symbol_id: symbol_id.clone(),
            }),
            _ => None,
        }
    }
}
