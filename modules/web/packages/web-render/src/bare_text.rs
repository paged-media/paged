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

//! Text that stands beside blocks, not inside one (feature = `blitz`).
//!
//! CSS gives such a run an anonymous block. A flow is cut by consuming
//! elements, which an anonymous block is none of: the run stayed on the
//! first frame, or came again on each. Here every such run gets an element
//! around it before the flow is cut.

use blitz_dom::node::NodeKind;
use blitz_dom::{qual_name, Attribute, BaseDocument, LocalName, Node, QualName};
use style::computed_values::float::T as Float;
use style::computed_values::position::T as Position;
use style::values::specified::box_::{DisplayInside, DisplayOutside};

/// The element put around a run: a name no stylesheet has a rule for.
const TAG: &str = "paged-run";

/// How a node takes part in its parent's layout.
#[derive(Clone, Copy, PartialEq)]
enum Part {
    /// Nothing of its own: white space, a comment, what floats or is placed.
    Neutral,
    Inline,
    Block,
}

fn part(node: &Node) -> Part {
    if node.data.kind() == NodeKind::Comment || node.is_whitespace_node() {
        return Part::Neutral;
    }
    if node.is_text_node() {
        return Part::Inline;
    }
    let Some(styles) = node.primary_styles() else {
        return Part::Neutral;
    };
    let placed = matches!(
        styles.clone_position(),
        Position::Absolute | Position::Fixed
    );
    if placed || styles.clone_float() != Float::None {
        return Part::Neutral;
    }
    let display = styles.clone_display();
    match display.outside() {
        DisplayOutside::None if display.inside() == DisplayInside::Contents => Part::Block,
        DisplayOutside::None => Part::Neutral,
        DisplayOutside::Inline if !node.is_or_contains_block() => Part::Inline,
        _ => Part::Block,
    }
}

/// The runs among the children of `id`: from the first inline node to the
/// last before the next block. None where everything is inline, which is a
/// paragraph of its own, unless `id` is the `root` of the flow.
fn runs(doc: &BaseDocument, id: usize, root: bool) -> Vec<Vec<usize>> {
    let children = doc.get_node(id).map_or(&[][..], |n| &n.children);
    let parts = children
        .iter()
        .map(|c| (*c, doc.get_node(*c).map_or(Part::Neutral, part)));
    let parts: Vec<_> = parts.collect();
    if !root && !parts.iter().any(|(_, p)| *p == Part::Block) {
        return Vec::new();
    }
    parts
        .split(|(_, p)| *p == Part::Block)
        .filter_map(|run| {
            let first = run.iter().position(|(_, p)| *p == Part::Inline)?;
            let last = run.iter().rposition(|(_, p)| *p == Part::Inline)?;
            Some(run[first..=last].iter().map(|(c, _)| *c).collect())
        })
        .collect()
}

/// Put an element around every run of text beside blocks in the flow under
/// `root`. The document is resolved, and resolved again by whoever lays it
/// out next.
pub(crate) fn wrap(doc: &mut BaseDocument, root: usize) {
    let mut found = Vec::new();
    let mut todo = vec![root];
    while let Some(id) = todo.pop() {
        found.extend(runs(doc, id, id == root));
        if let Some(node) = doc.get_node(id) {
            todo.extend(node.children.iter().filter(|c| {
                let child = doc.get_node(**c);
                child.is_some_and(|n| n.element_data().is_some() && part(n) == Part::Block)
            }));
        }
    }
    if found.is_empty() {
        return;
    }
    let name = QualName {
        local: LocalName::from(TAG),
        ..qual_name!("div", html)
    };
    let mut m = doc.mutate();
    for run in found {
        let style = Attribute {
            name: qual_name!("style"),
            value: "display: block".into(),
        };
        let block = m.create_element(name.clone(), vec![style]);
        m.insert_nodes_before(run[0], &[block]);
        m.append_children(block, &run);
    }
}
