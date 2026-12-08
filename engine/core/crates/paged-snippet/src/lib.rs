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

//! # paged-snippet — page items as an IDML snippet, and back (engine ADR 1351)
//!
//! [`export_snippet`] writes page items as an `.idms`: the engine's own copy
//! (ADR 193's snippet: the items whole, the stories, styles and swatches
//! they name) is pasted in place onto a blank page of the items' page size,
//! that document is written by the IDML writer, and the package is
//! flattened into the snippet ([`idms::to_snippet`]). [`place_snippet`]
//! reads one: unflattened onto a page of the target's size
//! ([`idms::to_package`]), opened by the IDML reader, copied whole and
//! pasted into the document — one undo step — in place (the items keep
//! their position relative to the page, as on InDesign's centred page) or
//! with their top-left at a point. So a snippet is read and written by the
//! same reader, writer, copy and paste a document is, and InDesign's
//! snippets and paged's are one format.

pub mod idms;

use paged_canvas::channel::Mutation;
use paged_canvas::element_selection::ElementId;
use paged_canvas::{CanvasModel, CanvasOptions};
use paged_wire::PageId;
use serde::{Deserialize, Serialize};

/// Write `items` (page items of one spread) as an `.idms` snippet.
pub fn export_snippet(model: &CanvasModel, items: &[ElementId]) -> Result<String, String> {
    if items.is_empty() {
        return Err("a snippet needs at least one page item".into());
    }
    let (json, _, _) = model.export_elements(items)?;
    let copy = paged_mutate::parse_snippet(&json).map_err(|e| e.to_string())?;
    // The page the items were copied from gives the blank its size, so
    // Paste in Place keeps their place on it.
    let (w, h) = copy
        .page_id
        .as_deref()
        .and_then(|id| model.pages().into_iter().find(|p| p.self_id == id))
        .map_or((612.0, 792.0), |p| (p.size_pt[0], p.size_pt[1]));
    let mut scratch = CanvasModel::new_blank("snippet", w, h, CanvasOptions::default())
        .map_err(|e| format!("{e:?}"))?;
    let page = scratch
        .pages()
        .first()
        .map(|p| p.self_id.clone())
        .ok_or("the blank has no page")?;
    scratch
        .apply_mutation(&Mutation::PasteElements {
            snippet: json,
            page_id: PageId(page),
            center: None,
        })
        .map_err(|e| format!("the items could not be copied: {e:?}"))?;
    let idml = scratch
        .export_idml()
        .map_err(|e| format!("the IDML writer refused the items: {e}"))?;
    idms::to_snippet(&idml)
}

/// Where a placed snippet goes.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct PlaceSnippetOptions {
    /// The page: its id, or its 1-based number (default the first).
    pub page: Option<String>,
    /// The snippet's top-left on the page, pt; absent, the items keep their
    /// place relative to the page (InDesign's original location).
    pub at: Option<[f32; 2]>,
}

/// What a placed snippet made.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlacedSnippet {
    /// The placed items (the roots, back to front).
    pub items: Vec<String>,
    pub page: String,
}

/// Place the `.idms` snippet `idms` into `model`, one undo step.
pub fn place_snippet(
    model: &mut CanvasModel,
    idms: &str,
    options: &PlaceSnippetOptions,
) -> Result<PlacedSnippet, String> {
    let pages = model.pages();
    let page = match options.page.as_deref().map(str::trim) {
        None | Some("") => pages.first(),
        Some(p) => match p.trim_start_matches('#').parse::<usize>() {
            Ok(n) if n >= 1 => pages.get(n - 1),
            _ => pages.iter().find(|s| s.self_id == p),
        },
    }
    .ok_or_else(|| format!("the document has no page {:?}", options.page))?;
    let (w, h) = (page.size_pt[0], page.size_pt[1]);
    let package = idms::to_package(idms, f64::from(w), f64::from(h))?;
    let scratch = CanvasModel::load("snippet", &package, CanvasOptions::default())
        .map_err(|e| format!("the snippet does not read: {e:?}"))?;
    let roots: Vec<ElementId> = scratch
        .scene_tree()
        .into_iter()
        .flat_map(|spread| roots(&spread))
        .collect();
    if roots.is_empty() {
        return Err("the snippet holds no page items".into());
    }
    let (json, _, _) = scratch.export_elements(&roots)?;
    let center = match options.at {
        Some([x, y]) => {
            let b = paged_mutate::parse_snippet(&json)
                .map_err(|e| e.to_string())?
                .bounds;
            Some((x + (b[3] - b[1]) / 2.0, y + (b[2] - b[0]) / 2.0))
        }
        None => None,
    };
    let outcome = model
        .apply_mutation(&Mutation::PasteElements {
            snippet: json,
            page_id: PageId(page.self_id.clone()),
            center,
        })
        .map_err(|e| format!("the snippet could not be placed: {e:?}"))?;
    let mut items: Vec<String> = outcome
        .minted
        .iter()
        .map(|m| paged_wire::Address::from(m.element.clone()).to_string())
        .collect();
    if items.is_empty() {
        items.extend(
            outcome
                .created_id
                .as_ref()
                .map(|e| paged_wire::Address::from(e.clone()).to_string()),
        );
    }
    Ok(PlacedSnippet {
        items,
        page: page.self_id.clone(),
    })
}

/// The top-level page items under a scene-tree node (a spread's pages'
/// items and its pasteboard's), not a group's members.
fn roots(node: &paged_canvas::channel::SceneTreeNode) -> Vec<ElementId> {
    let mut out = Vec::new();
    for child in &node.children {
        match &child.id {
            Some(id) => out.push(id.clone()),
            None => out.extend(roots(child)),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(name: &str) -> CanvasModel {
        let s = paged_gen::samples::build(name).expect("a sample");
        let bytes = paged_gen::write_idml(&s).expect("writes");
        CanvasModel::load(name, &bytes, CanvasOptions::default()).expect("loads")
    }

    fn items_of_first_page(m: &CanvasModel) -> Vec<ElementId> {
        let tree = m.scene_tree();
        let spread = tree.first().expect("a spread");
        roots(spread)
    }

    #[test]
    fn page_items_round_trip_through_a_snippet() {
        let source = sample("text");
        let items = items_of_first_page(&source);
        assert!(!items.is_empty());
        let idms = export_snippet(&source, &items).expect("exports");
        assert!(idms.starts_with("<?xml"));
        assert!(idms.contains("<?aid SnippetType=\"PageItem\"?>"));
        assert!(idms.contains("<Spread Self="));
        assert!(idms.contains("<Story Self="));
        assert!(!idms.contains("<Page "), "a snippet holds no page");

        // Placed into a blank of the same size, in place: the same text and
        // the same page-relative bounds.
        let page = source.pages()[0].clone();
        let mut target = CanvasModel::new_blank(
            "t",
            page.size_pt[0],
            page.size_pt[1],
            CanvasOptions::default(),
        )
        .unwrap();
        let placed = place_snippet(&mut target, &idms, &PlaceSnippetOptions::default()).unwrap();
        assert_eq!(placed.items.len(), items.len(), "{placed:?}");
        // The text of the stories the first spread's frames hold.
        let text = |m: &CanvasModel| {
            let ids = items_of_first_page(m);
            let mut t: Vec<String> = m
                .element_geometry(&ids)
                .iter()
                .filter_map(|g| g.story_id.as_deref())
                .filter_map(|s| m.story_content(s))
                .map(|c| {
                    c.paragraphs
                        .iter()
                        .flat_map(|p| p.runs.iter().map(|r| r.text.clone()))
                        .collect::<String>()
                })
                .collect();
            t.sort();
            t
        };
        assert_eq!(text(&target), text(&source));
        let boxes = |m: &CanvasModel| {
            let ids = items_of_first_page(m);
            let mut b: Vec<[i64; 4]> = m
                .element_geometry(&ids)
                .iter()
                .map(|g| {
                    let [a, b, c, d, e, f] =
                        g.item_transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
                    let pts = [(g.bounds[1], g.bounds[0]), (g.bounds[3], g.bounds[2])]
                        .map(|(x, y)| (a * x + c * y + e, b * x + d * y + f));
                    [pts[0].1, pts[0].0, pts[1].1, pts[1].0].map(|v| v.round() as i64)
                })
                .collect();
            b.sort();
            b
        };
        assert_eq!(boxes(&target), boxes(&source));

        // At a point: the snippet's top-left there.
        let mut at = CanvasModel::new_blank("a", 612.0, 792.0, CanvasOptions::default()).unwrap();
        place_snippet(
            &mut at,
            &idms,
            &PlaceSnippetOptions {
                page: Some("1".into()),
                at: Some([100.0, 200.0]),
            },
        )
        .unwrap();
        let tops = boxes(&at);
        assert_eq!(tops.iter().map(|b| b[0]).min(), Some(200), "{tops:?}");
        assert_eq!(tops.iter().map(|b| b[1]).min(), Some(100), "{tops:?}");
    }

    #[test]
    fn what_is_not_a_snippet_is_refused() {
        let mut m = CanvasModel::new_blank("t", 612.0, 792.0, CanvasOptions::default()).unwrap();
        assert!(place_snippet(&mut m, "<Document/>", &PlaceSnippetOptions::default()).is_err());
        assert!(place_snippet(&mut m, "not xml <", &PlaceSnippetOptions::default()).is_err());
        assert!(export_snippet(&m, &[]).is_err());
    }
}
