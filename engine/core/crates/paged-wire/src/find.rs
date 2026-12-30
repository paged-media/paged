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

//! Find and replace (engine ADRs 1021, 1346): what to find, how its
//! pattern reads, and a hit.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

/// Engine ADR 1021 — how a find pattern reads.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum FindMode {
    /// The text as written (Word's specials `^p` `^t` `^l` `^m` `^?` `^#`
    /// `^$` `^^` still apply).
    #[default]
    Literal,
    /// Word's wildcards: `?` `*` `@` `<` `>` `[…]` `[!…]` `{n;m}` `(…)`.
    Wildcards,
    /// An ECMAScript regular expression.
    Regex,
    /// An ECMAScript regular expression taken exactly as written (engine
    /// ADR 1346): no `^x` specials, paragraphs separated by `\n` (a page
    /// break's paragraph too), a forced line break U+2028, `^` and `$` the
    /// searched text's start and end; an empty match is a hit (an
    /// insertion point). In the replacement `$&` and `$0` are the found
    /// text, `$1`… its groups and `$$` a dollar; nothing else is special.
    Pattern,
}

/// Engine ADR 1021 — what to find.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FindSpec {
    pub find: String,
    /// One story; every story when absent.
    #[serde(default)]
    pub story_id: Option<String>,
    #[serde(default)]
    pub mode: FindMode,
    #[serde(default)]
    pub match_case: bool,
    #[serde(default)]
    pub whole_word: bool,
    /// Only hits in paragraphs of this style (`ParagraphStyle/<id>`).
    #[serde(default)]
    pub paragraph_style: Option<String>,
    /// Only hits whose runs all carry this character style.
    #[serde(default)]
    pub character_style: Option<String>,
    /// At most this many hits.
    #[serde(default)]
    pub limit: Option<u32>,
    /// Only hits inside these story characters `[start, end]` of
    /// `story_id` (engine ADR 1346): the text searched is the range's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub range: Option<[u32; 2]>,
    /// A replacement to spell out per hit (engine ADR 1530): each hit's
    /// `replacement` says what `findReplace` would put there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replace: Option<String>,
}

/// Engine ADR 1530 — one hit of a find, by where it starts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FoundAt {
    pub story_id: String,
    /// The hit's `start`, in caret offsets.
    pub start: u32,
}

/// The payload of `findReplace` (engine ADR 1021): replace the first hit of
/// `spec` in document order, or every hit, as one undo step.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FindReplace {
    pub spec: FindSpec,
    pub replace: String,
    #[serde(default)]
    pub replace_all: bool,
    /// Pass by the hits that name a `skip`: locked, hidden, on a parent
    /// page or overset (engine ADR 1530).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[tsify(optional)]
    pub eligible_only: bool,
    /// Replace this hit and no other (engine ADR 1530).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
    #[tsify(optional)]
    pub at: Option<FoundAt>,
    /// Put the replacement's paragraphs in this style.
    #[serde(default)]
    pub paragraph_style: Option<String>,
    /// Put the replacement in this character style.
    #[serde(default)]
    pub character_style: Option<String>,
}

/// Engine ADR 1021 — one find hit.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FindHit {
    pub story_id: String,
    /// `[start, end)` in caret offsets: UTF-8 bytes, one per paragraph
    /// break (what `insertText` / `deleteRange` take).
    pub start: u32,
    pub end: u32,
    /// The same hit in story characters (what `applyStyle` and the
    /// story-range paths take).
    pub char_start: u32,
    pub char_end: u32,
    /// The paragraph the hit starts in.
    pub paragraph: u32,
    /// The matched text.
    pub text: String,
    /// Up to 30 characters either side, within the paragraph.
    pub context: String,
    /// Where the hit starts in `context`, in bytes.
    pub context_offset: u32,
    /// The regex groups `$1`…, `None` for one that did not take part.
    #[serde(default)]
    pub groups: Vec<Option<String>>,
    /// v92 (engine ADR 1390) — the page the hit starts on; `None` when it
    /// is not set (overset, or its story is on no page).
    #[serde(default)]
    pub page_id: Option<String>,
    /// v92 — the frame it starts in.
    #[serde(default)]
    pub frame_id: Option<String>,
    /// v92 — why a change would pass it by; `None`: it is eligible.
    #[serde(default)]
    pub skip: Option<FindSkip>,
    /// What `spec.replace` puts in for this hit (engine ADR 1530); `None`
    /// without one, or when it cannot be put in (`^m`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replacement: Option<String>,
}

/// v92 (engine ADR 1390) — why a find hit is not one a change takes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum FindSkip {
    /// Its frame, or the frame's layer, is locked.
    Locked,
    /// Its frame, or the frame's layer, is hidden.
    Hidden,
    /// Its frame is on a parent (master) spread.
    Parent,
    /// It is overset: past the last frame of its thread.
    Overset,
}
