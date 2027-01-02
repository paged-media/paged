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

//! A slide's transition written from the document. One that is as the deck
//! had it keeps its bytes. A changed one is written as PowerPoint writes it:
//! what ECMA-376 knows as a plain `p:transition`, a duration or an effect of
//! a later version in an `mc:AlternateContent` whose fallback every version
//! plays. Attributes of the effect and a sound that the document does not
//! hold are taken from the deck's element.

use pptx_core::Transition;
use serde::Deserialize;

use crate::xml::{self, El};

/// The transition into a slide as its page's label says it.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Plan {
    /// A name of [`pptx_core::TRANSITION_KINDS`] or of PowerPoint's ribbon.
    pub kind: Option<String>,
    pub dir: Option<String>,
    pub speed: Option<String>,
    pub duration_ms: Option<f64>,
    /// Absent: the advance, both of it, is the deck's.
    pub advance_on_click: Option<bool>,
    pub advance_after_ms: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
struct State {
    kind: Option<String>,
    dir: Option<String>,
    speed: Option<String>,
    duration: Option<u32>,
    on_click: bool,
    after: Option<u32>,
}

impl State {
    fn of(deck: Option<&Transition>) -> State {
        State {
            kind: deck.and_then(|t| t.kind.clone()),
            dir: deck.and_then(|t| t.dir.clone()),
            speed: deck.and_then(|t| t.speed.clone()),
            duration: deck.and_then(|t| t.duration_ms),
            on_click: deck.is_none_or(|t| t.advance_on_click),
            after: deck.and_then(|t| t.advance_after_ms),
        }
    }
}

impl Plan {
    fn over(&self, deck: Option<&Transition>) -> State {
        let was = State::of(deck);
        let whole = |v: f64| v.round().max(0.0) as u32;
        let (on_click, after) = match self.advance_on_click {
            Some(on_click) => (on_click, self.advance_after_ms.map(whole)),
            None => (was.on_click, was.after),
        };
        State {
            kind: self.kind.clone().filter(|k| k != "none"),
            dir: self.dir.clone(),
            speed: self.speed.clone(),
            duration: self.duration_ms.map(whole),
            on_click,
            after,
        }
    }

    /// Whether the document leaves the deck's transition as it is.
    pub fn is(&self, deck: Option<&Transition>) -> bool {
        self.over(deck) == State::of(deck)
    }

    /// `slide_xml` with this transition in place of `deck`'s. An error names
    /// an effect PowerPoint does not have.
    pub fn write(&self, slide_xml: &str, deck: Option<&Transition>) -> Result<String, String> {
        let want = self.over(deck);
        let Some(root) = xml::root(slide_xml) else {
            return Ok(slide_xml.to_string());
        };
        let kids = root.children(slide_xml);
        let old = kids
            .iter()
            .find_map(|k| Some((k, transition_in(slide_xml, k)?)));
        let (effect, rest) = match &old {
            Some((_, t)) => split(slide_xml, t),
            None => (None, String::new()),
        };
        let effect =
            match &want.kind {
                None => None,
                Some(kind) => {
                    let same = State::of(deck).kind.as_ref() == Some(kind);
                    let kept = effect.filter(|_| same).and_then(|e| {
                        let of_deck = Effect::named(kind)?;
                        let prefix = PREFIXES
                            .iter()
                            .find(|p| e.name.split(':').next() == Some(p.0))?;
                        let text = e.text(slide_xml);
                        if want.dir == State::of(deck).dir {
                            return Some((prefix.0, text.to_string()));
                        }
                        let open = e.open(slide_xml);
                        let set = xml::set_attr(open, "dir", of_deck.dir(want.dir.as_deref()));
                        Some((prefix.0, format!("{set}{}", &text[open.len()..])))
                    });
                    let made = || {
                        let e = Effect::named(kind)?;
                        Some((e.prefix, e.xml(want.dir.as_deref())))
                    };
                    Some(kept.or_else(made).ok_or_else(|| {
                        format!("its transition \"{kind}\" is none PowerPoint has")
                    })?)
                }
            };
        let body = element(&want, effect, &rest);
        if let Some((k, _)) = old {
            return Ok(xml::splice(slide_xml, k.start, k.end, &body));
        }
        let at = kids
            .iter()
            .filter(|k| matches!(k.name.as_str(), "p:cSld" | "p:clrMapOvr"))
            .map(|k| k.end)
            .max()
            .unwrap_or(root.inner.1);
        Ok(xml::splice(slide_xml, at, at, &body))
    }
}

/// The `p:transition` a child of `p:sld` is or wraps, the newest version's.
fn transition_in(xml: &str, k: &El) -> Option<El> {
    match k.name.as_str() {
        "p:transition" => Some(k.clone()),
        "mc:AlternateContent" => k
            .children(xml)
            .iter()
            .find_map(|branch| branch.child(xml, "p:transition")),
        _ => None,
    }
}

/// A transition's effect, and its sound and extensions as they stand.
fn split(xml: &str, t: &El) -> (Option<El>, String) {
    let is_rest = |k: &El| matches!(k.name.as_str(), "p:sndAc" | "p:extLst");
    let (rest, effects): (Vec<El>, Vec<El>) = t.children(xml).into_iter().partition(is_rest);
    let rest = rest.iter().map(|k| k.text(xml)).collect();
    (effects.into_iter().next(), rest)
}

static PREFIXES: [(&str, &str); 4] = [
    ("p", ""),
    (
        "p14",
        "http://schemas.microsoft.com/office/powerpoint/2010/main",
    ),
    (
        "p15",
        "http://schemas.microsoft.com/office/powerpoint/2012/main",
    ),
    (
        "p159",
        "http://schemas.microsoft.com/office/powerpoint/2015/09/main",
    ),
];

/// The transition element of `want`; empty when there is nothing to say.
fn element(want: &State, effect: Option<(&str, String)>, rest: &str) -> String {
    if effect.is_none() && want.on_click && want.after.is_none() {
        return String::new();
    }
    // PowerPoint always gives the older versions a speed beside a duration.
    let speed = want.speed.as_deref().or(want.duration.map(|ms| match ms {
        ..=500 => "fast",
        501..=750 => "med",
        _ => "slow",
    }));
    let mut attrs = String::new();
    if let Some(s) = speed {
        attrs.push_str(&format!(r#" spd="{}""#, xml::esc(s)));
    }
    if !want.on_click {
        attrs.push_str(r#" advClick="0""#);
    }
    if let Some(ms) = want.after {
        attrs.push_str(&format!(r#" advTm="{ms}""#));
    }
    let transition = |more: &str, effect: &str| {
        if effect.is_empty() && rest.is_empty() {
            return format!("<p:transition{more}{attrs}/>");
        }
        format!("<p:transition{more}{attrs}>{effect}{rest}</p:transition>")
    };
    let (prefix, effect) = effect.unwrap_or(("p", String::new()));
    if prefix == "p" && want.duration.is_none() {
        return transition("", &effect);
    }
    let needs = if prefix == "p" { "p14" } else { prefix };
    let uri = |p: &str| PREFIXES.iter().find(|x| x.0 == p).map_or("", |x| x.1);
    let mut more = String::new();
    if let Some(ms) = want.duration {
        if needs != "p14" {
            more = format!(r#" xmlns:p14="{}""#, uri("p14"));
        }
        more.push_str(&format!(r#" p14:dur="{ms}""#));
    }
    let older = if prefix == "p" {
        effect.as_str()
    } else {
        "<p:fade/>"
    };
    format!(
        r#"<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:{needs}="{}" Requires="{needs}">{}</mc:Choice><mc:Fallback>{}</mc:Fallback></mc:AlternateContent>"#,
        uri(needs),
        transition(&more, &effect),
        transition("", older),
    )
}

/// An effect element as PowerPoint writes it for a choice in its ribbon.
struct Effect {
    prefix: &'static str,
    name: &'static str,
    attrs: &'static str,
    /// The values its `dir` takes.
    dirs: &'static [&'static str],
    /// PowerPoint writes the first of them where none is chosen: its own
    /// default is not the schema's.
    says_default: bool,
}

const SIDES: &[&str] = &["l", "u", "r", "d"];
const LEFT_RIGHT: &[&str] = &["l", "r"];
const CORNERS: &[&str] = &["lu", "ru", "ld", "rd"];
const EIGHT: &[&str] = &["l", "u", "r", "d", "lu", "ru", "ld", "rd"];
const CENTRE: &[&str] = &["center", "lu", "ru", "ld", "rd"];
const IN_OUT: &[&str] = &["in", "out"];
const UPRIGHT: &[&str] = &["vert", "horz"];

impl Effect {
    fn named(kind: &str) -> Option<Effect> {
        let (prefix, name, attrs, dirs): (_, _, _, &[&str]) = match kind {
            "fade" => ("p", "fade", "", &[]),
            "cut" => ("p", "cut", "", &[]),
            "circle" | "shape" => ("p", "circle", "", &[]),
            "diamond" => ("p", "diamond", "", &[]),
            "dissolve" => ("p", "dissolve", "", &[]),
            "newsflash" => ("p", "newsflash", "", &[]),
            "plus" => ("p", "plus", "", &[]),
            "random" => ("p", "random", "", &[]),
            "wedge" => ("p", "wedge", "", &[]),
            "wheel" => ("p", "wheel", "", &[]),
            "clock" => ("p", "wheel", r#" spokes="1""#, &[]),
            "blinds" => ("p", "blinds", "", UPRIGHT),
            "checker" => ("p", "checker", "", UPRIGHT),
            "comb" => ("p", "comb", "", UPRIGHT),
            "randomBar" => ("p", "randomBar", "", UPRIGHT),
            "cover" => ("p", "cover", "", EIGHT),
            "pull" | "uncover" => ("p", "pull", "", EIGHT),
            "push" => ("p", "push", "", SIDES),
            "wipe" => ("p", "wipe", "", SIDES),
            "split" => ("p", "split", "", IN_OUT),
            "strips" => ("p", "strips", "", CORNERS),
            "zoom" => ("p", "zoom", "", IN_OUT),
            "conveyor" => ("p14", "conveyor", "", LEFT_RIGHT),
            "doors" => ("p14", "doors", "", UPRIGHT),
            "ferris" => ("p14", "ferris", "", LEFT_RIGHT),
            "flash" => ("p14", "flash", "", &[]),
            "flip" => ("p14", "flip", "", LEFT_RIGHT),
            "flythrough" => ("p14", "flythrough", "", IN_OUT),
            "gallery" => ("p14", "gallery", "", LEFT_RIGHT),
            "glitter" => ("p14", "glitter", "", SIDES),
            "honeycomb" => ("p14", "honeycomb", "", &[]),
            "pan" => ("p14", "pan", "", SIDES),
            "prism" | "cube" => ("p14", "prism", "", SIDES),
            "box" => ("p14", "prism", r#" isInverted="1""#, SIDES),
            "reveal" => ("p14", "reveal", "", LEFT_RIGHT),
            "ripple" => ("p14", "ripple", "", CENTRE),
            "shred" => ("p14", "shred", "", IN_OUT),
            "switch" => ("p14", "switch", "", LEFT_RIGHT),
            "vortex" => ("p14", "vortex", "", SIDES),
            "warp" => ("p14", "warp", "", IN_OUT),
            "wheelReverse" => ("p14", "wheelReverse", "", &[]),
            "window" => ("p14", "window", "", UPRIGHT),
            "prstTrans" => ("p15", "prstTrans", "", &[]),
            "morph" => ("p159", "morph", r#" option="byObject""#, &[]),
            _ => return None,
        };
        Some(Effect {
            prefix,
            name,
            attrs,
            dirs,
            says_default: matches!(name, "doors" | "window"),
        })
    }

    /// `dir` where the effect takes it: another one is no valid file.
    fn dir<'a>(&self, dir: Option<&'a str>) -> Option<&'a str> {
        let default = || self.dirs.first().copied().filter(|_| self.says_default);
        dir.filter(|d| self.dirs.contains(d)).or_else(default)
    }

    fn xml(&self, dir: Option<&str>) -> String {
        let Effect {
            prefix,
            name,
            attrs,
            ..
        } = self;
        let dir = self.dir(dir).map(|d| format!(r#" dir="{d}""#));
        format!("<{prefix}:{name}{attrs}{}/>", dir.unwrap_or_default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SLIDE: &str =
        r#"<p:sld><p:cSld/><p:clrMapOvr><a:x/></p:clrMapOvr><p:timing/><p:extLst/></p:sld>"#;

    fn plan(kind: &str, dir: Option<&str>) -> Plan {
        Plan {
            kind: Some(kind.into()),
            dir: dir.map(Into::into),
            ..Plan::default()
        }
    }

    #[test]
    fn every_effect_of_the_list_is_one_powerpoint_has() {
        let schema = include_str!("../../packages/slide-bundle/schema/slide.json");
        let rows: serde_json::Value = serde_json::from_str(schema).unwrap();
        let row = rows
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["path"] == "transitionKind")
            .unwrap();
        let offered = row["type"]["members"].as_array().unwrap();
        let offered = offered.iter().map(|m| m.as_str().unwrap());
        for kind in offered.chain(pptx_core::TRANSITION_KINDS.iter().copied()) {
            if kind != "none" {
                let out = plan(kind, None).write(SLIDE, None).unwrap();
                assert!(out.contains("<p:transition"), "{kind}");
            }
        }
        assert!(plan("somersault", None).write(SLIDE, None).is_err());
    }

    #[test]
    fn it_stands_between_the_colour_map_and_the_timing() {
        let out = plan("push", Some("u")).write(SLIDE, None).unwrap();
        assert_eq!(
            out,
            r#"<p:sld><p:cSld/><p:clrMapOvr><a:x/></p:clrMapOvr><p:transition><p:push dir="u"/></p:transition><p:timing/><p:extLst/></p:sld>"#
        );
        // A direction the effect does not have is left out.
        let out = plan("fade", Some("u")).write(SLIDE, None).unwrap();
        assert!(out.contains("<p:transition><p:fade/></p:transition>"));
        // None again: as it was.
        let deck = Transition {
            kind: Some("fade".into()),
            advance_on_click: true,
            ..Transition::default()
        };
        assert_eq!(Plan::default().write(&out, Some(&deck)).unwrap(), SLIDE);
    }

    #[test]
    fn what_the_document_does_not_hold_stays() {
        let was = SLIDE.replace(
            "<p:timing/>",
            r#"<p:transition spd="med"><p:split orient="vert" dir="in"/><p:sndAc><p:endSnd/></p:sndAc></p:transition><p:timing/>"#,
        );
        let deck = Transition {
            kind: Some("split".into()),
            dir: Some("in".into()),
            speed: Some("med".into()),
            duration_ms: Some(750),
            advance_on_click: true,
            ..Transition::default()
        };
        let mut want = Plan {
            speed: Some("med".into()),
            duration_ms: Some(750.0),
            ..plan("split", Some("in"))
        };
        assert!(want.is(Some(&deck)));
        want.dir = Some("out".into());
        want.duration_ms = None;
        assert!(!want.is(Some(&deck)));
        let out = want.write(&was, Some(&deck)).unwrap();
        assert!(out.contains(
            r#"<p:transition spd="med"><p:split orient="vert" dir="out"/><p:sndAc><p:endSnd/></p:sndAc></p:transition>"#
        ));
    }
}
