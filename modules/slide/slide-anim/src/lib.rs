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

//! # slide-anim — a slide's animations played, listed and edited
//! (slide ADR 714)
//!
//! The timing tree (`pptx_core::anim`) is
//! - **played** ([`player::Player`]): compiled once ([`schedule`]) and
//!   evaluated per frame ([`eval`]) from the show's clicks into one state
//!   per layer (visibility, opacity, placement, a wipe or fade mask, colour
//!   overrides), deterministic and pure;
//! - **listed** ([`flat`]): the effects as PowerPoint's Animation Pane shows
//!   them (start, delay, duration, repeat, trigger, click);
//! - **edited** ([`author`]): add, remove, reorder, retime, change the
//!   effect or its direction, copy a shape's effects to another (Animation
//!   Painter), rebuilt in PowerPoint's own structure from the preset table
//!   ([`presets`], recorded from PowerPoint).

pub mod author;
pub mod eval;
pub mod flat;
pub mod fmla;
pub mod path;
pub mod player;
pub mod presets;
pub mod schedule;

use std::collections::BTreeMap;

use pptx_core::anim::{AnimColor, AnimValue, ColorBy, SpSub, SpTarget, TargetEl, TimeNode};

use crate::fmla::Expr;
use crate::path::MotionPath;

/// The id the player and the bundle know a shape target by: its page item,
/// else its shape key, else the deck's `spid`.
pub fn target_id(sp: &SpTarget) -> String {
    if let Some(i) = &sp.item {
        return i.clone();
    }
    if let Some(k) = &sp.key {
        return format!("key:{k}");
    }
    format!("spid:{}", sp.spid)
}

/// The layer keys a target animates: the shape (`id`), its background
/// (`id#bg`), each paragraph of a range (`id#p<i>`), a character range
/// (`id#c<st>-<end>`).
pub fn layer_keys(sp: &SpTarget) -> Vec<String> {
    let id = target_id(sp);
    match &sp.sub {
        None
        | Some(SpSub::SubSp { .. })
        | Some(SpSub::OleChartEl { .. })
        | Some(SpSub::Raw { .. }) => vec![id],
        Some(SpSub::Bg) => vec![format!("{id}#bg")],
        Some(SpSub::Paragraphs { st, end }) => (*st..=(*end).max(*st))
            .map(|i| format!("{id}#p{i}"))
            .collect(),
        Some(SpSub::Chars { st, end }) => vec![format!("{id}#c{st}-{end}")],
    }
}

/// What compiling a slide's timing needs: the slide's size (motion paths
/// are measured in points) and the theme's colours (`schemeClr`).
#[derive(Debug, Clone, Default)]
pub struct Ctx {
    pub w: f64,
    pub h: f64,
    pub theme: BTreeMap<String, String>,
}

/// An animated attribute (`p:attrName`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Attr {
    Visibility,
    Opacity,
    X,
    Y,
    W,
    H,
    Rot,
    SkewX,
    SkewY,
    Fill,
    Line,
    Text,
    Bold,
    Italic,
    Underline,
    FontSize,
    /// One the player does not show (`fill.type`, `fill.on`,
    /// `style.fontFamily`, …).
    Other,
}

impl Attr {
    pub fn of(name: &str) -> Attr {
        match name.trim() {
            "style.visibility" => Attr::Visibility,
            "style.opacity" => Attr::Opacity,
            "ppt_x" => Attr::X,
            "ppt_y" => Attr::Y,
            "ppt_w" => Attr::W,
            "ppt_h" => Attr::H,
            "r" | "ppt_r" | "style.rotation" => Attr::Rot,
            "xshear" => Attr::SkewX,
            "yshear" => Attr::SkewY,
            "fillcolor" | "fillColor" | "fill.color" => Attr::Fill,
            "stroke.color" | "strokecolor" => Attr::Line,
            "style.color" => Attr::Text,
            "style.fontWeight" => Attr::Bold,
            "style.fontStyle" => Attr::Italic,
            "style.textDecorationUnderline" => Attr::Underline,
            "style.fontSize" => Attr::FontSize,
            _ => Attr::Other,
        }
    }
}

/// A value an animation takes.
#[derive(Debug, Clone, PartialEq)]
pub enum Val {
    Num(Expr),
    Str(String),
    Clr([u8; 3]),
}

impl Val {
    fn of(v: &AnimValue, ctx: &Ctx) -> Option<Val> {
        Some(match v {
            AnimValue::Bool(b) => Val::Num(Expr::Num(if *b { 1.0 } else { 0.0 })),
            AnimValue::Int(i) => Val::Num(Expr::Num(*i as f64)),
            AnimValue::Flt(f) => Val::Num(Expr::Num(f.trim().parse().ok()?)),
            AnimValue::Str(s) => match Expr::parse(s) {
                Some(e) => Val::Num(e),
                None => Val::Str(s.clone()),
            },
            AnimValue::Clr(c) => Val::Clr(color(c, ctx)?),
        })
    }

    /// A value written as an attribute (`from`, `to`, `by` of `p:anim`).
    fn of_attr(s: &str) -> Val {
        match Expr::parse(s) {
            Some(e) => Val::Num(e),
            None => Val::Str(s.to_string()),
        }
    }
}

/// One `p:tav`.
#[derive(Debug, Clone, PartialEq)]
pub struct Point {
    /// 0..1 of the duration.
    pub tm: f64,
    pub fmla: Option<Expr>,
    pub val: Option<Val>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Op {
    Set {
        attr: Attr,
        to: Option<Val>,
    },
    Anim {
        attr: Attr,
        sum: bool,
        discrete: bool,
        points: Vec<Point>,
        from: Option<Val>,
        to: Option<Val>,
        by: Option<Val>,
    },
    Effect {
        filter: String,
        sub: Option<String>,
        /// `in` / `out` / `none`.
        transition: String,
        /// `prLst="opacity: 0.5"` of an `image` filter.
        opacity: Option<f64>,
    },
    Motion {
        path: Option<MotionPath>,
        from: Option<(f64, f64)>,
        to: Option<(f64, f64)>,
        by: Option<(f64, f64)>,
    },
    Scale {
        from: Option<(f64, f64)>,
        to: Option<(f64, f64)>,
        by: Option<(f64, f64)>,
    },
    Rot {
        from: Option<f64>,
        to: Option<f64>,
        by: Option<f64>,
    },
    Clr {
        attr: Attr,
        hsl: bool,
        ccw: bool,
        from: Option<[u8; 3]>,
        to: Option<[u8; 3]>,
        by: Option<ColorBy>,
    },
    Cmd {
        cmd: String,
    },
}

/// A behaviour as the player runs it.
#[derive(Debug, Clone, PartialEq)]
pub struct Behaviour {
    /// The shape's target id (`target_id`).
    pub target: String,
    /// The layers it acts on.
    pub keys: Vec<String>,
    pub op: Op,
    /// Formula `rand()` seed: the behaviour's node id.
    pub seed: u64,
}

/// Compile a behaviour node; `None` for one that does not name a shape.
pub fn behaviour(n: &TimeNode, ctx: &Ctx) -> Option<Behaviour> {
    let b = n.bhvr()?;
    let TargetEl::Sp(sp) = &b.target else {
        return None;
    };
    let attr = b
        .attr_names
        .as_ref()
        .and_then(|a| a.first())
        .map(|a| Attr::of(a))
        .unwrap_or(Attr::Other);
    let op = match n {
        TimeNode::Set { to, .. } => Op::Set {
            attr,
            to: to.as_ref().and_then(|v| Val::of(v, ctx)),
        },
        TimeNode::Anim {
            by,
            from,
            to,
            calcmode,
            points,
            ..
        } => Op::Anim {
            attr,
            sum: b.additive.as_deref() == Some("sum"),
            discrete: calcmode.as_deref() == Some("discrete"),
            points: points
                .iter()
                .flatten()
                .filter_map(|p| {
                    let tm = match p.tm.as_deref().map(str::trim) {
                        Some("indefinite") => return None,
                        Some(t) => t.parse::<f64>().ok()? / 100_000.0,
                        None => 0.0,
                    };
                    Some(Point {
                        tm,
                        fmla: p.fmla.as_deref().and_then(Expr::parse),
                        val: p.val.as_ref().and_then(|v| Val::of(v, ctx)),
                    })
                })
                .collect(),
            from: from.as_deref().map(Val::of_attr),
            to: to.as_deref().map(Val::of_attr),
            by: by.as_deref().map(Val::of_attr),
        },
        TimeNode::AnimEffect {
            transition,
            filter,
            pr_lst,
            ..
        } => {
            let f = filter.clone().unwrap_or_else(|| "fade".into());
            let (name, sub) = match f.find('(') {
                Some(i) => (
                    f[..i].trim().to_string(),
                    Some(f[i + 1..].trim_end_matches(')').trim().to_string()),
                ),
                None => (f.trim().to_string(), None),
            };
            let opacity = pr_lst.as_deref().and_then(|p| {
                p.split(';').find_map(|kv| {
                    let (k, v) = kv.split_once(':')?;
                    (k.trim() == "opacity").then(|| v.trim().parse().ok())?
                })
            });
            Op::Effect {
                filter: name,
                sub,
                transition: transition.clone().unwrap_or_else(|| "in".into()),
                opacity,
            }
        }
        TimeNode::AnimMotion {
            path, by, from, to, ..
        } => {
            let f = |p: &Option<(i64, i64)>| {
                p.map(|(x, y)| (x as f64 / 100_000.0, y as f64 / 100_000.0))
            };
            Op::Motion {
                path: path
                    .as_deref()
                    .map(|p| MotionPath::parse(p, ctx.w.max(1.0), ctx.h.max(1.0))),
                from: f(from),
                to: f(to),
                by: f(by),
            }
        }
        TimeNode::AnimScale { by, from, to, .. } => {
            let f = |p: &Option<(i64, i64)>| {
                p.map(|(x, y)| (x as f64 / 100_000.0, y as f64 / 100_000.0))
            };
            Op::Scale {
                from: f(from),
                to: f(to),
                by: f(by),
            }
        }
        TimeNode::AnimRot { by, from, to, .. } => {
            let f = |v: &Option<i64>| v.map(|v| v as f64 / 60_000.0);
            Op::Rot {
                from: f(from),
                to: f(to),
                by: f(by),
            }
        }
        TimeNode::AnimClr {
            clr_spc,
            dir,
            by,
            from,
            to,
            ..
        } => Op::Clr {
            attr,
            hsl: clr_spc.as_deref() == Some("hsl"),
            ccw: dir.as_deref() == Some("ccw"),
            from: from.as_ref().and_then(|c| color(c, ctx)),
            to: to.as_ref().and_then(|c| color(c, ctx)),
            by: by.clone(),
        },
        TimeNode::Cmd { cmd, .. } => Op::Cmd {
            cmd: cmd.clone().unwrap_or_default(),
        },
        _ => return None,
    };
    Some(Behaviour {
        target: target_id(sp),
        keys: layer_keys(sp),
        op,
        seed: b.ctn.id.unwrap_or(0) as u64,
    })
}

/// A DrawingML colour element as RGB, read and resolved by the DrawingML
/// colour owner (`paged_ooxml::drawingml::color`, slide ADR 722): every base
/// (`srgbClr`, `schemeClr` through the theme, `prstClr`, `sysClr`, `hslClr`,
/// `scrgbClr`) and the transform chain in document order. The alpha is not
/// part of an animated colour.
pub fn color(c: &AnimColor, ctx: &Ctx) -> Option<[u8; 3]> {
    use paged_ooxml::drawingml::color as dml;
    let x = c.xml.trim();
    // The fragment is the colour element as the file wrote it, under
    // whatever prefix the file bound to DrawingML: bind that prefix again.
    let tag_end = x.find([' ', '/', '>', '\t', '\n', '\r'])?;
    let tag = x.get(1..tag_end)?;
    let bind = match tag.split_once(':') {
        Some((prefix, _)) => format!("xmlns:{prefix}"),
        None => "xmlns".to_string(),
    };
    let wrapped =
        format!(r#"<c {bind}="http://schemas.openxmlformats.org/drawingml/2006/main">{x}</c>"#);
    let root = paged_ooxml::tree::parse(wrapped.as_bytes()).ok()?;
    let el = root
        .children
        .iter()
        .find(|e| dml::COLOR_TAGS.contains(&e.local.as_str()))?;
    let colour = dml::color(el)?;
    Some(dml::resolve(&colour, &ThemeSlots(&ctx.theme)).bytes())
}

/// The slide's theme colours as the resolver's scheme: a slot by its own
/// name or by the name its `tx` / `bg` alias maps to, else Office's default.
struct ThemeSlots<'a>(&'a BTreeMap<String, String>);

impl paged_ooxml::drawingml::color::SchemeColors for ThemeSlots<'_> {
    fn scheme(&self, name: &str) -> Option<paged_ooxml::drawingml::color::Rgba> {
        let alias = match name {
            "tx1" => "dk1",
            "bg1" => "lt1",
            "tx2" => "dk2",
            "bg2" => "lt2",
            o => o,
        };
        let hex = self
            .0
            .get(name)
            .or_else(|| self.0.get(alias))
            .map(String::as_str)
            .unwrap_or_else(|| default_theme(alias));
        hex_rgb(hex).map(paged_ooxml::drawingml::color::Rgba::from_bytes)
    }
}

/// Office's default theme (when the slide's is not given).
fn default_theme(slot: &str) -> &'static str {
    match slot {
        "dk1" => "000000",
        "lt1" => "FFFFFF",
        "dk2" => "0E2841",
        "lt2" => "E8E8E8",
        "accent1" => "156082",
        "accent2" => "E97132",
        "accent3" => "196B24",
        "accent4" => "0F9ED5",
        "accent5" => "A02B93",
        "accent6" => "4EA72E",
        "hlink" => "467886",
        "folHlink" => "96607D",
        _ => "000000",
    }
}

pub fn hex_rgb(h: &str) -> Option<[u8; 3]> {
    let h = h.trim().trim_start_matches('#');
    if h.len() != 6 {
        return None;
    }
    let p = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).ok();
    Some([p(0)?, p(2)?, p(4)?])
}

pub fn rgb_hex(c: [u8; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2])
}

/// RGB to hue (degrees), saturation, lightness (0..1).
pub fn rgb_hsl(c: [u8; 3]) -> (f64, f64, f64) {
    let [r, g, b] = c.map(|v| v as f64 / 255.0);
    let (h, s, l) = paged_ooxml::colour::rgb_to_hsl(r, g, b);
    (h * 360.0, s, l)
}

/// Hue (degrees), saturation and lightness (0..1) to RGB.
pub fn hsl_rgb(h: f64, s: f64, l: f64) -> [u8; 3] {
    let (r, g, b) = paged_ooxml::colour::hsl_to_rgb(h.rem_euclid(360.0) / 360.0, s, l);
    let q = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
    [q(r), q(g), q(b)]
}

#[cfg(test)]
mod tests {
    use super::*;

    /// RGB to hue (degrees), saturation, lightness (0..1).
    fn reference_rgb_hsl(c: [u8; 3]) -> (f64, f64, f64) {
        let [r, g, b] = c.map(|v| v as f64 / 255.0);
        let max = r.max(g).max(b);
        let min = r.min(g).min(b);
        let l = (max + min) / 2.0;
        if (max - min).abs() < 1e-12 {
            return (0.0, 0.0, l);
        }
        let d = max - min;
        let s = if l > 0.5 {
            d / (2.0 - max - min)
        } else {
            d / (max + min)
        };
        let h = if max == r {
            (g - b) / d + if g < b { 6.0 } else { 0.0 }
        } else if max == g {
            (b - r) / d + 2.0
        } else {
            (r - g) / d + 4.0
        };
        (h * 60.0, s, l)
    }

    fn reference_hsl_rgb(h: f64, s: f64, l: f64) -> [u8; 3] {
        let h = h.rem_euclid(360.0) / 360.0;
        if s <= 0.0 {
            let v = (l * 255.0).round() as u8;
            return [v, v, v];
        }
        let q = if l < 0.5 {
            l * (1.0 + s)
        } else {
            l + s - l * s
        };
        let p = 2.0 * l - q;
        let f = |mut t: f64| {
            if t < 0.0 {
                t += 1.0;
            }
            if t > 1.0 {
                t -= 1.0;
            }
            let v = if t < 1.0 / 6.0 {
                p + (q - p) * 6.0 * t
            } else if t < 0.5 {
                q
            } else if t < 2.0 / 3.0 {
                p + (q - p) * (2.0 / 3.0 - t) * 6.0
            } else {
                p
            };
            (v.clamp(0.0, 1.0) * 255.0).round() as u8
        };
        [f(h + 1.0 / 3.0), f(h), f(h - 1.0 / 3.0)]
    }

    /// The shared HSL arithmetic gives the colours the slide's own copy did.
    #[test]
    fn hsl_through_the_shared_arithmetic_matches_the_old_copy() {
        for r in (0..=255u16).step_by(15) {
            for g in (0..=255u16).step_by(15) {
                for b in (0..=255u16).step_by(15) {
                    let c = [r as u8, g as u8, b as u8];
                    let (h, s, l) = rgb_hsl(c);
                    let (h0, s0, l0) = reference_rgb_hsl(c);
                    assert!(
                        (h - h0).abs() < 1e-9 && (s - s0).abs() < 1e-12 && (l - l0).abs() < 1e-12
                    );
                    assert_eq!(hsl_rgb(h0, s0, l0), reference_hsl_rgb(h0, s0, l0), "{c:?}");
                    for dl in [-0.3, 0.2] {
                        let l2 = (l + dl).clamp(0.0, 1.0);
                        assert_eq!(hsl_rgb(h0, s0, l2), reference_hsl_rgb(h0, s0, l2));
                    }
                }
            }
        }
        assert_eq!(hsl_rgb(-60.0, 1.0, 0.5), reference_hsl_rgb(-60.0, 1.0, 0.5));
    }

    /// The transforms an animated colour takes since it is read by the
    /// shared colour reader, against PowerPoint. An animation's own frames
    /// cannot be recorded from PowerPoint; these are the same colour
    /// elements as solid fills of six rectangles, exported by PowerPoint
    /// 16.115 as PDF and read at 96 dpi (2026-11-28,
    /// `tooling/oracle/office/powerpoint/ppt-export-probe.sh`).
    #[test]
    fn tint_shade_and_scrgb_are_what_powerpoint_fills_with() {
        let ctx = Ctx {
            w: 960.0,
            h: 540.0,
            theme: Default::default(),
        };
        let c = |x: &str| color(&AnimColor { xml: x.into() }, &ctx);
        for (xml, powerpoint) in [
            (r#"<a:srgbClr val="808080"/>"#, [128, 128, 128]),
            (
                r#"<a:srgbClr val="808080"><a:shade val="50000"/></a:srgbClr>"#,
                [92, 92, 92],
            ),
            (
                r#"<a:srgbClr val="808080"><a:tint val="50000"/></a:srgbClr>"#,
                [205, 205, 205],
            ),
            (
                r#"<a:scrgbClr r="50000" g="50000" b="50000"/>"#,
                [188, 188, 188],
            ),
            (
                r#"<a:srgbClr val="FF0000"><a:shade val="50000"/></a:srgbClr>"#,
                [188, 0, 0],
            ),
            (
                r#"<a:srgbClr val="0000FF"><a:tint val="50000"/></a:srgbClr>"#,
                [188, 188, 255],
            ),
        ] {
            assert_eq!(c(xml), Some(powerpoint), "{xml}");
        }
    }

    #[test]
    fn reads_colours() {
        let ctx = Ctx {
            w: 960.0,
            h: 540.0,
            theme: [("accent2".to_string(), "ED7D31".to_string())].into(),
        };
        let c = |x: &str| color(&AnimColor { xml: x.into() }, &ctx);
        assert_eq!(c(r#"<a:srgbClr val="FF0000"/>"#), Some([255, 0, 0]));
        assert_eq!(
            c(r#"<a:schemeClr val="accent2"/>"#),
            Some([0xED, 0x7D, 0x31])
        );
        assert_eq!(c(r#"<a:schemeClr val="bg1"/>"#), Some([255, 255, 255]));
        assert_eq!(c(r#"<a:prstClr val="black"/>"#), Some([0, 0, 0]));
        assert_eq!(
            c(r#"<a:srgbClr val="808080"><a:lumMod val="50000"/></a:srgbClr>"#),
            Some([64, 64, 64])
        );
        // What the hand-written reader did not know: the full preset
        // table, a system colour's own default, `hslClr`, and another
        // prefix for the DrawingML namespace.
        assert_eq!(
            c(r#"<a:prstClr val="dkGoldenrod"/>"#),
            Some([0xB8, 0x86, 0x0B])
        );
        assert_eq!(c(r#"<a:sysClr val="window"/>"#), Some([255, 255, 255]));
        assert_eq!(
            c(r#"<a:sysClr val="windowText" lastClr="112233"/>"#),
            Some([0x11, 0x22, 0x33])
        );
        assert_eq!(
            c(r#"<a:hslClr hue="0" sat="100000" lum="50000"/>"#),
            Some([255, 0, 0])
        );
        assert_eq!(c(r#"<d:srgbClr val="00FF00"/>"#), Some([0, 255, 0]));
        assert_eq!(c(r#"<a:notAColour val="00FF00"/>"#), None);
        // The transforms are the owner's: a DrawingML shade works in linear
        // light, so half a mid grey is not half its sRGB value.
        let owner = paged_ooxml::drawingml::color::transform(
            paged_ooxml::drawingml::color::Rgba::from_hex(0x808080),
            "shade",
            50_000,
        )
        .bytes();
        assert_eq!(
            c(r#"<a:srgbClr val="808080"><a:shade val="50000"/></a:srgbClr>"#),
            Some(owner)
        );
        assert_ne!(owner, [64, 64, 64]);
        assert_eq!(hsl_rgb(0.0, 1.0, 0.5), [255, 0, 0]);
        let (h, s, l) = rgb_hsl([0, 0, 255]);
        assert!((h - 240.0).abs() < 1e-9 && (s - 1.0).abs() < 1e-9 && (l - 0.5).abs() < 1e-9);
    }

    #[test]
    fn names_targets_and_layers() {
        let mut sp = SpTarget {
            spid: "4".into(),
            ..Default::default()
        };
        assert_eq!(target_id(&sp), "spid:4");
        sp.key = Some("ppt/slides/slide1.xml#4".into());
        assert_eq!(target_id(&sp), "key:ppt/slides/slide1.xml#4");
        sp.item = Some("u12".into());
        sp.sub = Some(SpSub::Paragraphs { st: 1, end: 2 });
        assert_eq!(layer_keys(&sp), ["u12#p1", "u12#p2"]);
        sp.sub = Some(SpSub::Bg);
        assert_eq!(layer_keys(&sp), ["u12#bg"]);
    }
}
