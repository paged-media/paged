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

//! Engine ADR 1358 — an imported file merged into or appended to the
//! structure.
//!
//! The element imported into takes the file's root when it holds nothing
//! (its tag, attributes and content). Otherwise the file's root is added as
//! its last child when appending, or when the root's tag is not the
//! element's; with the same tag it is merged:
//!
//! * its attributes are copied onto the element;
//! * an element that tags a story takes the file's content as the story's
//!   whole text, its child elements tagging ranges of it;
//! * an element without child elements in the file takes its text;
//! * child elements are matched by tag, in order, and merged the same way;
//!   one the file repeats beyond the structure's count is added after the
//!   last of its tag (`cloneRepeats`, in placed text as its own paragraph)
//!   or merged into it; one with a tag the element lacks is added at its
//!   end;
//! * an `href` on an element that tags a graphic frame names the picture
//!   to place there (unless `textOnly`).

use paged_canvas::xml_edit::XmlDoc;
use paged_canvas::xml_view::{Placed, XmlNode, XmlPart};
use paged_host_api::{XmlImportMode, XmlImportOptions};

use super::read::{Element, Part};

/// A picture an imported `href` places: the frame's address and the href.
#[derive(Debug, Clone, PartialEq)]
pub struct Picture {
    pub frame: String,
    pub href: String,
}

/// What a merge did.
#[derive(Debug, Default)]
pub struct Merged {
    /// Elements added.
    pub added: usize,
    pub pictures: Vec<Picture>,
}

/// Merge or append `file` into `x` as `options` say.
pub fn import(
    x: &mut XmlDoc,
    file: &Element,
    options: &XmlImportOptions,
) -> Result<Merged, String> {
    let mut out = Merged::default();
    let in_story = match options.under.as_deref() {
        Some(id) => {
            x.element(id)?;
            x.story_of(id).is_some()
        }
        None => x.root.as_ref().is_some_and(|r| x.story_of(&r.id).is_some()),
    };
    let target = match options.under.as_deref() {
        Some(id) => x.find_mut(id).expect("found above"),
        None => x.root_mut(),
    };
    let graphic = matches!(target.placed, Placed::Item { .. });
    if target.parts.is_empty() && !graphic {
        target.tag = file.name.clone();
        copy_attributes(target, file);
        target.parts = convert_parts(&file.parts, &mut out.added);
    } else if options.mode == XmlImportMode::Append || target.tag != file.name {
        let node = convert(file, &mut out.added);
        target.parts.push(XmlPart::Element(node));
    } else {
        merge_into(target, file, options, in_story, &mut out);
    }
    Ok(out)
}

fn copy_attributes(target: &mut XmlNode, file: &Element) {
    for (k, v) in &file.attributes {
        match target.attributes.iter_mut().find(|(ok, _)| ok == k) {
            Some(slot) => slot.1 = v.clone(),
            None => target.attributes.push((k.clone(), v.clone())),
        }
    }
}

fn convert(file: &Element, added: &mut usize) -> XmlNode {
    *added += 1;
    let mut node = XmlNode::new(&file.name);
    node.attributes = file.attributes.clone();
    node.parts = convert_parts(&file.parts, added);
    node
}

fn convert_parts(parts: &[Part], added: &mut usize) -> Vec<XmlPart> {
    parts
        .iter()
        .map(|p| match p {
            Part::Text(t) => XmlPart::Text(t.clone()),
            Part::Element(e) => XmlPart::Element(convert(e, added)),
        })
        .collect()
}

/// The index in `node.parts` of its child element number `n` tagged `tag`.
fn nth_tagged(node: &XmlNode, tag: &str, n: usize) -> Option<usize> {
    node.parts
        .iter()
        .enumerate()
        .filter(|(_, p)| matches!(p, XmlPart::Element(e) if e.tag == tag))
        .nth(n)
        .map(|(i, _)| i)
}

fn child_at(node: &mut XmlNode, at: usize) -> &mut XmlNode {
    match &mut node.parts[at] {
        XmlPart::Element(e) => e,
        XmlPart::Text(_) => unreachable!("an element's index"),
    }
}

/// A story element takes the file's content as the story's whole text: its
/// child elements matched by tag in order keep their ids and attributes and
/// are merged, the others are added; the elements the file does not name
/// go with the text they tagged.
fn replace_story(
    target: &mut XmlNode,
    file: &Element,
    options: &XmlImportOptions,
    out: &mut Merged,
) {
    let mut old: Vec<Option<XmlNode>> = std::mem::take(&mut target.parts)
        .into_iter()
        .filter_map(|p| match p {
            XmlPart::Element(e) => Some(Some(e)),
            XmlPart::Text(_) => None,
        })
        .collect();
    let mut parts = Vec::new();
    for part in &file.parts {
        match part {
            Part::Text(t) => parts.push(XmlPart::Text(t.clone())),
            Part::Element(child) => {
                let slot = old
                    .iter_mut()
                    .find(|o| o.as_ref().is_some_and(|n| n.tag == child.name));
                let node = match slot.and_then(Option::take) {
                    Some(mut node) => {
                        merge_into(&mut node, child, options, true, out);
                        node
                    }
                    None => convert(child, &mut out.added),
                };
                parts.push(XmlPart::Element(node));
            }
        }
    }
    target.parts = parts;
}

fn merge_into(
    target: &mut XmlNode,
    file: &Element,
    options: &XmlImportOptions,
    in_story: bool,
    out: &mut Merged,
) {
    copy_attributes(target, file);
    match &target.placed {
        Placed::Item { item, kind, .. } => {
            if let (Some(href), false) = (file.attribute("href"), options.text_only) {
                out.pictures.push(Picture {
                    frame: format!("{kind}:{item}"),
                    href: href.to_string(),
                });
            }
        }
        Placed::Story { .. } => {
            replace_story(target, file, options, out);
            return;
        }
        Placed::None | Placed::Range { .. } => {}
    }
    let in_story = in_story || matches!(target.placed, Placed::Range { .. });
    if file.children().next().is_none() {
        if !matches!(target.placed, Placed::Item { .. }) {
            let text = file.own_text();
            target.parts = if text.is_empty() {
                Vec::new()
            } else {
                vec![XmlPart::Text(text)]
            };
        }
        return;
    }
    let mut seen: Vec<(String, usize)> = Vec::new();
    for child in file.children() {
        let k = match seen.iter_mut().find(|(t, _)| *t == child.name) {
            Some((_, n)) => {
                *n += 1;
                *n - 1
            }
            None => {
                seen.push((child.name.clone(), 1));
                0
            }
        };
        if let Some(at) = nth_tagged(target, &child.name, k) {
            merge_into(child_at(target, at), child, options, in_story, out);
            continue;
        }
        let previous = if k > 0 {
            nth_tagged(target, &child.name, k - 1)
        } else {
            None
        };
        match previous {
            Some(at) if options.clone_repeats => {
                let node = convert(child, &mut out.added);
                let mut insert = at + 1;
                if in_story {
                    target.parts.insert(insert, XmlPart::Text("\n".into()));
                    insert += 1;
                }
                target.parts.insert(insert, XmlPart::Element(node));
            }
            Some(at) => merge_into(child_at(target, at), child, options, in_story, out),
            None => {
                let node = convert(child, &mut out.added);
                target.parts.push(XmlPart::Element(node));
            }
        }
    }
}
