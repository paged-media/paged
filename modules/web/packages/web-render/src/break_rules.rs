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

//! Fragmentation rules (feature = `blitz`): `break-before`, `break-after`,
//! `break-inside`, `orphans`, `widows` and `@page` margins, as the elements
//! of a document have them.
//!
//! The pinned Stylo builds these properties for Gecko only, so the computed
//! style never carries them. They are read from the text of every `<style>`
//! element plus each element's `style` attribute ([`crate::page_css`]), with
//! rule selectors matched by Blitz's own selector engine. The cascade is simplified (ADR 412): rules apply in source
//! order, a later rule wins per property, an inline `style` wins over every
//! rule; specificity is not compared. `@media` blocks are skipped (the
//! engine lays out for the screen), so are other at-rules except `@page`.
//!
//! A frame is a page box (ADR 412): `@page` margins inset the content of
//! every frame; `@page size` is not applied, the frame's size is the page
//! size.

use std::collections::HashMap;

use blitz_dom::BaseDocument;

use crate::page_css::{
    parse_declarations, scan_stylesheet, Between, BreakProps, PageBox, Within, DEFAULT_ORPHANS,
    DEFAULT_WIDOWS,
};

/// Every element's fragmentation properties, resolved once per flow.
/// Node ids are stable across the flow's DOM mutations (removing a node or
/// editing a text node does not renumber the others).
#[derive(Debug, Default)]
pub struct BreakRules {
    by_node: HashMap<usize, BreakProps>,
    pub page: PageBox,
}

impl BreakRules {
    /// Read every `<style>` element and `style` attribute of `doc`.
    pub fn from_doc(doc: &BaseDocument) -> Self {
        let mut rules = BreakRules::default();
        let css = style_text(doc);
        let sheet = scan_stylesheet(&css);
        rules.page = sheet.page;
        for (selector, props) in &sheet.rules {
            let Ok(ids) = doc.query_selector_all(selector) else {
                continue; // a selector the engine cannot parse
            };
            for id in ids {
                rules.by_node.entry(id).or_default().merge(props);
            }
        }
        // Inline `style` attributes win over every rule.
        let mut stack = vec![doc.root_node().id];
        while let Some(id) = stack.pop() {
            let Some(node) = doc.get_node(id) else {
                continue;
            };
            if let Some(el) = node.element_data() {
                if let Some(style) = el
                    .attrs()
                    .iter()
                    .find(|a| &*a.name.local == "style")
                    .map(|a| a.value.as_str())
                {
                    let props = parse_declarations(style);
                    if !props.is_empty() {
                        rules.by_node.entry(id).or_default().merge(&props);
                    }
                }
            }
            stack.extend(node.children.iter().copied());
        }
        rules
    }

    /// Whether no element declares a fragmentation property.
    pub fn is_empty(&self) -> bool {
        self.by_node.is_empty()
    }

    fn props(&self, id: usize) -> BreakProps {
        self.by_node.get(&id).copied().unwrap_or_default()
    }

    pub fn before(&self, id: usize) -> Between {
        self.props(id).before.unwrap_or(Between::Auto)
    }

    pub fn after(&self, id: usize) -> Between {
        self.props(id).after.unwrap_or(Between::Auto)
    }

    pub fn inside(&self, id: usize) -> Within {
        self.props(id).inside.unwrap_or(Within::Auto)
    }

    /// `orphans` of `id` — an inherited property: the nearest ancestor-or-
    /// self that declares it, else the initial value 2.
    pub fn orphans(&self, doc: &BaseDocument, id: usize) -> u32 {
        self.inherited(doc, id, |p| p.orphans)
            .unwrap_or(DEFAULT_ORPHANS)
    }

    /// `widows` of `id` (inherited, initial 2).
    pub fn widows(&self, doc: &BaseDocument, id: usize) -> u32 {
        self.inherited(doc, id, |p| p.widows)
            .unwrap_or(DEFAULT_WIDOWS)
    }

    fn inherited(
        &self,
        doc: &BaseDocument,
        id: usize,
        pick: impl Fn(&BreakProps) -> Option<u32>,
    ) -> Option<u32> {
        let mut cur = Some(id);
        while let Some(n) = cur {
            if let Some(v) = self.by_node.get(&n).and_then(&pick) {
                return Some(v.max(1));
            }
            cur = doc.get_node(n).and_then(|node| node.parent);
        }
        None
    }
}

/// Apply the document's `@page` margins as the root element's PADDING, so
/// every frame lays its content out inside the page area. (Padding, not
/// margin: the engine ignores margins on the root element, and padding does
/// not collapse with the first child's margin, as a page margin does not.)
/// Returns the page box (no margins when the document declares no `@page`
/// rule).
pub fn apply_page_box(doc: &mut BaseDocument) -> PageBox {
    let page = scan_stylesheet(&style_text(doc)).page;
    if page.has_margin() {
        let html = doc.root_element().id;
        let [t, r, b, l] = page.margin_px;
        doc.set_style_property(html, "padding", &format!("{t}px {r}px {b}px {l}px"));
    }
    page
}

/// The concatenated text of every `<style>` element, in document order.
fn style_text(doc: &BaseDocument) -> String {
    let mut out = String::new();
    if let Ok(ids) = doc.query_selector_all("style") {
        for id in ids {
            if let Some(node) = doc.get_node(id) {
                out.push_str(&node.text_content());
                out.push('\n');
            }
        }
    }
    out
}
