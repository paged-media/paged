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

//! The symbols of an older version (engine ADR 1560): a library of outlines,
//! drawn again for every instance as items that say which one they are. They
//! become symbols of the document and instances of them.

use paged_geom::affine64::fitted;
use paged_mutate::{PropertyPath, Value};
use paged_vector_ops::path::{box_of, Node, Table, P};
use paged_wire::style_ops::ConvertSymbols;
use paged_wire::Mutation;
use serde::Deserialize;
use serde_json::{json, Map, Value as Json};

use super::super::{deleted, set, wide, Draft, Ops};
use super::store::{at, Library};
use crate::element_selection::ElementId;
use crate::model::CanvasModel;
use crate::PageId;

const OLD: Library = Library {
    name: "symbols",
    version: 1,
    list: "symbols",
};

/// The link of an item to the instance it is a part of.
const PART: &str = "symbolInstance";

/// What became of each symbol: its name in the library to its id.
const MOVED: &str = "migrated";

#[derive(Deserialize)]
struct Anchor {
    anchor: P,
    #[serde(default)]
    left: Option<P>,
    #[serde(default)]
    right: Option<P>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Outline {
    anchors: Vec<Anchor>,
    #[serde(default)]
    subpath_starts: Vec<usize>,
    #[serde(default)]
    subpath_open: Vec<bool>,
}

impl Outline {
    fn table(self) -> Option<Table> {
        let count = self.anchors.len();
        let nodes = self.anchors.into_iter().map(|a| Node {
            anchor: a.anchor,
            left: a.left.unwrap_or(a.anchor),
            right: a.right.unwrap_or(a.anchor),
        });
        let mut starts = self.subpath_starts;
        starts.retain(|s| *s < count);
        if starts.is_empty() {
            starts.push(0);
        }
        let mut open = self.subpath_open;
        open.resize(starts.len(), false);
        (count > 1).then(|| Table {
            nodes: nodes.collect(),
            starts,
            open,
        })
    }
}

#[derive(Deserialize, Default)]
struct Paint {
    #[serde(default)]
    fill: Option<String>,
    #[serde(default)]
    stroke: Option<String>,
    #[serde(default)]
    weight: Option<f32>,
}

/// A part of a symbol, about its registration point.
struct Part {
    table: Table,
    paint: Paint,
}

struct Symbol {
    id: String,
    name: String,
    /// Where it was drawn on its page.
    origin: P,
    parts: Vec<Part>,
}

impl Symbol {
    /// `None` for one that has an id but nothing that can be drawn.
    fn read(entry: &Json) -> Option<Symbol> {
        let text = |key: &str| {
            let text = entry.get(key).and_then(Json::as_str);
            text.filter(|t| !t.is_empty()).map(str::to_string)
        };
        let id = text("id")?;
        let parts = entry.get("pieces").and_then(Json::as_array);
        let part = |of: &Json| {
            let outline: Outline = serde_json::from_value(of.get("table")?.clone()).ok()?;
            let paint = of.get("paint").cloned().unwrap_or_default();
            Some(Part {
                table: outline.table()?,
                paint: serde_json::from_value(paint).unwrap_or_default(),
            })
        };
        let parts: Vec<Part> = parts.into_iter().flatten().filter_map(part).collect();
        (!parts.is_empty()).then(|| Symbol {
            name: text("name").unwrap_or_else(|| id.clone()),
            id,
            origin: point(entry.get("origin")),
            parts,
        })
    }

    /// The middle of the box the document keeps for it: of the points and
    /// the handles.
    fn centre(&self) -> P {
        let nodes = self.parts.iter().flat_map(|p| &p.table.nodes);
        let around = box_of(nodes.flat_map(|n| [n.anchor, n.left, n.right]));
        let [top, left, bottom, right] = around.unwrap_or_default();
        [(left + right) / 2.0, (top + bottom) / 2.0]
    }
}

fn point(of: Option<&Json>) -> P {
    let of = of.and_then(|v| serde_json::from_value(v.clone()).ok());
    of.unwrap_or_default()
}

/// An instance as it was drawn.
struct Drawing {
    symbol: String,
    instance: String,
    origin: P,
    /// Its items and which part each is, in the order of the parts.
    items: Vec<(ElementId, usize)>,
}

impl CanvasModel {
    /// The instances drawn for the symbols of the library.
    fn symbol_drawings(&self) -> Vec<Drawing> {
        let mut out: Vec<Drawing> = Vec::new();
        for (id, label) in self.labelled() {
            let Some(link) = at(&label, &["data", PART]) else {
                continue;
            };
            let text = |key: &str| link.get(key).and_then(Json::as_str);
            let (Some(symbol), Some(instance)) = (text("symbol"), text("instance")) else {
                continue;
            };
            let part = link.get("piece").and_then(Json::as_u64).unwrap_or(0) as usize;
            let there = |d: &&mut Drawing| d.instance == instance && d.symbol == symbol;
            match out.iter_mut().find(there) {
                Some(drawing) => drawing.items.push((id, part)),
                None => out.push(Drawing {
                    symbol: symbol.to_string(),
                    instance: instance.to_string(),
                    origin: point(link.get("origin")),
                    items: vec![(id, part)],
                }),
            }
        }
        for drawing in &mut out {
            drawing.items.sort_by_key(|(_, part)| *part);
        }
        out
    }

    /// The page an instance was drawn on, and where that is.
    fn page_of_drawing(&self, drawing: &Drawing) -> Option<(PageId, P)> {
        let items: Vec<ElementId> = drawing.items.iter().map(|(id, _)| id.clone()).collect();
        let mut on = self.element_geometry(&items).into_iter();
        on.find_map(|g| Some((g.page_id?, wide(g.page_origin?))))
    }

    /// Where an instance goes, on its page, for a symbol whose middle is
    /// `centre`: where its items are now, whatever was done to them since.
    fn fits(&self, symbol: &Symbol, drawing: &Drawing, centre: P, page: P) -> [f32; 6] {
        let (mut was, mut is) = (Vec::new(), Vec::new());
        for (id, part) in &drawing.items {
            let drawn = self.drawn(id).map(|d| d.on_spread());
            let part = symbol.parts.get(*part);
            let Some((drawn, part)) = drawn.zip(part) else {
                continue;
            };
            if drawn.nodes.len() == part.table.nodes.len() {
                let about = |[x, y]: P| (x - centre[0], y - centre[1]);
                let there = |[x, y]: P| (x - page[0], y - page[1]);
                was.extend(part.table.nodes.iter().map(|n| about(n.anchor)));
                is.extend(drawn.nodes.iter().map(|n| there(n.anchor)));
            }
        }
        let [x, y] = drawing.origin;
        let placed = [1.0, 0.0, 0.0, 1.0, x + centre[0], y + centre[1]];
        fitted(&was, &is).unwrap_or(placed).map(|v| v as f32)
    }

    pub(super) fn convert_symbols(&self, _: &ConvertSymbols) -> Ops {
        let op = "convertSymbols";
        if self.library_text(OLD)?.is_none() {
            return Ok(Vec::new());
        }
        let mut library = self.library(OLD).map_err(|why| format!("{op}: {why}"))?;
        let moved = library.get(MOVED).and_then(Json::as_object);
        let mut moved: Map<String, Json> = moved.cloned().unwrap_or_default();
        let old = library.get(OLD.list).and_then(Json::as_array);
        let old: Vec<Symbol> = old
            .into_iter()
            .flatten()
            .filter_map(Symbol::read)
            .filter(|s| !moved.contains_key(&s.id))
            .collect();
        if old.is_empty() {
            return Ok(Vec::new());
        }

        let drawings = self.symbol_drawings();
        let mut taken: Vec<String> = self.scene.symbols.iter().map(|s| s.id.clone()).collect();
        let mut draft = Draft::new("symbol");
        let (mut instances, mut gone) = (Vec::new(), Vec::new());
        for symbol in &old {
            let own = drawings.iter().filter(|d| d.symbol == symbol.id);
            let placed: Vec<_> = own
                .filter_map(|d| Some((d, self.page_of_drawing(d)?)))
                .collect();
            let (page, origin) = match placed.first() {
                Some((_, there)) => there.clone(),
                None => self.page_for(op, 0, None)?,
            };
            let mut number = 2;
            let mut id = symbol.id.clone();
            while taken.contains(&id) {
                id = format!("{}-{number}", symbol.id);
                number += 1;
            }
            taken.push(id.clone());

            let by = [origin[0] + symbol.origin[0], origin[1] + symbol.origin[1]];
            let by = [1.0, 0.0, 0.0, 1.0, by[0], by[1]];
            let mut parts = Vec::new();
            for part in &symbol.parts {
                let item = draft.insert(&page, origin, &part.table.map(&by));
                let Paint {
                    fill,
                    stroke,
                    weight,
                } = &part.paint;
                draft.paint(&item, fill.clone(), stroke.clone());
                if weight.is_some() {
                    let property = PropertyPath::FrameStrokeWeight;
                    draft.ops.push(set(&item, property, Value::Length(*weight)));
                }
                parts.push(item);
            }
            draft.ops.push(Mutation::CreateSymbol {
                name: symbol.name.clone(),
                element_ids: parts.clone(),
                symbol_id: Some(id.clone()),
                replace: Some(false),
                nine_slice: None,
            });
            draft.ops.extend(parts.iter().map(deleted));

            let centre = symbol.centre();
            for (drawing, (page, origin)) in placed {
                let [a, b, c, d, x, y] = self.fits(symbol, drawing, centre, origin);
                instances.push(Mutation::PlaceSymbolInstance {
                    symbol_id: id.clone(),
                    page_id: page,
                    at: Some((x, y)),
                    linear: Some([a, b, c, d]),
                    nine_slice: None,
                });
                let items: Vec<&ElementId> = drawing.items.iter().map(|(id, _)| id).collect();
                let group = self.group_of(items[0]);
                let own = group.filter(|g| self.leaves_of(g).iter().all(|l| items.contains(&l)));
                if let Some(ElementId::Group(group_id)) = own {
                    gone.push(Mutation::DissolveGroup { group_id });
                }
                gone.extend(items.into_iter().map(deleted));
            }
            moved.insert(symbol.id.clone(), id.into());
        }
        draft.ops.extend(instances);
        draft.ops.extend(gone);
        library[MOVED] = json!(moved);
        draft.ops.push(self.store_library(OLD, &library)?);
        Ok(draft.ops)
    }
}
