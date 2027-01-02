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

//! How a sheet is printed (sheet ADR 548), as its part says it: `pageSetup`,
//! `pageMargins`, `printOptions`, `headerFooter`, `rowBreaks`, `colBreaks`
//! and `sheetPr/pageSetUpPr` (ECMA-376 §18.3.1.63, .62, .70, .46, .74, .14,
//! .65). The elements stay the single store: [`PageSetup`] is read from them
//! and a change is written into them, with what this does not know kept.
//!
//! What a sheet prints, its print area and its titles, are defined names.

use crate::error::XlsxError;
use crate::xtree::XNode;
use crate::XlsxDocument;
use paged_fmt::units;
use sheet_core::SheetId;

/// Excel's largest and smallest print scale, in percent.
pub const SCALE: std::ops::RangeInclusive<u32> = 10..=400;

/// The last index of the other axis, which Excel writes in a break.
const LAST_COL: u32 = 16_383;
const LAST_ROW: u32 = 1_048_575;

/// The space around what is printed, in inches as the file has it. The
/// header starts `header` below the paper's edge and the footer ends
/// `footer` above it, both inside `top` and `bottom`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Margins {
    pub left: f64,
    pub right: f64,
    pub top: f64,
    pub bottom: f64,
    pub header: f64,
    pub footer: f64,
}

impl Default for Margins {
    fn default() -> Self {
        Margins {
            left: 0.7,
            right: 0.7,
            top: 0.75,
            bottom: 0.75,
            header: 0.3,
            footer: 0.3,
        }
    }
}

/// What a page shows for a cell whose value is an error.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ErrorsAs {
    #[default]
    Displayed,
    Blank,
    Dash,
    NotAvailable,
}

impl ErrorsAs {
    const NAMES: [(ErrorsAs, &'static str); 4] = [
        (ErrorsAs::Displayed, "displayed"),
        (ErrorsAs::Blank, "blank"),
        (ErrorsAs::Dash, "dash"),
        (ErrorsAs::NotAvailable, "NA"),
    ];

    pub fn name(self) -> &'static str {
        let own = Self::NAMES.iter().find(|(e, _)| *e == self);
        own.map_or("displayed", |(_, n)| n)
    }

    pub fn of(name: &str) -> Option<Self> {
        let own = Self::NAMES.iter().find(|(_, n)| *n == name);
        own.map(|(e, _)| *e)
    }
}

/// The header and the footer of a page, in Excel's codes (`&L`, `&P`, …).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct HeadFoot {
    pub header: String,
    pub footer: String,
}

/// How a sheet is printed.
#[derive(Clone, Debug, PartialEq)]
pub struct PageSetup {
    /// Excel's number of the paper (1 Letter, 9 A4); `None` when the file
    /// names none.
    pub paper: Option<u32>,
    /// The size of a paper of its own, in millimetres.
    pub paper_mm: Option<(f64, f64)>,
    pub landscape: bool,
    /// In percent; `fit` goes before it.
    pub scale: u32,
    /// The most pages it may be wide and tall; 0 is any number.
    pub fit: Option<(u32, u32)>,
    pub margins: Margins,
    /// In the middle between the margins, across and down.
    pub centered: (bool, bool),
    pub gridlines: bool,
    pub headings: bool,
    /// The pages to the right come before those below.
    pub over_then_down: bool,
    /// The number of the first page, when it is not the one that follows.
    pub first_page: Option<u32>,
    pub errors: ErrorsAs,
    /// On every page, or on the odd ones when `even` is there.
    pub all: HeadFoot,
    pub even: Option<HeadFoot>,
    /// On the first page instead.
    pub first: Option<HeadFoot>,
    /// The header and footer grow and shrink with the print scale.
    pub scale_with_sheet: bool,
    /// The header and footer begin and end at the left and right margins.
    pub align_with_margins: bool,
    /// The rows and columns that start a page, in order.
    pub row_breaks: Vec<u32>,
    pub col_breaks: Vec<u32>,
}

impl Default for PageSetup {
    fn default() -> Self {
        PageSetup {
            paper: None,
            paper_mm: None,
            landscape: false,
            scale: 100,
            fit: None,
            margins: Margins::default(),
            centered: (false, false),
            gridlines: false,
            headings: false,
            over_then_down: false,
            first_page: None,
            errors: ErrorsAs::Displayed,
            all: HeadFoot::default(),
            even: None,
            first: None,
            scale_with_sheet: true,
            align_with_margins: true,
            row_breaks: Vec::new(),
            col_breaks: Vec::new(),
        }
    }
}

fn number<T: std::str::FromStr>(node: Option<&XNode>, attr: &str) -> Option<T> {
    node?.attr(attr)?.trim().parse().ok()
}

fn flag(node: Option<&XNode>, attr: &str, default: bool) -> bool {
    node.map_or(default, |n| n.flag(attr, default))
}

/// A length with its unit (`210mm`), in millimetres.
fn millimetres(text: &str) -> Option<f64> {
    // `pi` is another name for the pica.
    const UNITS: [(&str, &str); 6] = [
        ("mm", "mm"),
        ("cm", "cm"),
        ("in", "in"),
        ("pt", "pt"),
        ("pc", "pc"),
        ("pi", "pc"),
    ];
    let text = text.trim();
    let (digits, unit) = UNITS
        .iter()
        .find_map(|(name, unit)| Some((text.strip_suffix(name)?, unit)))?;
    let v: f64 = digits.trim().parse().ok()?;
    let mm = v * units::points_per(unit)? / units::PT_PER_MM;
    (v.is_finite() && v > 0.0).then_some((mm * 1e6).round() / 1e6)
}

fn breaks(node: Option<&XNode>, last: u32) -> Vec<u32> {
    let brk = node.iter().flat_map(|n| n.children_named("brk"));
    let mut out: Vec<u32> = brk
        // The others are where the pages ended when the file was saved.
        .filter(|b| b.flag("man", false))
        .filter_map(|b| b.attr("id")?.trim().parse().ok())
        .filter(|id| (1..=last).contains(id))
        .collect();
    out.sort_unstable();
    out.dedup();
    out
}

/// The character `text` starts with as `_x000A_` (ECMA-376 §22.9.2.19).
fn escape(text: &str) -> Option<char> {
    let hex = text.strip_prefix("_x")?.get(..4)?;
    let end = text.as_bytes().get(6) == Some(&b'_');
    let hex = Some(hex).filter(|h| end && h.bytes().all(|b| b.is_ascii_hexdigit()))?;
    char::from_u32(u32::from_str_radix(hex, 16).ok()?)
}

/// A text of the file with its escaped characters as themselves.
fn unescaped(text: &str) -> String {
    let (mut out, mut rest) = (String::new(), text);
    while let Some(i) = rest.find("_x") {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let (c, len) = escape(rest).map_or(('_', 1), |c| (c, 7));
        out.push(c);
        rest = &rest[len..];
    }
    out + rest
}

/// `text` as the file has it: what looks like an escape is none.
fn escaped(text: &str) -> String {
    let (mut out, mut rest) = (String::new(), text);
    while let Some(i) = rest.find("_x") {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        out.push_str(if escape(rest).is_some() {
            "_x005F_"
        } else {
            "_"
        });
        rest = &rest[1..];
    }
    out + rest
}

impl PageSetup {
    /// Read from the sheet's elements; `of` answers the one of a name.
    fn read(of: impl Fn(&str) -> Option<XNode>) -> Self {
        let d = PageSetup::default();
        let (setup, margins, options) = (of("pageSetup"), of("pageMargins"), of("printOptions"));
        let (setup, options) = (setup.as_ref(), options.as_ref());
        let sheet = of("sheetPr");
        let fits = sheet.as_ref().and_then(|s| s.child("pageSetUpPr"));
        let text = of("headerFooter");
        let text = text.as_ref();
        let of_pages = |kind: &str| {
            let part = |name: String| {
                let node = text.and_then(|t| t.child(&name));
                node.and_then(|n| n.text.as_deref().map(unescaped))
                    .unwrap_or_default()
            };
            HeadFoot {
                header: part(format!("{kind}Header")),
                footer: part(format!("{kind}Footer")),
            }
        };
        let margin = |name: &str, d: f64| {
            number(margins.as_ref(), name)
                .filter(|v: &f64| v.is_finite() && *v >= 0.0)
                .unwrap_or(d)
        };
        let size = |name: &str| millimetres(&setup?.attr(name)?);
        let pages = |name: &str| number(setup, name).unwrap_or(1);
        let own = |on: &str, kind: &str| flag(text, on, false).then(|| of_pages(kind));
        PageSetup {
            paper: number(setup, "paperSize"),
            paper_mm: size("paperWidth").zip(size("paperHeight")),
            landscape: setup.and_then(|s| s.attr("orientation")).as_deref() == Some("landscape"),
            scale: number(setup, "scale")
                .filter(|s| SCALE.contains(s))
                .unwrap_or(d.scale),
            fit: flag(fits, "fitToPage", false)
                .then(|| (pages("fitToWidth"), pages("fitToHeight"))),
            margins: Margins {
                left: margin("left", d.margins.left),
                right: margin("right", d.margins.right),
                top: margin("top", d.margins.top),
                bottom: margin("bottom", d.margins.bottom),
                header: margin("header", d.margins.header),
                footer: margin("footer", d.margins.footer),
            },
            centered: (
                flag(options, "horizontalCentered", false),
                flag(options, "verticalCentered", false),
            ),
            gridlines: flag(options, "gridLines", false) && flag(options, "gridLinesSet", true),
            headings: flag(options, "headings", false),
            over_then_down: setup.and_then(|s| s.attr("pageOrder")).as_deref()
                == Some("overThenDown"),
            first_page: number(setup, "firstPageNumber")
                .filter(|_| flag(setup, "useFirstPageNumber", false)),
            errors: setup
                .and_then(|s| ErrorsAs::of(&s.attr("errors")?))
                .unwrap_or_default(),
            all: of_pages("odd"),
            even: own("differentOddEven", "even"),
            first: own("differentFirst", "first"),
            scale_with_sheet: flag(text, "scaleWithDoc", true),
            align_with_margins: flag(text, "alignWithMargins", true),
            row_breaks: breaks(of("rowBreaks").as_ref(), LAST_ROW),
            col_breaks: breaks(of("colBreaks").as_ref(), LAST_COL),
        }
    }
}

/// An attribute that is only there when it says something.
fn said(value: impl ToString, unless: bool) -> Option<String> {
    (!unless).then(|| value.to_string())
}

fn on(flag: bool) -> Option<String> {
    flag.then(|| "1".to_string())
}

/// `node` with the breaks `at`: the ones it has keep what they say.
fn write_breaks(node: &mut XNode, at: &[u32], other: u32) {
    let old = std::mem::take(&mut node.children);
    let brk = format!("{}brk", node.prefix());
    for id in at {
        let same = |b: &&XNode| b.flag("man", false) && b.attr("id") == Some(id.to_string());
        let kept = old.iter().find(same).cloned();
        node.children.push(kept.unwrap_or_else(|| {
            XNode::new(brk.clone())
                .with_attr("id", id.to_string())
                .with_attr("max", other.to_string())
                .with_attr("man", "1")
        }));
    }
    let count = said(at.len(), at.is_empty());
    node.set("count", count.clone());
    node.set("manualBreakCount", count);
}

/// The texts of `<headerFooter>` in the order the schema has them.
fn write_texts(node: &mut XNode, was: &PageSetup, setup: &PageSetup) {
    let kinds = [
        ("odd", Some(&setup.all), true),
        ("even", setup.even.as_ref(), was.even.is_some()),
        ("first", setup.first.as_ref(), was.first.is_some()),
    ];
    let mut old = std::mem::take(&mut node.children);
    let prefix = node.prefix().to_string();
    for (kind, text, shown) in kinds {
        for part in ["Header", "Footer"] {
            let name = format!("{kind}{part}");
            let before = old.iter().position(|c| c.local() == name);
            let before = before.map(|i| old.remove(i));
            let Some(text) = text else {
                // One that was not shown stays as the file has it.
                node.children.extend(before.filter(|_| !shown));
                continue;
            };
            let text = match part {
                "Header" => &text.header,
                _ => &text.footer,
            };
            if !text.is_empty() {
                let mut own = before.unwrap_or_else(|| XNode::new(format!("{prefix}{name}")));
                own.text = Some(escaped(text));
                node.children.push(own);
            }
        }
    }
    node.children.extend(old);
}

impl XlsxDocument {
    fn ws_node(&self, sheet: SheetId, local: &str) -> Option<XNode> {
        XNode::parse(self.ws_child(sheet, local)?).ok()
    }

    /// How a sheet is printed, with Excel's defaults for what its part does
    /// not say.
    pub fn page_setup(&self, sheet: SheetId) -> PageSetup {
        let mut setup = PageSetup::read(|local| self.ws_node(sheet, local));
        setup.landscape |= self.lies_by_itself(sheet);
        setup
    }

    /// Whether a sheet is on a landscape page because nothing is said: a
    /// chartsheet without a `<pageSetup>`.
    fn lies_by_itself(&self, sheet: SheetId) -> bool {
        self.chartsheets.contains(&sheet) && self.ws_child(sheet, "pageSetup").is_none()
    }

    /// Print a sheet as `setup` says. Only what differs from what its part
    /// says now is written.
    pub fn set_page_setup(&mut self, sheet: SheetId, setup: &PageSetup) -> Result<(), XlsxError> {
        let was = self.page_setup(sheet);
        let prefix = self.ws_prefix(sheet);
        let by_itself = self.lies_by_itself(sheet);
        let mut change = |local: &str, edit: &dyn Fn(&mut XNode)| -> Result<(), XlsxError> {
            let before = match self.ws_child(sheet, local) {
                Some(bytes) => Some(XNode::parse(bytes)?),
                None => None,
            };
            let mut node = before
                .clone()
                .unwrap_or_else(|| XNode::new(format!("{prefix}{local}")));
            edit(&mut node);
            if before.as_ref() == Some(&node) {
                return Ok(());
            }
            let says = !(node.attrs.is_empty() && node.children.is_empty());
            let bytes = says.then(|| node.to_xml().into_bytes());
            self.set_ws_child(sheet, local, bytes)
        };

        if was.fit.is_some() != setup.fit.is_some() {
            change("sheetPr", &|node| {
                let name = format!("{}pageSetUpPr", node.prefix());
                if node.child("pageSetUpPr").is_none() {
                    // The last of its children.
                    node.children.push(XNode::new(name));
                }
                if let Some(pr) = node.child_mut("pageSetUpPr") {
                    pr.set("fitToPage", on(setup.fit.is_some()));
                }
                let said = |c: &XNode| c.local() != "pageSetUpPr" || !c.attrs.is_empty();
                node.children.retain(said);
            })?;
        }
        if was.margins != setup.margins {
            change("pageMargins", &|node| {
                let m = &setup.margins;
                for (name, v) in [
                    ("left", m.left),
                    ("right", m.right),
                    ("top", m.top),
                    ("bottom", m.bottom),
                    ("header", m.header),
                    ("footer", m.footer),
                ] {
                    // Two ways to say one length differ by rounding.
                    let v = (v * 1e6).round() / 1e6;
                    node.set(name, Some(v.to_string()));
                }
            })?;
        }
        change("printOptions", &|node| {
            if was.centered != setup.centered {
                node.set("horizontalCentered", on(setup.centered.0));
                node.set("verticalCentered", on(setup.centered.1));
            }
            if was.headings != setup.headings {
                node.set("headings", on(setup.headings));
            }
            if was.gridlines != setup.gridlines {
                node.set("gridLines", on(setup.gridlines));
                node.set("gridLinesSet", None);
            }
        })?;
        change("pageSetup", &|node| {
            if (was.paper, was.paper_mm) != (setup.paper, setup.paper_mm) {
                let mm = |v: f64| format!("{}mm", (v * 1000.0).round() / 1000.0);
                let custom = setup.paper_mm.filter(|_| setup.paper.is_none());
                node.set("paperSize", setup.paper.map(|p| p.to_string()));
                node.set("paperWidth", custom.map(|p| mm(p.0)));
                node.set("paperHeight", custom.map(|p| mm(p.1)));
            }
            if was.landscape != setup.landscape {
                let way = ["portrait", "landscape"][usize::from(setup.landscape)];
                node.set("orientation", Some(way.to_string()));
            }
            if was.scale != setup.scale {
                node.set("scale", said(setup.scale, setup.scale == 100));
            }
            if let (Some((wide, tall)), true) = (setup.fit, was.fit != setup.fit) {
                node.set("fitToWidth", said(wide, wide == 1));
                node.set("fitToHeight", said(tall, tall == 1));
            }
            if was.over_then_down != setup.over_then_down {
                let order = setup.over_then_down.then(|| "overThenDown".to_string());
                node.set("pageOrder", order);
            }
            if was.first_page != setup.first_page {
                node.set("firstPageNumber", setup.first_page.map(|n| n.to_string()));
                node.set("useFirstPageNumber", on(setup.first_page.is_some()));
            }
            if was.errors != setup.errors {
                let as_is = setup.errors == ErrorsAs::Displayed;
                node.set("errors", said(setup.errors.name(), as_is));
            }
            if by_itself && setup.landscape && !node.attrs.is_empty() {
                node.set("orientation", Some("landscape".to_string()));
            }
        })?;
        change("headerFooter", &|node| {
            if (&was.all, &was.even, &was.first) != (&setup.all, &setup.even, &setup.first) {
                node.set("differentOddEven", on(setup.even.is_some()));
                node.set("differentFirst", on(setup.first.is_some()));
                write_texts(node, &was, setup);
            }
            let off = |flag: bool| said(0, flag);
            if was.scale_with_sheet != setup.scale_with_sheet {
                node.set("scaleWithDoc", off(setup.scale_with_sheet));
            }
            if was.align_with_margins != setup.align_with_margins {
                node.set("alignWithMargins", off(setup.align_with_margins));
            }
        })?;
        if was.row_breaks != setup.row_breaks {
            let at = &setup.row_breaks;
            change("rowBreaks", &|node| write_breaks(node, at, LAST_COL))?;
        }
        if was.col_breaks != setup.col_breaks {
            let at = &setup.col_breaks;
            change("colBreaks", &|node| write_breaks(node, at, LAST_ROW))?;
        }
        Ok(())
    }
}

#[cfg(test)]
#[allow(non_snake_case)] // `__feat__<id>` test-name links (cockpit rule)
mod tests {
    use super::*;

    #[test]
    fn a_text_says_its_escaped_characters__feat__sheet_print_setup() {
        for (file, text) in [
            ("a_x000a_b", "a\nb"),
            ("_x005F_x000A_", "_x000A_"),
            ("_x_x12_xé000_", "_x_x12_xé000_"),
        ] {
            assert_eq!(unescaped(file), text);
            assert_eq!(unescaped(&escaped(text)), text);
        }
        assert_eq!(escaped("a_x000A_b_x"), "a_x005F_x000A_b_x");
    }

    fn read(elements: &[&str]) -> PageSetup {
        PageSetup::read(|local| {
            let own = elements.iter().map(|e| XNode::parse(e.as_bytes()).unwrap());
            own.into_iter().find(|n| n.local() == local)
        })
    }

    #[test]
    fn a_sheets_elements_say_how_it_is_printed__feat__sheet_print_setup() {
        let setup = read(&[
            r#"<x:sheetPr><x:pageSetUpPr fitToPage="1"/></x:sheetPr>"#,
            r#"<x:pageMargins left="1" right="0.5" top="0.25" bottom="2" header="0.1" footer="0.2"/>"#,
            r#"<x:printOptions headings="1" gridLines="1" verticalCentered="1"/>"#,
            r#"<x:pageSetup paperSize="9" orientation="landscape" scale="60" fitToHeight="0" pageOrder="overThenDown" firstPageNumber="7" useFirstPageNumber="1" errors="dash"/>"#,
            r#"<x:headerFooter differentFirst="1" scaleWithDoc="0"><x:oddHeader>&amp;CA &amp;&amp; B</x:oddHeader><x:evenHeader>no</x:evenHeader><x:firstFooter>1</x:firstFooter></x:headerFooter>"#,
            r#"<x:rowBreaks><x:brk id="9" max="16383" man="1"/><x:brk id="4" max="16383" man="1"/><x:brk id="6" max="16383"/></x:rowBreaks>"#,
        ]);
        let text = |header: &str, footer: &str| HeadFoot {
            header: header.into(),
            footer: footer.into(),
        };
        let want = PageSetup {
            paper: Some(9),
            landscape: true,
            scale: 60,
            fit: Some((1, 0)),
            margins: Margins {
                left: 1.0,
                right: 0.5,
                top: 0.25,
                bottom: 2.0,
                header: 0.1,
                footer: 0.2,
            },
            centered: (false, true),
            gridlines: true,
            headings: true,
            over_then_down: true,
            first_page: Some(7),
            errors: ErrorsAs::Dash,
            all: text("&CA && B", ""),
            first: Some(text("", "1")),
            scale_with_sheet: false,
            row_breaks: vec![4, 9],
            ..PageSetup::default()
        };
        assert_eq!(setup, want);
        assert_eq!(read(&[]), PageSetup::default());
    }

    #[test]
    fn a_paper_may_have_a_size_of_its_own__feat__sheet_print_setup() {
        let of = |w, h| {
            let e = format!(r#"<pageSetup paperWidth="{w}" paperHeight="{h}"/>"#);
            read(&[&e]).paper_mm
        };
        assert_eq!(of("100mm", "5in"), Some((100.0, 127.0)));
        assert_eq!(of("72pt", "1cm"), Some((25.4, 10.0)));
        for (w, h) in [("100", "5in"), ("-1mm", "5in"), ("NaNmm", "5in"), ("", "")] {
            assert_eq!(of(w, h), None, "{w} {h}");
        }
    }
}
