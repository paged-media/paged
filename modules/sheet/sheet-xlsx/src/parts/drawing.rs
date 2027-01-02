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

//! What lies on a sheet: the anchors of its drawing parts, read and edited.
//!
//! An item is known by its drawing part and its place among the anchors, as
//! the pictures and shapes of a sheet are. An edit replaces the bytes of the
//! anchor it means and nothing else: what the anchor holds stays as it is.

use dml_geom::place::{Placed, Space, Xfrm};
use paged_ooxml::tree::{El, Ns};
use paged_ooxml::units::EMU_PER_PT;
use sheet_core::SheetId;

use crate::error::XlsxError;
use crate::opc::PartEntry;
use crate::parts::chart::ParsedChart;
use crate::parts::pictures::{anchor_of, picture_dml, CellOffset, PictureAnchor, PictureDml};
use crate::parts::shapes::{self, LineWidths, SheetShape};
use crate::rels::{
    parse_rels, part_dir, rels_part_name, resolve_target, Relationships, REL_DRAWING,
};
use crate::splice::{attrs_of, children_of, render_tag, root_children, set_attr, splice, Span};
use crate::xtree::XNode;
use crate::XlsxDocument;

const RT_IMAGE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";
const NS_R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/// What an item shows.
#[derive(Clone, Debug, PartialEq)]
pub enum Content {
    /// A chart, by its part.
    Chart(String),
    Picture {
        /// The media part; none for a picture that is only linked.
        media: Option<String>,
        look: Option<Box<PictureDml>>,
    },
    Shape(Box<SheetShape>),
    /// The lowest first.
    Group(Vec<Item>),
    /// Something only its own application edits, in words (`slicer`).
    Other(&'static str),
}

/// An item and how it sits in what it lies on.
#[derive(Clone, Debug, PartialEq)]
pub struct Item {
    pub content: Content,
    pub xfrm: Xfrm,
}

/// One item of a sheet's drawings.
#[derive(Clone, Debug, PartialEq)]
pub struct DrawingItem {
    /// `<drawing part>#<anchor index>`.
    pub id: String,
    pub name: String,
    pub anchor: PictureAnchor,
    pub item: Item,
    /// The sheet's protection covers it.
    pub locked: bool,
    /// It is on the printed page too.
    pub prints: bool,
    pub hidden: bool,
}

impl DrawingItem {
    /// What is drawn in the item's `w` by `h` box (points), the lowest first:
    /// a group's items each where it sits in the box.
    pub fn leaves(&self, w: f64, h: f64) -> Vec<(&Content, Placed)> {
        // The anchor says where the item is and how big. It holds an item as
        // if it were not turned, or turned by a quarter when that is nearer.
        let own = &self.item.xfrm;
        let emu = |v: f64| (v * EMU_PER_PT).round() as i64;
        let ext = match quarter_turned(i64::from(own.rot)) {
            true => (emu(h), emu(w)),
            false => (emu(w), emu(h)),
        };
        let xfrm = Xfrm {
            off: ((emu(w) - ext.0) / 2, (emu(h) - ext.1) / 2),
            ext,
            ..own.clone()
        };
        let mut out = Vec::new();
        leaves_in(&self.item.content, &xfrm, &Space::PAGE, &mut out);
        out
    }
}

fn leaves_in<'i>(
    content: &'i Content,
    xfrm: &Xfrm,
    space: &Space,
    out: &mut Vec<(&'i Content, Placed)>,
) {
    let Content::Group(items) = content else {
        out.push((content, space.place(xfrm)));
        return;
    };
    let inside = space.child(xfrm);
    for item in items {
        leaves_in(&item.content, &item.xfrm, &inside, out);
    }
}

/// Where an item goes, in each of the ways an anchor may say it (EMU).
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct ItemPlace {
    pub from: CellOffset,
    pub to: CellOffset,
    pub at: (i64, i64),
    pub size: (i64, i64),
}

/// How an item moves among the ones it overlaps.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Order {
    Front,
    Forward,
    Backward,
    Back,
}

const CONTENT: [&str; 6] = ["sp", "cxnSp", "pic", "graphicFrame", "grpSp", "contentPart"];

/// The items in `parent`, also behind a choice of two markups.
fn items_in(parent: &El) -> impl Iterator<Item = &El> {
    parent
        .children
        .iter()
        .filter_map(|c| match c.is(Ns::Mc, "AlternateContent") {
            true => items_in_choice(c),
            false => Some(c).filter(|c| CONTENT.contains(&c.local.as_str())),
        })
}

fn items_in_choice(choices: &El) -> Option<&El> {
    let (choice, _) = paged_ooxml::tree::alternate(choices);
    let named = |c: &&El| CONTENT.contains(&c.local.as_str());
    choice?.children.iter().find(named)
}

/// What an item of a drawing is, with the targets of the drawing's
/// relationships.
struct Reader<'a> {
    id: &'a str,
    anchor: PictureAnchor,
    target: &'a dyn Fn(&str) -> Option<String>,
    widths: &'a LineWidths,
}

impl Reader<'_> {
    fn item(&self, el: &El, depth: usize) -> Item {
        let child = |name: &str| el.children.iter().find(|c| c.local == name);
        let props = child("spPr").or_else(|| child("grpSpPr"));
        let frame = match el.local.as_str() {
            "graphicFrame" => child("xfrm"),
            _ => props.and_then(|p| p.child(Ns::A, "xfrm")),
        };
        let content = match el.local.as_str() {
            "pic" => self.picture(el),
            "sp" | "cxnSp" => shapes::read(el, self.id.to_string(), self.anchor, self.widths)
                .map_or(Content::Other("object"), |s| Content::Shape(Box::new(s))),
            // A file may nest them as deep as it likes.
            "grpSp" if depth < 32 => {
                Content::Group(items_in(el).map(|c| self.item(c, depth + 1)).collect())
            }
            "graphicFrame" => self.frame(el),
            "contentPart" => Content::Other("ink drawing"),
            _ => Content::Other("object"),
        };
        Item {
            content,
            xfrm: frame.map(xfrm_of).unwrap_or_default(),
        }
    }

    fn picture(&self, el: &El) -> Content {
        let fill = el.children.iter().find(|c| c.local == "blipFill");
        let blip = fill.and_then(|f| f.child(Ns::A, "blip"));
        Content::Picture {
            media: blip
                .and_then(|b| b.attr_ns(Ns::R, "embed"))
                .and_then(|id| (self.target)(id)),
            look: picture_dml(el),
        }
    }

    fn frame(&self, el: &El) -> Content {
        let data = el
            .child(Ns::A, "graphic")
            .and_then(|g| g.child(Ns::A, "graphicData"));
        let chart = data
            .and_then(|d| d.children.iter().find(|c| c.local == "chart"))
            .and_then(|c| c.attr_ns(Ns::R, "id"))
            .and_then(|id| (self.target)(id));
        let uri = data.and_then(|d| d.attr("uri")).unwrap_or_default();
        match chart {
            Some(part) => Content::Chart(part),
            None if uri.ends_with("/slicer") => Content::Other("slicer"),
            None if uri.ends_with("/timeslicer") => Content::Other("timeline"),
            None if uri.ends_with("/diagram") => Content::Other("SmartArt graphic"),
            None => Content::Other("object"),
        }
    }
}

fn xfrm_of(el: &El) -> Xfrm {
    let pair = |name: &str, x: &str, y: &str| {
        let c = el.child(Ns::A, name)?;
        Some((c.attr_i64(x)?, c.attr_i64(y)?))
    };
    Xfrm {
        off: pair("off", "x", "y").unwrap_or_default(),
        ext: pair("ext", "cx", "cy").unwrap_or_default(),
        rot: el.attr_i64("rot").unwrap_or(0) as i32,
        flip_h: el.attr_bool("flipH").unwrap_or(false),
        flip_v: el.attr_bool("flipV").unwrap_or(false),
        ch_off: pair("chOff", "x", "y"),
        ch_ext: pair("chExt", "cx", "cy"),
    }
}

/// The part a relationship of `drawing` names, when it is in the package.
fn target_of(rels: &Relationships, drawing: &str, id: &str) -> Option<String> {
    let rel = rels.items.iter().find(|r| r.id == id)?;
    (rel.target_mode.as_deref() != Some("External"))
        .then(|| resolve_target(part_dir(drawing), &rel.target))
}

fn missing(id: &str) -> XlsxError {
    XlsxError::Structure(format!("There is no object {id} on the sheet."))
}

/// The drawing part and the anchor index of an item's id.
fn place_of(id: &str) -> Result<(&str, usize), XlsxError> {
    let (part, index) = id.rsplit_once('#').ok_or_else(|| missing(id))?;
    Ok((part, index.parse().map_err(|_| missing(id))?))
}

impl XlsxDocument {
    /// The drawing parts of a sheet.
    fn drawings_of(&self, sheet: SheetId) -> Vec<String> {
        let Some(ws) = self.part_name_of(sheet) else {
            return Vec::new();
        };
        let Some(rels) = self.rels_of_part(ws) else {
            return Vec::new();
        };
        rels.all_of_type(REL_DRAWING)
            .map(|rel| resolve_target(part_dir(ws), &rel.target))
            .collect()
    }

    /// Counts the times a part of the package was written: what was read from
    /// the package holds as long as it is the same.
    pub fn parts_revision(&self) -> u64 {
        self.container.revision()
    }

    /// Everything that lies on a sheet, the lowest first.
    pub fn drawing_items(&self, sheet: SheetId) -> Vec<DrawingItem> {
        let mut out = Vec::new();
        let widths = self.line_widths();
        for drawing in self.drawings_of(sheet) {
            let Some(bytes) = self.part_bytes(&drawing) else {
                continue;
            };
            let (Ok(root), Ok(tree)) = (XNode::parse(&bytes), paged_ooxml::tree::parse(&bytes))
            else {
                continue;
            };
            let rels = self.rels_of_part(&drawing);
            let target = |id: &str| target_of(rels.as_ref()?, &drawing, id);
            for (i, (a, el)) in root.children.iter().zip(&tree.children).enumerate() {
                let (Some(anchor), Some(item)) = (anchor_of(a), items_in(el).next()) else {
                    continue;
                };
                let id = format!("{drawing}#{i}");
                let reader = Reader {
                    id: &id,
                    anchor,
                    target: &target,
                    widths: &widths,
                };
                let props = item
                    .children
                    .iter()
                    .find(|c| c.local.starts_with("nv"))
                    .and_then(|nv| nv.children.iter().find(|c| c.local == "cNvPr"));
                let with_sheet = |what: &str| {
                    a.child("clientData")
                        .and_then(|c| c.attr(what))
                        .is_none_or(|v| v != "0" && v != "false")
                };
                out.push(DrawingItem {
                    name: props
                        .and_then(|p| p.attr("name"))
                        .unwrap_or_default()
                        .to_string(),
                    hidden: props.and_then(|p| p.attr_bool("hidden")).unwrap_or(false),
                    locked: with_sheet("fLocksWithSheet"),
                    prints: with_sheet("fPrintsWithSheet"),
                    item: reader.item(item, 0),
                    anchor,
                    id,
                });
            }
        }
        out
    }

    /// Put an item somewhere else. Its anchor keeps its sort: one between two
    /// cells gets new ones, one of a fixed size a new size.
    pub fn place_drawing_item(&mut self, id: &str, to: &ItemPlace) -> Result<(), XlsxError> {
        let (part, index) = place_of(id)?;
        let bytes = self.part_bytes(part).ok_or_else(|| missing(id))?;
        let (anchors, _) = root_children(&bytes)?;
        let anchor = anchors.get(index).ok_or_else(|| missing(id))?;
        let (kids, _) = children_of(&bytes, anchor)?;
        let mut edits: Vec<(Span, String)> = Vec::new();
        for kid in kids {
            let text = match kid.local.as_str() {
                "from" => corner(&kid.qname, &to.from),
                "to" => corner(&kid.qname, &to.to),
                "pos" => with_attrs(&bytes, &kid, [("x", to.at.0), ("y", to.at.1)])?,
                "ext" => with_attrs(&bytes, &kid, [("cx", to.size.0), ("cy", to.size.1)])?,
                "sp" | "cxnSp" | "pic" | "grpSp" => {
                    edits.extend(frame_edits(&bytes, &kid, to)?);
                    continue;
                }
                _ => continue,
            };
            edits.push((kid, text));
        }
        let mut out = bytes;
        edits.sort_by_key(|(span, _)| std::cmp::Reverse(span.start));
        for (span, text) in edits {
            out = splice(&out, span.start, span.end, text.as_bytes());
        }
        self.set_part_bytes(part, out);
        Ok(())
    }

    /// Take an item off its sheet, with the parts nothing else in the
    /// workbook names; answers the charts that went with it. Each keeps its
    /// slot, as after [`Self::remove_chart_parts`].
    pub fn remove_drawing_item(&mut self, id: &str) -> Result<Vec<u32>, XlsxError> {
        let (part, index) = place_of(id)?;
        let bytes = self.part_bytes(part).ok_or_else(|| missing(id))?;
        let (anchors, _) = root_children(&bytes)?;
        let anchor = anchors.get(index).ok_or_else(|| missing(id))?;
        let gone = String::from_utf8_lossy(&bytes[anchor.start..anchor.end]).into_owned();
        let out = splice(&bytes, anchor.start, anchor.end, b"");
        let rest = String::from_utf8_lossy(&out).into_owned();
        let part = part.to_string();
        self.set_part_bytes(&part, out);
        let rels_part = rels_part_name(&part);
        let raw = self.part_bytes(&rels_part).unwrap_or_default();
        let rels = match raw.is_empty() {
            true => Vec::new(),
            false => parse_rels(&raw)?.items,
        };
        let mut charts = Vec::new();
        for rel in rels {
            let named = format!("\"{}\"", rel.id);
            if !gone.contains(&named) || rest.contains(&named) {
                continue;
            }
            self.remove_rel(&rels_part, &rel.id)?;
            let target = resolve_target(part_dir(&part), &rel.target);
            if rel.target_mode.as_deref() == Some("External") || self.part_is_targeted(&target)? {
                continue;
            }
            for gone in self.parts_only_reached_from(&target)? {
                self.container.parts.retain(|p| p.name() != gone);
                self.remove_override(&gone)?;
            }
            let chart = |c: &ParsedChart| c.part.as_deref() == Some(target.as_str());
            if let Some(i) = self.charts.iter().position(chart) {
                let c = &mut self.charts[i];
                (c.part, c.drawing, c.rel_id, c.dirty) = (None, None, None, false);
                charts.push(i as u32);
            }
        }
        Ok(charts)
    }

    /// Move an item among the ones of its drawing; answers its new id.
    pub fn order_drawing_item(&mut self, id: &str, to: Order) -> Result<String, XlsxError> {
        let (part, index) = place_of(id)?;
        let bytes = self.part_bytes(part).ok_or_else(|| missing(id))?;
        let (anchors, close) = root_children(&bytes)?;
        let anchor = anchors.get(index).ok_or_else(|| missing(id))?;
        let last = anchors.len() - 1;
        let target = match to {
            Order::Front => last,
            Order::Forward => (index + 1).min(last),
            Order::Backward => index.saturating_sub(1),
            Order::Back => 0,
        };
        if target != index {
            let moved = bytes[anchor.start..anchor.end].to_vec();
            // Before the anchor it takes the place of, counted without it.
            let before = match target > index {
                true => anchors.get(target + 1).map_or(close, |a| a.start),
                false => anchors[target].start,
            };
            let out = match before > anchor.start {
                true => {
                    let out = splice(&bytes, before, before, &moved);
                    splice(&out, anchor.start, anchor.end, b"")
                }
                false => {
                    let out = splice(&bytes, anchor.start, anchor.end, b"");
                    splice(&out, before, before, &moved)
                }
            };
            self.set_part_bytes(part, out);
        }
        Ok(format!("{part}#{target}"))
    }

    /// Lay a picture over the cells of a sheet; answers its id. Excel shows
    /// PNG, JPEG, GIF, BMP and TIFF pictures; any other is refused.
    pub fn add_drawing_picture(
        &mut self,
        sheet: SheetId,
        bytes: &[u8],
        name: &str,
        to: &ItemPlace,
    ) -> Result<String, XlsxError> {
        let format = paged_ooxml::media::sniff(bytes)
            .filter(|f| f.in_deck())
            .ok_or_else(|| {
                XlsxError::Structure(
                    "Excel does not show this kind of picture. Use a PNG or a JPEG.".into(),
                )
            })?;
        let media = self.media_part(bytes, format.extension(), format.mime())?;
        let drawing = self.drawing_of(sheet)?;
        let raw = self.part_bytes(&drawing).ok_or_else(|| missing(&drawing))?;
        let (anchors, close) = root_children(&raw)?;
        let target = crate::chart_write::relative(part_dir(&drawing), &media);
        let rid = self.add_rel(&rels_part_name(&drawing), RT_IMAGE, &target)?;
        let number = next_item_number(&raw);
        let name = match name.trim() {
            "" => format!("Picture {number}"),
            name => name.to_string(),
        };
        let name = paged_ooxml::xml::escape_attr(&name);
        let (from, far) = (corner("xdr:from", &to.from), corner("xdr:to", &to.to));
        let ((x, y), (cx, cy)) = (to.at, to.size);
        let anchor = format!(
            r#"<xdr:twoCellAnchor xmlns:xdr="{}" xmlns:a="{}" editAs="oneCell">{from}{far}<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="{number}" name="{name}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="{NS_R}" r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:twoCellAnchor>"#,
            crate::chart_write::NS_XDR,
            dml_chart::write::NS_A,
        );
        let out = splice(&raw, close, close, anchor.as_bytes());
        self.set_part_bytes(&drawing, out);
        Ok(format!("{drawing}#{}", anchors.len()))
    }

    /// The media part with these bytes, added when the package has none.
    fn media_part(&mut self, bytes: &[u8], ext: &str, mime: &str) -> Result<String, XlsxError> {
        let is_media = |p: &&PartEntry| p.name().starts_with("xl/media/");
        let mut media = self.container.parts.iter().filter(is_media);
        if let Some(same) = media.find(|p| p.bytes() == bytes) {
            return Ok(same.name().to_string());
        }
        let mut n = 1;
        let part = loop {
            let stem = format!("xl/media/image{n}.");
            if !self
                .container
                .parts
                .iter()
                .any(|p| p.name().starts_with(&stem))
            {
                break format!("{stem}{ext}");
            }
            n += 1;
        };
        self.container.parts.push(PartEntry::Opaque {
            name: part.clone(),
            bytes: bytes.to_vec(),
        });
        self.container.dirty = true;
        self.add_default_type(ext, mime)?;
        Ok(part)
    }
}

/// A number no item of the drawing has as its `id`.
pub(crate) fn next_item_number(drawing: &[u8]) -> u32 {
    let text = String::from_utf8_lossy(drawing);
    let ids = text.match_indices(" id=\"").filter_map(|(at, _)| {
        let rest = &text[at + 5..];
        rest[..rest.find('"')?].parse::<u32>().ok()
    });
    ids.max().unwrap_or(0).saturating_add(1)
}

/// A corner (`xdr:from`, `xdr:to`) in the prefix its element has.
pub(crate) fn corner(qname: &str, at: &CellOffset) -> String {
    let p = crate::splice::prefix_of(qname);
    let CellOffset {
        col,
        col_off,
        row,
        row_off,
    } = at;
    format!(
        "<{qname}><{p}col>{col}</{p}col><{p}colOff>{col_off}</{p}colOff><{p}row>{row}</{p}row><{p}rowOff>{row_off}</{p}rowOff></{qname}>"
    )
}

/// An empty element with some of its attributes set anew.
fn with_attrs(bytes: &[u8], span: &Span, set: [(&str, i64); 2]) -> Result<String, XlsxError> {
    let mut attrs = attrs_of(bytes, span)?;
    for (name, value) in set {
        set_attr(&mut attrs, name, Some(value.to_string()));
    }
    Ok(render_tag(&span.qname, &attrs, true))
}

/// Whether a turn (60 000ths of a degree) is nearer to lying on its side than
/// to standing.
fn quarter_turned(rot: i64) -> bool {
    let turn = rot.rem_euclid(180 * 60_000);
    (45 * 60_000..135 * 60_000).contains(&turn)
}

/// The place an item states of itself beside its anchor (`a:xfrm`).
fn frame_edits(
    bytes: &[u8],
    item: &Span,
    to: &ItemPlace,
) -> Result<Vec<(Span, String)>, XlsxError> {
    let child = |parent: &Span, name: &str| -> Result<Option<Span>, XlsxError> {
        let (kids, _) = children_of(bytes, parent)?;
        Ok(kids.into_iter().find(|k| k.local == name))
    };
    let props = match child(item, "spPr")? {
        Some(props) => Some(props),
        None => child(item, "grpSpPr")?,
    };
    let Some(props) = props else {
        return Ok(Vec::new());
    };
    let Some(frame) = child(&props, "xfrm")? else {
        return Ok(Vec::new());
    };
    let number = |span: &Span, name: &str| -> Result<Option<i64>, XlsxError> {
        let attrs = attrs_of(bytes, span)?;
        Ok(crate::splice::attr_local(&attrs, name).and_then(|v| v.parse().ok()))
    };
    // Excel's anchor holds an item as if it were not turned, or turned by a
    // quarter when that is nearer.
    let quarter = quarter_turned(number(&frame, "rot")?.unwrap_or(0));
    let size = match quarter {
        true => (to.size.1, to.size.0),
        false => to.size,
    };
    let at = (
        to.at.0 + (to.size.0 - size.0) / 2,
        to.at.1 + (to.size.1 - size.1) / 2,
    );
    let mut out = Vec::new();
    for (name, set) in [
        ("off", [("x", at.0), ("y", at.1)]),
        ("ext", [("cx", size.0), ("cy", size.1)]),
    ] {
        if let Some(span) = child(&frame, name)? {
            let text = with_attrs(bytes, &span, set)?;
            out.push((span, text));
        }
    }
    Ok(out)
}
