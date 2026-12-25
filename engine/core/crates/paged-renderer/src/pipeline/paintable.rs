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

//! What of a document a build paints.

use paged_scene::Document;

use super::PipelineOptions;

/// The document without what `options` or its own pages leave out, and the
/// options to build it with; `None` when it is built as it is.
pub(super) fn reduced<'a>(
    document: &Document,
    options: &PipelineOptions<'a>,
) -> Option<(Document, PipelineOptions<'a>)> {
    if options.omit_nonprinting && document.has_nonprinting() {
        let options = PipelineOptions {
            omit_nonprinting: false,
            ..options.clone()
        };
        return Some((document.without_nonprinting(), options));
    }
    // A spread without a page (its pages missing from the file, or without
    // readable bounds) has nowhere to paint its items: they are left out,
    // never routed to a neighbour's page.
    document
        .has_pageless_items()
        .then(|| (document.without_pageless_items(), options.clone()))
}
