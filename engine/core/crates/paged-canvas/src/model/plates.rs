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

//! Engine ADR 1391 — the separations plate view: the Ink Manager's routing
//! as the plates read it, the screen's plate view and the inks at a point.

use paged_renderer::PageId;

use super::CanvasModel;
use crate::channel::{InkAtPlate, InkAtReading};

impl CanvasModel {
    /// Engine ADR 1391 — the Ink Manager's settings as the one routing
    /// rule the PDF export, the plate view and the ink coverage read.
    pub fn ink_routing(&self) -> paged_compose::InkRouting {
        let mut routing = paged_compose::InkRouting::default();
        for (id, s) in &self.ink_settings {
            if s.convert_to_process {
                routing.convert_to_process.push(id.clone());
            }
            if let Some(target) = &s.alias_to {
                routing.aliases.push((id.clone(), target.clone()));
            }
        }
        routing
    }

    /// Engine ADR 1391 — every spot swatch's CMYK alternate (8-bit), by
    /// swatch id: a plate's colour, and the ink an alias lands on where
    /// the page does not use the target itself.
    pub fn spot_alternates(&self) -> Vec<(String, [u8; 4])> {
        self.scene
            .palette
            .colors
            .iter()
            .filter(|(_, c)| c.model == paged_model::ColorModel::Spot)
            .filter_map(|(id, c)| {
                let cmyk = c.effective_cmyk()?;
                Some((
                    id.clone(),
                    cmyk.map(|v| (v / 100.0 * 255.0).round().clamp(0.0, 255.0) as u8),
                ))
            })
            .collect()
    }

    /// Engine ADR 1391 — the plate view `spec` asks for, with the Ink
    /// Manager's routing and the inks' colours.
    pub fn plate_view(
        &self,
        spec: &crate::view::PlateViewSettings,
    ) -> paged_gpu::plates::PlateView {
        paged_gpu::plates::PlateView {
            plates: spec.plates(),
            mode: spec.plate_mode(),
            routing: self.ink_routing(),
            alternates: self.spot_alternates(),
        }
    }

    /// Engine ADR 1391 — a key for the screen's plate view: the plates
    /// asked and the routing they are drawn under; `None` without one.
    pub fn plate_view_key(&self) -> Option<u64> {
        use std::hash::{Hash, Hasher};
        let spec = self.view_settings.plates.as_ref()?;
        let mut h = std::collections::hash_map::DefaultHasher::new();
        spec.hash(&mut h);
        let routing = self.ink_routing();
        routing.convert_to_process.hash(&mut h);
        routing.aliases.hash(&mut h);
        Some(h.finish())
    }

    /// Engine ADR 1391 — `list` as the screen draws it: the plate view when
    /// the view settings name plates (over `bounds`, page pt), else the
    /// list itself.
    pub fn screen_list<'a>(
        &self,
        list: &'a paged_compose::DisplayList,
        bounds: paged_compose::Rect,
    ) -> std::borrow::Cow<'a, paged_compose::DisplayList> {
        match &self.view_settings.plates {
            Some(spec) => std::borrow::Cow::Owned(paged_gpu::plates::plate_list(
                list,
                &self.plate_view(spec),
                bounds,
            )),
            None => std::borrow::Cow::Borrowed(list),
        }
    }

    /// The inks the press puts down at `point` (page pt) of `page_id`: each
    /// plate the page uses after the Ink Manager's routing, its tint read
    /// off the plate view at one 144 dpi pixel (knockout and overprint as
    /// printed), and how much of that pixel the plates cannot measure.
    /// `None` for a page the document does not have.
    #[cfg(feature = "cpu")]
    pub fn ink_at(&self, page_id: &PageId, point: (f32, f32)) -> Option<InkAtReading> {
        let page = self.built.pages.iter().find(|p| &p.id == page_id)?;
        let routing = self.ink_routing();
        let plates = paged_gpu::plates::plates_of_list(&page.list, &routing);
        let reading = paged_gpu::plates::ink_at(&page.list, &routing, &plates, point);
        let total_pct = reading.total_pct();
        let plates = reading
            .tints
            .into_iter()
            .map(|t| {
                let ink_id = t.plate.id().to_string();
                let name = match &t.plate {
                    paged_gpu::plates::Plate::Spot(id) => self
                        .scene
                        .palette
                        .colors
                        .get(id)
                        .and_then(|c| c.name.clone())
                        .unwrap_or_else(|| id.clone()),
                    process => {
                        let mut name = process.id().to_string();
                        name[..1].make_ascii_uppercase();
                        name
                    }
                };
                InkAtPlate {
                    is_spot: t.plate.is_spot(),
                    ink_id,
                    name,
                    tint_pct: t.tint * 100.0,
                }
            })
            .collect();
        Some(InkAtReading {
            page_id: page_id.clone(),
            point,
            plates,
            total_pct,
            unmeasured_pct: reading.unmeasured * 100.0,
        })
    }
}
