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

//! Shapes of a sheet, read on demand: the `xdr:sp` and `xdr:cxnSp` anchors of
//! its drawing parts (sheet ADR 530).
//!
//! Nothing here is stored or rewritten: the drawing part round-trips
//! byte-identical (spec §10.2). The session asks for the shapes of a sheet
//! when it places it. A shape is read as authored: its anchor, its preset (or
//! custom) geometry with the adjust values, its flips and rotation, and its
//! fill, outline and effects through the shared DrawingML reader; the page
//! lowering evaluates the geometry (`dml-geom`) and maps the paint
//! (`dml-native`), the same two crates paged.slide lowers its shapes with.

use crate::parts::pictures::{anchor_of, item_link, PictureAnchor};
use crate::parts::shape_text::{self, ShapeText};
use crate::rels::{part_dir, resolve_target, REL_DRAWING};
use crate::xtree::XNode;
use crate::XlsxDocument;
use dml_geom::CustomGeometry;
use paged_ooxml::drawingml::{Fill, Line, ShapeProperties};
use paged_ooxml::tree::{El, Ns};
use sheet_core::SheetId;

/// The geometry a shape names.
#[derive(Clone, Debug, PartialEq)]
pub enum ShapeGeometry {
    /// `a:prstGeom` with its `a:avLst` as `(name, formula)`.
    Preset {
        name: String,
        adjust: Vec<(String, String)>,
    },
    /// `a:custGeom`.
    Custom(Box<CustomGeometry>),
}

/// One shape or connector of a sheet.
#[derive(Clone, Debug, PartialEq)]
pub struct SheetShape {
    /// A stable handle: `<drawing part>#<anchor index>`.
    pub id: String,
    pub name: String,
    pub anchor: PictureAnchor,
    /// An `xdr:cxnSp` (a line or connector), not an `xdr:sp`.
    pub connector: bool,
    pub geometry: ShapeGeometry,
    /// `a:xfrm` flips, rotation (60 000ths of a degree) and `a:ext` (EMU),
    /// when the shape states them.
    pub flip_h: bool,
    pub flip_v: bool,
    pub rot: i64,
    pub ext: Option<(i64, i64)>,
    /// Fill, outline and effects as authored, the style references
    /// (`xdr:style`) filled in for what the shape leaves out.
    pub props: ShapeProperties,
    /// The text of the shape's `xdr:txBody`, paragraphs joined by a newline.
    pub text: String,
    /// The same text as authored: runs, alignment and insets.
    pub body: Option<ShapeText>,
    /// The outline has arrowheads (`a:headEnd` / `a:tailEnd`).
    pub arrowheads: bool,
    /// The external URL its `a:hlinkClick` names (sheet ADR 531).
    pub link: Option<String>,
}

impl SheetShape {
    /// A line, which may be as flat as it likes.
    pub fn is_line(&self) -> bool {
        let named = |name: &str| name == "line" || name.contains("Connector");
        self.connector
            || matches!(&self.geometry, ShapeGeometry::Preset { name, .. } if named(name))
    }
}

/// The widths (EMU) of a theme's three line styles (`a:lnStyleLst`), which
/// `a:lnRef idx` names from 1 on.
pub(super) type LineWidths = [i64; 3];

/// The Office theme's.
const OFFICE_LINES: LineWidths = [6_350, 12_700, 19_050];

fn line_widths(theme: &[u8]) -> Option<LineWidths> {
    let theme = paged_ooxml::tree::parse(theme).ok()?;
    let list = theme
        .child(Ns::A, "themeElements")?
        .child(Ns::A, "fmtScheme")?
        .child(Ns::A, "lnStyleLst")?;
    let mut out = OFFICE_LINES;
    for (width, line) in out.iter_mut().zip(list.children_named(Ns::A, "ln")) {
        // A line that states none is three quarters of a point wide.
        *width = line.attr_i64("w").unwrap_or(9_525);
    }
    Some(out)
}

/// The `xdr:style` references fill in what `spPr` does not state: the fill
/// (`a:fillRef`) and the outline (`a:lnRef`). A reference of index 0 is none.
fn apply_style(props: &mut ShapeProperties, style: Option<&El>, widths: &LineWidths) {
    let Some(style) = style else {
        return;
    };
    if props.fill.is_none() {
        if let Some(f) = style.child(Ns::A, "fillRef") {
            if f.attr_i64("idx").unwrap_or(0) > 0 {
                props.fill = paged_ooxml::drawingml::color_in(f).map(Fill::Solid);
            }
        }
    }
    let ln = style.child(Ns::A, "lnRef");
    let idx = ln.and_then(|l| l.attr_i64("idx")).unwrap_or(0);
    let width = widths[(idx.clamp(1, 3) - 1) as usize];
    let from_style = || -> Option<Fill> {
        (idx > 0)
            .then(|| paged_ooxml::drawingml::color_in(ln?))
            .flatten()
            .map(Fill::Solid)
    };
    match &mut props.line {
        None => {
            if let Some(fill) = from_style() {
                props.line = Some(Line {
                    width: Some(width),
                    fill: Some(fill),
                    ..Line::default()
                });
            }
        }
        Some(l) => {
            if l.fill.is_none() {
                l.fill = from_style();
            }
            if l.width.is_none() && idx > 0 {
                l.width = Some(width);
            }
        }
    }
}

fn geometry_of(sp_pr: &El) -> Option<ShapeGeometry> {
    if let Some(p) = sp_pr.child(Ns::A, "prstGeom") {
        let adjust = p
            .child(Ns::A, "avLst")
            .map(|l| {
                l.children_named(Ns::A, "gd")
                    .filter_map(|g| {
                        Some((g.attr("name")?.to_string(), g.attr("fmla")?.to_string()))
                    })
                    .collect()
            })
            .unwrap_or_default();
        return Some(ShapeGeometry::Preset {
            name: p.attr("prst")?.to_string(),
            adjust,
        });
    }
    sp_pr
        .child(Ns::A, "custGeom")
        .map(|c| ShapeGeometry::Custom(Box::new(dml_geom::read::custom_geometry(c))))
}

fn text_of(body: Option<&El>) -> String {
    let Some(body) = body else {
        return String::new();
    };
    body.children_named(Ns::A, "p")
        .map(|p| {
            p.children
                .iter()
                .filter(|r| r.local == "r" || r.local == "fld")
                .filter_map(|r| r.child(Ns::A, "t").map(El::deep_text))
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("\n")
        .trim_matches('\n')
        .to_string()
}

/// An `xdr:sp` or `xdr:cxnSp`, its link left out; `None` for one without a
/// geometry.
pub(super) fn read(
    el: &El,
    id: String,
    anchor: PictureAnchor,
    widths: &LineWidths,
) -> Option<SheetShape> {
    let child = |name: &str| el.children.iter().find(|c| c.local == name);
    let sp_pr = child("spPr")?;
    let geometry = geometry_of(sp_pr)?;
    let mut props = paged_ooxml::drawingml::shape_properties(sp_pr, &|_| None);
    apply_style(&mut props, child("style"), widths);
    let xfrm = sp_pr.child(Ns::A, "xfrm");
    let c_nv = child("nvSpPr")
        .or_else(|| child("nvCxnSpPr"))
        .and_then(|n| n.children.iter().find(|c| c.local == "cNvPr"));
    let arrowheads = props.line.as_ref().is_some_and(|l| {
        [&l.head, &l.tail]
            .iter()
            .any(|e| e.as_ref().is_some_and(|e| e.kind != "none"))
    });
    Some(SheetShape {
        id,
        name: c_nv
            .and_then(|c| c.attr("name"))
            .unwrap_or_default()
            .to_string(),
        anchor,
        connector: el.local == "cxnSp",
        geometry,
        flip_h: xfrm.and_then(|x| x.attr_bool("flipH")).unwrap_or(false),
        flip_v: xfrm.and_then(|x| x.attr_bool("flipV")).unwrap_or(false),
        rot: xfrm.and_then(|x| x.attr_i64("rot")).unwrap_or(0),
        ext: xfrm
            .and_then(|x| x.child(Ns::A, "ext"))
            .and_then(|e| Some((e.attr_i64("cx")?, e.attr_i64("cy")?))),
        props,
        text: text_of(child("txBody")),
        body: shape_text::read(child("txBody"), child("style")).filter(|t| !t.is_empty()),
        arrowheads,
        link: None,
    })
}

impl XlsxDocument {
    /// How wide the lines are that a shape's style names.
    pub(super) fn line_widths(&self) -> LineWidths {
        let theme = || {
            let rels = self.rels_of_part(&self.workbook_part)?;
            let rel = rels.by_type_suffix("/theme")?;
            let part = resolve_target(part_dir(&self.workbook_part), &rel.target);
            line_widths(&self.part_bytes(&part)?)
        };
        theme().unwrap_or(OFFICE_LINES)
    }

    /// Every shape and connector of a sheet's drawings, in anchor order.
    pub fn shapes_of(&self, sheet: SheetId) -> Vec<SheetShape> {
        let mut out = Vec::new();
        let Some(ws) = self.part_name_of(sheet) else {
            return out;
        };
        let Some(rels) = self.rels_of_part(ws) else {
            return out;
        };
        let widths = self.line_widths();
        for rel in rels.all_of_type(REL_DRAWING) {
            let drawing = resolve_target(part_dir(ws), &rel.target);
            let Some(bytes) = self.part_bytes(&drawing) else {
                continue;
            };
            let drels = self.rels_of_part(&drawing);
            let (Ok(root), Ok(dml_root)) = (XNode::parse(&bytes), paged_ooxml::tree::parse(&bytes))
            else {
                continue;
            };
            for (i, a) in root.children.iter().enumerate() {
                let connector = a.child("cxnSp").is_some();
                if a.child("sp").is_none() && !connector {
                    continue;
                }
                let Some(anchor) = anchor_of(a) else {
                    continue;
                };
                let Some(el) = dml_root
                    .children
                    .get(i)
                    .filter(|el| el.local == a.local())
                    .and_then(|el| {
                        el.children
                            .iter()
                            .find(|c| c.local == "sp" || c.local == "cxnSp")
                    })
                else {
                    continue;
                };
                let Some(mut shape) = read(el, format!("{drawing}#{i}"), anchor, &widths) else {
                    continue;
                };
                shape.link = drels.as_ref().and_then(|r| {
                    let nv = a
                        .child("sp")
                        .or_else(|| a.child("cxnSp"))
                        .and_then(|n| n.child("nvSpPr").or_else(|| n.child("nvCxnSpPr")))
                        .and_then(|n| n.child("cNvPr"));
                    item_link(nv, r)
                });
                out.push(shape);
            }
        }
        out
    }
}

impl XlsxDocument {
    /// Engine ADR 1096 — write a shape's preset back: the `a:prstGeom` (or
    /// an `a:custGeom` it replaces) of shape `id` (`<drawing part>#<anchor
    /// index>`, [`SheetShape::id`]) becomes preset `name` with `adjusts` as
    /// its `a:avLst` (`("adj", "val 16667")`). Every other byte of the
    /// drawing part stays. `Ok(false)` when it already says so.
    pub fn set_shape_preset(
        &mut self,
        id: &str,
        name: &str,
        adjusts: &[(String, String)],
    ) -> Result<bool, crate::error::XlsxError> {
        use crate::error::XlsxError;
        use crate::splice::{children_of, root_children, splice};
        let missing = || XlsxError::Structure(format!("no shape {id}"));
        if dml_geom::preset_geometry(name).is_none() {
            return Err(XlsxError::Structure(format!("no preset named {name:?}")));
        }
        let (part, index) = id.rsplit_once('#').ok_or_else(missing)?;
        let index: usize = index.parse().map_err(|_| missing())?;
        let bytes = self.part_bytes(part).ok_or_else(missing)?;
        let (anchors, _) = root_children(&bytes)?;
        let anchor = anchors.get(index).ok_or_else(missing)?;
        let child = |parent: &crate::splice::Span, names: &[&str]| {
            children_of(&bytes, parent)
                .map(|(kids, _)| kids.into_iter().find(|k| names.contains(&k.local.as_str())))
        };
        let sp = child(anchor, &["sp", "cxnSp"])?.ok_or_else(missing)?;
        let sp_pr = child(&sp, &["spPr"])?.ok_or_else(missing)?;
        let geom = child(&sp_pr, &["prstGeom", "custGeom"])?.ok_or_else(missing)?;
        let a = paged_ooxml::xml::prefix_of(&geom.qname).to_string();
        let esc = |v: &str| paged_ooxml::xml::escape_attr(v);
        let av: String = adjusts
            .iter()
            .map(|(n, f)| format!(r#"<{a}gd name="{}" fmla="{}"/>"#, esc(n), esc(f)))
            .collect();
        let av = if av.is_empty() {
            format!("<{a}avLst/>")
        } else {
            format!("<{a}avLst>{av}</{a}avLst>")
        };
        let xml = format!(r#"<{a}prstGeom prst="{}">{av}</{a}prstGeom>"#, esc(name));
        if &bytes[geom.start..geom.end] == xml.as_bytes() {
            return Ok(false);
        }
        let out = splice(&bytes, geom.start, geom.end, xml.as_bytes());
        self.set_part_bytes(part, out);
        Ok(true)
    }
}
