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

//! An element's id as the rest of the engine reads it: the bare `Self` id,
//! the address it parses from and prints as, and its kind's label.

use crate::{Address, ElementId};

impl ElementId {
    /// The bare `Self` id, regardless of kind. Useful when matching
    /// against parser/scene structures that only expose the string.
    /// For `StoryRange` this returns the story id; callers needing
    /// the range bounds should match on the variant.
    pub fn raw_id(&self) -> &str {
        match self {
            ElementId::TextFrame(id)
            | ElementId::Rectangle(id)
            | ElementId::Oval(id)
            | ElementId::Polygon(id)
            | ElementId::GraphicLine(id)
            | ElementId::Group(id)
            | ElementId::Instance(id) => id,
            ElementId::StoryRange { story_id, .. } => story_id,
            // The story is the container; table / cell ids ride the
            // variant. `raw_id` returns the story for table addresses
            // (callers needing the table / cell coords match on the
            // variant) — consistent with `StoryRange`.
            ElementId::Table { story_id, .. } | ElementId::TableCell { story_id, .. } => story_id,
        }
    }

    /// Parse an address (ADR 131, see [`Address`]) and keep it when it
    /// names an `ElementId` without needing a document: the six page-item
    /// forms (`textFrame:<id>`, `rectangle:<id>` — alias `rect:`, `oval:`,
    /// `polygon:`, `graphicLine:`, `group:`; also master-scoped) and
    /// `storyRange:<storyId>@<start>..<end>` (alias `story:…@…`).
    ///
    /// The grammar itself lives in [`Address::parse`], so this, the Boa
    /// bridge, the CLI and the catalog cannot disagree about it. A table
    /// or cell address (`table:<id>`, `cell:<id>/<r>,<c>`) needs the
    /// document to find its story and is resolved by the query module,
    /// not here; `frame:<id>` likewise needs the document for its kind.
    ///
    /// `None` on anything else — this is user input, so a bad address
    /// is an answer, never a panic.
    pub fn parse(s: &str) -> Option<Self> {
        Address::parse(s).ok()?.to_element_id()
    }

    /// The canonical address string ([`Address`]'s `Display`). Always
    /// `Some` since ADR 131 gave table and cell a form; the `Option` is
    /// kept so no call site moves. A table or cell address drops the
    /// story (the table `Self` is unique per document), so it parses back
    /// through a document's resolver, not through [`ElementId::parse`].
    pub fn to_address(&self) -> Option<String> {
        Some(Address::from(self.clone()).to_string())
    }

    /// What a person calls it, for a message: "text frame", "line".
    pub fn noun(&self) -> &'static str {
        match self {
            ElementId::TextFrame(_) => "text frame",
            ElementId::Rectangle(_) => "rectangle",
            ElementId::Oval(_) => "ellipse",
            ElementId::Polygon(_) => "path",
            ElementId::GraphicLine(_) => "line",
            ElementId::Group(_) => "group",
            ElementId::Instance(_) => "instance",
            ElementId::StoryRange { .. } => "text",
            ElementId::Table { .. } => "table",
            ElementId::TableCell { .. } => "table cell",
        }
    }

    /// Short human-readable kind label used by the Inspector panel
    /// and scene tree. Matches the IDML element name conventionally
    /// shown to designers.
    pub fn kind_label(&self) -> &'static str {
        match self {
            ElementId::TextFrame(_) => "TextFrame",
            ElementId::Rectangle(_) => "Rectangle",
            ElementId::Oval(_) => "Oval",
            ElementId::Polygon(_) => "Polygon",
            ElementId::GraphicLine(_) => "GraphicLine",
            ElementId::Group(_) => "Group",
            ElementId::Instance(_) => "Instance",
            ElementId::StoryRange { .. } => "StoryRange",
            ElementId::Table { .. } => "Table",
            ElementId::TableCell { .. } => "TableCell",
        }
    }
}
