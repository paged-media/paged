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

//! `ClearProperty` (engine ADR 1389): the `Set` of a path's unset value.

use paged_introspect::schema::{coerce, Input};
use paged_introspect::virtual_paths::{schema_for, CONTENT_PATH};
use paged_wire::VirtualTarget;

use super::virtual_set::Resolved;
use super::CanvasModel;

impl CanvasModel {
    /// Engine ADR 1389 — resolve one `ClearProperty`: the `Set` of the
    /// path's unset value (`null` as the schema reads it: no length, no
    /// colour, the empty text, the tri-state switch's "inherit"), so the
    /// object takes the value its styles (or the default) give it again.
    /// `Err` for a path the object does not have, a read-only one, the
    /// text itself, or a path that has no unset state (a value the object
    /// always carries, which clearing would not return to anything).
    pub fn resolve_clear(&self, address: &VirtualTarget, path: &str) -> Result<Resolved, String> {
        let kind = address.address_kind();
        let what = format!("{kind}.{path}");
        if path == CONTENT_PATH || path == "frameText" || path == "cellText" {
            return Err(format!(
                "{what}: the text is not a property with an inherited value"
            ));
        }
        let family = match address {
            VirtualTarget::Style { family, .. } => Some(family.as_str()),
            _ => None,
        };
        let row = schema_for(kind, family, path)
            .ok_or_else(|| format!("{what}: no such settable path on a {kind}"))?;
        if row.read_only || row.derived {
            return Err(format!("{what}: read-only (nothing local to clear)"));
        }
        if !row.nullable {
            return Err(format!(
                "{what}: has no local value to clear (the object always carries it)"
            ));
        }
        let unset = coerce(&row, Input::Null).map_err(|e| format!("{what}: {e}"))?;
        self.resolve_set(address, path, &unset)
    }
}
