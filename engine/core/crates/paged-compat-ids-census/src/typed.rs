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

//! Where typed inference joins the census. Census v0 counts member names
//! without their receivers: `contents` read on a story and on a cell are one
//! name. Over the adapter's object-model description (`paged-compat-ids-dom`,
//! ADR 1320), an implementation of [`ObjectModel`] names the classes that carry a member,
//! and the census attributes each use to a `Class.member` pair (the receiver
//! inferred from `app`, the collections and the assignments a script makes,
//! falling back to every class that carries the name). The coverage ratchet
//! weights those pairs.

/// What the census asks of the object-model description.
pub trait ObjectModel {
    /// The classes that carry `member`, as property or method; empty for a
    /// name the object model does not know (a script's own objects).
    fn owners(&self, member: &str) -> Vec<String>;
}

/// No description yet: every member stays untyped.
pub struct Untyped;

impl ObjectModel for Untyped {
    fn owners(&self, _member: &str) -> Vec<String> {
        Vec::new()
    }
}
