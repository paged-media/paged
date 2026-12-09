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

//! Engine ADR 1358 — the option and answer types of XML import, export and
//! XPath, shared by every surface: `paged xml` fills them from its flags, a
//! script's option object deserialises into them (camelCase keys, unknown
//! keys refused).

use serde::{Deserialize, Serialize};

use crate::VPath;

/// How an imported file meets the structure.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum XmlImportMode {
    /// The file's root is matched with the element it is imported into:
    /// its attributes are copied, its children matched by tag in order and
    /// merged, the rest added. A different root tag is appended.
    #[default]
    Merge,
    /// The file's root is added as the element's last child.
    Append,
}

/// How an XML file is imported (`paged xml import`, `paged.importXml`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct XmlImportOptions {
    pub mode: XmlImportMode,
    /// The element imported into (an element id); the root when absent.
    pub under: Option<String>,
    /// Text that is only white space between elements is dropped.
    pub ignore_whitespace: bool,
    /// Text and structure only: an `href` places no picture.
    pub text_only: bool,
    /// An element the file repeats more often than the structure holds it
    /// is added after the last one of its tag (in placed text as its own
    /// paragraph); off, it merges into that last one.
    pub clone_repeats: bool,
}

impl Default for XmlImportOptions {
    fn default() -> Self {
        Self {
            mode: XmlImportMode::Merge,
            under: None,
            ignore_whitespace: false,
            text_only: false,
            clone_repeats: true,
        }
    }
}

/// How the structure is exported (`paged xml export`, `paged.exportXml`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct XmlExportOptions {
    /// The element exported (an element id); the root when absent.
    pub from: Option<String>,
    /// Characters outside ASCII written as character references.
    pub character_references: bool,
}

/// Where imported XML comes from.
#[derive(Debug, Clone, PartialEq)]
pub enum XmlSource {
    /// A file; a relative `href` in it is relative to its folder.
    Path(VPath),
    /// The XML itself; a relative `href` is refused.
    Text(String),
}

/// What an XPath expression selected (engine ADR 1358): an element, an
/// attribute of one, or a text of one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XPathHit {
    /// The element selected, or the one holding the attribute or text.
    pub element: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attribute: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

impl XPathHit {
    pub fn element(id: &str) -> Self {
        Self {
            element: id.to_string(),
            attribute: None,
            value: None,
            text: None,
        }
    }
}
