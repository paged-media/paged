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

//! The losses an IDML export reports, as a worker of any protocol sends
//! them.

use serde::Deserialize;

/// The code of an IDML export loss an older worker sent as a sentence.
pub const IDML_LEGACY_LOSS: &str = "idml.legacy";

/// `IdmlExported.lost` in either form: entries, or a pre-rider worker's
/// sentences (each an [`IDML_LEGACY_LOSS`] entry, dropped, the sentence its
/// message).
pub(super) fn read_idml_losses<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Vec<paged_model::report::LossEntry>, D::Error> {
    use paged_model::report::{LossEntry, LossSeverity};
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Either {
        Entry(LossEntry),
        Line(String),
    }
    Ok(Vec::<Either>::deserialize(d)?
        .into_iter()
        .map(|row| match row {
            Either::Entry(e) => e,
            Either::Line(line) => LossEntry::new(IDML_LEGACY_LOSS, LossSeverity::Dropped, line),
        })
        .collect())
}
