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

//! The `design` profile (engine ADR 1533): the document's own design
//! constraints, text too small or too faint to read, text that departs from
//! its style's size, and pictures nobody described. Each finding's `detail`
//! names the object (`address`), the property (`path`), its value (`before`)
//! and, where the engine can say it, the value that would settle it
//! (`after`; `null` clears an override).

use std::collections::HashMap;

use paged_canvas::constraints::{ConstraintMeasure, ConstraintResult, ConstraintStatus};
use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_canvas::CanvasModel;
use paged_colour_math::srgb_to_linear;
use paged_host_api::DesignSpec;
use paged_model::{CharacterRun, Paragraph, ReservedSwatch};
use paged_scene::ResolvedRunAttrs;
use paged_wire::{Address, TextCellAddr};
use serde_json::{json, Value};

use crate::contract::{finding, round2};
use crate::{Finding, FindingSeverity, PreflightReport, RuleState};

/// The design rules, in report order.
pub const DESIGN_RULES: &[&str] = &[
    "design.constraint",
    "design.smallText",
    "design.contrast",
    "design.sizeOverride",
    "design.altText",
];

/// Two sizes this close are one.
const SAME_PT: f32 = 0.01;
/// The characters of a text a finding quotes.
const QUOTE: usize = 40;

/// Add the design findings to `report` (its counts are the caller's).
pub fn add_design(report: &mut PreflightReport, model: &CanvasModel, spec: &DesignSpec) {
    let mut out = constraints(model);
    let mut texts = Texts::of(model);
    texts.check(spec);
    out.append(&mut texts.out);
    let unseen = texts.unseen;
    if unseen > 0 {
        let message = format!(
            "{unseen} text(s) in table cells were not checked for contrast: a cell's fill \
             comes from its table's pattern"
        );
        out.push(finding("design.contrast", FindingSeverity::Info, message));
    }
    out.extend(pictures(model));
    report.findings.extend(out);
    report
        .rules
        .extend(DESIGN_RULES.iter().map(|rule| RuleState {
            rule: (*rule).into(),
            state: "checked".into(),
            why: None,
        }));
}

/// The constraints that do not hold, or that nobody can measure.
fn constraints(model: &CanvasModel) -> Vec<Finding> {
    let LookupAnswer::Constraints(all) = model.lookup(&LookupQuery::Constraints { ids: None })
    else {
        return Vec::new();
    };
    let page_of = |c: &ConstraintResult| {
        let at = c.boxes.iter().flatten().next()?;
        let pages = &model.built().pages;
        Some(pages.iter().position(|p| p.id.as_str() == at.page_id)? + 1)
    };
    let missed = |c: &ConstraintResult| match &c.measure {
        Some(ConstraintMeasure::Align { worst, .. } | ConstraintMeasure::Margin { worst, .. }) => {
            format!("off by up to {worst} pt")
        }
        Some(ConstraintMeasure::EqualSpacing { min, max, .. }) => {
            format!("the gaps are {min} to {max} pt")
        }
        Some(ConstraintMeasure::MinGap { gap, required, .. }) => {
            format!("{gap} pt apart, not {required} pt")
        }
        Some(ConstraintMeasure::MaxLines { lines, max, .. }) => format!("{lines} lines, not {max}"),
        Some(ConstraintMeasure::Fits { .. }) => "the text does not fit".into(),
        None => "an item it names is gone or on no page".into(),
    };
    all.iter()
        .filter(|c| c.status != ConstraintStatus::Holds)
        .map(|c| {
            let name = c.label.as_deref().unwrap_or(&c.id);
            let severity = match c.status {
                ConstraintStatus::Broken => FindingSeverity::Warning,
                _ => FindingSeverity::Info,
            };
            let message = format!("the constraint {name} does not hold: {}", missed(c));
            let mut f = finding("design.constraint", severity, message);
            let here = c.boxes.iter().position(Option::is_some);
            f.item = here.and_then(|i| crate::print::address(&c.members[i]));
            f.page = page_of(c);
            f.subject = Some(c.id.clone());
            f.detail = serde_json::to_value(c).ok();
            f
        })
        .collect()
}

/// The pictures on the pages nobody described.
fn pictures(model: &CanvasModel) -> Vec<Finding> {
    let undescribed = model.links().into_iter();
    undescribed
        .filter(|l| l.master.is_none() && l.alt_text.is_none())
        .map(|l| {
            let name = l.uri.rsplit(['/', '\\']).next().unwrap_or(&l.uri);
            let message = format!("the picture {name} has no alternative text");
            let mut f = finding("design.altText", FindingSeverity::Warning, message);
            let mut kind = l.host_kind.clone();
            kind[..1].make_ascii_lowercase();
            let item = format!("{kind}:{}", l.host_self_id);
            f.detail = Some(json!({ "address": item, "path": "itemAltText", "before": null }));
            f.item = Some(item);
            f.subject = Some(l.uri);
            f
        })
        .collect()
}

/// WCAG's relative luminance of a display colour `#rrggbb`.
fn luminance(hex: &str) -> Option<f64> {
    let n = u32::from_str_radix(hex.trim_start_matches('#'), 16).ok()?;
    let part = |shift: u32| srgb_to_linear(f64::from(n >> shift & 255) / 255.0);
    Some(0.2126 * part(16) + 0.7152 * part(8) + 0.0722 * part(0))
}

/// WCAG's contrast of two luminances, 1 to 21.
fn contrast(a: f64, b: f64) -> f64 {
    (a.max(b) + 0.05) / (a.min(b) + 0.05)
}

/// `ink` at `tint` percent, on paper; IDML writes -1 for none of its own.
fn tinted(ink: f64, tint: Option<f32>) -> f64 {
    let tint = tint.filter(|t| *t >= 0.0).unwrap_or(100.0).min(100.0);
    1.0 + (ink - 1.0) * f64::from(tint) / 100.0
}

/// A stream of paragraphs: a story's, or a cell's.
struct Stream<'a> {
    story: &'a str,
    cell: Option<TextCellAddr>,
    /// The body paragraph it stands in, for a cell's.
    host: Option<u32>,
}

/// The characters `start..end` of a stream where one value holds.
struct Span<T> {
    start: u32,
    end: u32,
    value: T,
}

struct Texts<'a> {
    model: &'a CanvasModel,
    /// Where each body paragraph begins: its page and its frame.
    places: HashMap<(&'a str, u32), (&'a str, Option<&'a str>)>,
    luminance: HashMap<String, Option<f64>>,
    /// Texts whose background is not known.
    unseen: usize,
    out: Vec<Finding>,
}

impl<'a> Texts<'a> {
    fn of(model: &'a CanvasModel) -> Self {
        let mut places = HashMap::new();
        for line in model.built().pages.iter().flat_map(|p| &p.story_layout) {
            if line.cell.is_none() {
                let key = (line.story_id.as_str(), line.paragraph_idx);
                let at = (line.page_id.as_str(), line.frame_id.as_deref());
                places.entry(key).or_insert(at);
            }
        }
        Texts {
            model,
            places,
            luminance: HashMap::new(),
            unseen: 0,
            out: Vec::new(),
        }
    }

    fn check(&mut self, spec: &DesignSpec) {
        for story in &self.model.scene().stories {
            let body = Stream {
                story: &story.self_id,
                cell: None,
                host: None,
            };
            self.stream(&body, &story.story.paragraphs, spec);
        }
    }

    fn stream(&mut self, at: &Stream<'a>, paragraphs: &'a [Paragraph], spec: &DesignSpec) {
        let mut start = 0;
        for (i, p) in paragraphs.iter().enumerate() {
            let host = at.host.unwrap_or(i as u32);
            self.paragraph(at, host, p, start, spec);
            start += p
                .runs
                .iter()
                .map(|r| r.text.chars().count() as u32)
                .sum::<u32>();
            let Some(table) = &p.table else { continue };
            for cell in &table.cells {
                let Some((col, row)) = cell.coords() else {
                    continue;
                };
                let inside = Stream {
                    story: at.story,
                    cell: Some(TextCellAddr {
                        table_id: table.self_id.clone().unwrap_or_default(),
                        row,
                        col,
                    }),
                    host: Some(host),
                };
                self.stream(&inside, &cell.paragraphs, spec);
            }
        }
    }

    fn paragraph(
        &mut self,
        at: &Stream<'a>,
        host: u32,
        p: &'a Paragraph,
        start: u32,
        spec: &DesignSpec,
    ) {
        let scene = self.model.scene();
        let runs: Vec<(&CharacterRun, ResolvedRunAttrs)> = p
            .runs
            .iter()
            .map(|r| (r, scene.resolved_run_attrs(p, r)))
            .collect();
        let style = p.paragraph_style.as_deref().unwrap_or_default();
        let wanted = spec.style_contains.trim().to_lowercase();
        if wanted.is_empty() || style.to_lowercase().contains(&wanted) {
            let small = |_: &CharacterRun, a: &ResolvedRunAttrs| {
                a.point_size.filter(|s| *s < spec.min_text_pt - SAME_PT)
            };
            for s in spans(&runs, start, small) {
                let (size, min) = (round2(s.value), spec.min_text_pt);
                let message = format!("text is {size} pt, smaller than {min} pt");
                let detail = json!({
                    "path": "characterFontSize", "before": size, "after": min, "min": min,
                });
                self.found("design.smallText", at, host, p, start, &s, message, detail);
            }
        }
        let own = scene.styles.resolve_paragraph(style).point_size;
        if let Some(own) = own {
            // Set on the text itself: a character style's size is a style's.
            let set = |r: &CharacterRun, _: &ResolvedRunAttrs| {
                r.point_size.filter(|s| (s - own).abs() >= SAME_PT)
            };
            for s in spans(&runs, start, set) {
                let (size, styled) = (round2(s.value), round2(own));
                let name = style.rsplit('/').next().unwrap_or(style);
                let message = format!("text is {size} pt, not the {styled} pt of its style {name}");
                let detail = json!({
                    "path": "characterFontSize", "before": size, "after": null,
                    "styleSize": styled, "style": style,
                });
                self.found(
                    "design.sizeOverride",
                    at,
                    host,
                    p,
                    start,
                    &s,
                    message,
                    detail,
                );
            }
        }
        let fill = |_: &CharacterRun, a: &ResolvedRunAttrs| {
            let large = a.point_size.is_some_and(|s| s >= spec.large_text_pt);
            Some((a.fill_color.clone()?, a.fill_tint, large))
        };
        let fills = spans(&runs, start, fill);
        if at.cell.is_some() {
            self.unseen += usize::from(!fills.is_empty());
            return;
        }
        let Some(behind) = self.behind(at.story, host) else {
            return;
        };
        let better = if contrast(0.0, behind) >= contrast(1.0, behind) {
            "Color/Black"
        } else {
            "Color/Paper"
        };
        for s in fills {
            let (swatch, tint, large) = &s.value;
            let Some(ink) = self.swatch(swatch).map(|ink| tinted(ink, *tint)) else {
                continue;
            };
            let need = if *large {
                spec.large_contrast
            } else {
                spec.min_contrast
            };
            let ratio = contrast(ink, behind);
            if ratio >= f64::from(need) || swatch == better {
                continue;
            }
            let ratio = (ratio * 10.0).floor() / 10.0;
            let message =
                format!("text has a contrast of {ratio}:1 with its frame, below {need}:1");
            let detail = json!({
                "path": "characterFillColor", "before": swatch, "after": better,
                "ratio": ratio, "need": need,
            });
            self.found("design.contrast", at, host, p, start, &s, message, detail);
        }
    }

    /// The luminance of a swatch as it is shown; none for one that has no
    /// single colour (`None`, a gradient).
    fn swatch(&mut self, id: &str) -> Option<f64> {
        if let Some(known) = self.luminance.get(id) {
            return *known;
        }
        let shown = self.model.color_preview(id).filter(|c| c.model != "none");
        let value = shown.and_then(|c| luminance(&c.rgb_hex));
        self.luminance.insert(id.to_string(), value);
        value
    }

    /// The luminance behind a body paragraph: its frame's fill, the paper
    /// where there is none; `None` when its fill has no single colour.
    fn behind(&mut self, story: &'a str, paragraph: u32) -> Option<f64> {
        let (_, frame) = self.places.get(&(story, paragraph))?;
        let spreads = &self.model.scene().spreads;
        let mut frames = spreads.iter().flat_map(|s| &s.spread.text_frames);
        let frame = frames.find(|f| f.self_id.as_deref() == *frame)?;
        let fill = frame.fill_color.as_deref().unwrap_or("Swatch/None");
        if ReservedSwatch::is_none(fill) {
            return Some(1.0);
        }
        Some(tinted(self.swatch(fill)?, frame.fill_tint))
    }

    #[allow(clippy::too_many_arguments)]
    fn found<T>(
        &mut self,
        rule: &str,
        at: &Stream,
        host: u32,
        p: &Paragraph,
        start: u32,
        s: &Span<T>,
        message: String,
        mut detail: Value,
    ) {
        let address = Address::StoryRange {
            story_id: at.story.into(),
            start: s.start,
            end: s.end,
            cell: at.cell.clone(),
            paragraph: None,
        };
        detail["address"] = json!(address.to_string());
        let mut f = finding(rule, FindingSeverity::Warning, message);
        let place = self.places.get(&(at.story, host));
        let pages = &self.model.built().pages;
        f.page = place.and_then(|(page, _)| {
            let i = pages.iter().position(|p| p.id.as_str() == *page)?;
            Some(i + 1)
        });
        f.item = place.and_then(|(_, frame)| Some(format!("textFrame:{}", (*frame)?)));
        f.story = Some(at.story.to_string());
        let text = p.runs.iter().flat_map(|r| r.text.chars());
        let text: String = text
            .skip((s.start - start) as usize)
            .take((s.end - s.start) as usize)
            .collect();
        let text = text.trim();
        f.subject = Some(match text.char_indices().nth(QUOTE) {
            Some((cut, _)) => format!("{}…", text[..cut].trim_end()),
            None => text.to_string(),
        });
        f.detail = Some(detail);
        self.out.push(f);
    }
}

/// Where `value` answers over a paragraph's runs, which begin at `start`:
/// neighbours with one value are one span, a run of no text or of spaces
/// alone is none.
fn spans<T: PartialEq>(
    runs: &[(&CharacterRun, ResolvedRunAttrs)],
    start: u32,
    value: impl Fn(&CharacterRun, &ResolvedRunAttrs) -> Option<T>,
) -> Vec<Span<T>> {
    let mut out: Vec<Span<T>> = Vec::new();
    let mut at = start;
    for (run, attrs) in runs {
        let end = at + run.text.chars().count() as u32;
        let shows = run.text.chars().any(|c| !c.is_whitespace());
        if let Some(value) = value(run, attrs).filter(|_| shows) {
            match out.last_mut() {
                Some(last) if last.end == at && last.value == value => last.end = end,
                _ => out.push(Span {
                    start: at,
                    end,
                    value,
                }),
            }
        }
        at = end;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{preflight, PreflightOptions, Reports};
    use paged_canvas::CanvasOptions;

    /// A frame filled light, one filled dark, one of a style that says 10
    /// pt, a table, and two pictures, one of them in a described group.
    fn load() -> CanvasModel {
        use std::io::Write;
        let ns = r#"xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging""#;
        let run = |attrs: &str, text: &str| {
            format!(
                r#"<CharacterStyleRange {attrs}><Content>{text}</Content></CharacterStyleRange>"#
            )
        };
        let story = |id: &str, style: &str, body: String| {
            let part = format!(
                r#"<idPkg:Story {ns}><Story Self="{id}"><ParagraphStyleRange AppliedParagraphStyle="{style}">{body}</ParagraphStyleRange></Story></idPkg:Story>"#
            );
            (format!("Stories/Story_{id}.xml"), part)
        };
        let plain = "ParagraphStyle/$ID/NormalParagraphStyle";
        let caption = "ParagraphStyle/Caption";
        let light = [
            run(r#"PointSize="12" FillColor="Color/Pale""#, "Pale "),
            run(r#"PointSize="24" FillColor="Color/Mid""#, "Large"),
            run(r#"PointSize="12" FillColor="Color/Mid""#, "Mid"),
        ];
        let small = [
            run("", "Styled "),
            run(r#"PointSize="6""#, "six "),
            run(r#"PointSize="6" FontStyle="Bold""#, "bold"),
        ];
        let table = r#"<CharacterStyleRange PointSize="12"><Table Self="tb" HeaderRowCount="0" BodyRowCount="1" ColumnCount="1"><Row Self="r" Name="0" SingleRowHeight="20"/><Column Self="co" Name="0" SingleColumnWidth="80"/><Cell Self="ce" Name="0:0"><ParagraphStyleRange><CharacterStyleRange PointSize="7" FillColor="Color/Black"><Content>Cell</Content></CharacterStyleRange></ParagraphStyleRange></Cell></Table></CharacterStyleRange>"#;
        let frame = |id: &str, y: u32, fill: &str| {
            format!(
                r#"<TextFrame Self="f{id}" ParentStory="{id}" GeometricBounds="0 0 60 300" ItemTransform="1 0 0 1 20 {y}" FillColor="{fill}"/>"#
            )
        };
        let picture = |id: &str| {
            format!(
                r#"<Rectangle Self="{id}" GeometricBounds="0 0 20 20" ItemTransform="1 0 0 1 350 20"><Image Self="i{id}"><Link Self="k{id}" LinkResourceURI="file:/a/{id}.jpg"/></Image></Rectangle>"#
            )
        };
        let spread = [
            r#"<Page Self="p" GeometricBounds="0 0 400 400"/>"#.to_string(),
            frame("light", 20, "Color/Paper"),
            frame("dark", 100, "Color/Black"),
            frame("small", 180, "Swatch/None"),
            frame("cells", 260, "Swatch/None"),
            picture("bare"),
            r#"<Group Self="g"><Properties/><ObjectExportOption AltTextSourceType="SourceCustom" CustomAltText="Two mills"/>"#.into(),
            picture("held"),
            "</Group>".into(),
        ]
        .concat();
        let colour = |name: &str, value: &str| {
            format!(
                r#"<Color Self="Color/{name}" Model="Process" Space="RGB" ColorValue="{value}" Name="{name}"/>"#
            )
        };
        let stories = [
            story("light", plain, light.concat()),
            story(
                "dark",
                plain,
                run(r#"PointSize="12" FillColor="Color/Black""#, "Unseen"),
            ),
            story("small", caption, small.concat()),
            story("cells", plain, table.into()),
        ];
        let refs: String = stories
            .iter()
            .map(|(src, _)| format!(r#"<idPkg:Story src="{src}"/>"#))
            .collect();
        let mut parts = vec![
            (
                "mimetype".to_string(),
                "application/vnd.adobe.indesign-idml-package".to_string(),
            ),
            (
                "designmap.xml".to_string(),
                format!(
                    r#"<Document {ns}><idPkg:Graphic src="Resources/Graphic.xml"/><idPkg:Styles src="Resources/Styles.xml"/><idPkg:Spread src="Spreads/s.xml"/>{refs}</Document>"#
                ),
            ),
            (
                "Resources/Graphic.xml".into(),
                format!(
                    r#"<idPkg:Graphic {ns}>{}{}<Color Self="Color/Black" Model="Process" Space="CMYK" ColorValue="0 0 0 100" Name="Black"/><Color Self="Color/Paper" Model="Process" Space="CMYK" ColorValue="0 0 0 0" Name="Paper"/></idPkg:Graphic>"#,
                    colour("Pale", "220 220 220"),
                    colour("Mid", "140 140 140"),
                ),
            ),
            (
                "Resources/Styles.xml".into(),
                format!(
                    r#"<idPkg:Styles {ns}><RootParagraphStyleGroup><ParagraphStyle Self="{plain}" Name="$ID/NormalParagraphStyle"/><ParagraphStyle Self="{caption}" Name="Caption" PointSize="10" FillColor="Color/Black"/></RootParagraphStyleGroup></idPkg:Styles>"#
                ),
            ),
            (
                "Spreads/s.xml".into(),
                format!(r#"<idPkg:Spread {ns}><Spread Self="s">{spread}</Spread></idPkg:Spread>"#),
            ),
        ];
        parts.extend(stories);
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let stored = zip::write::SimpleFileOptions::default();
        for (name, body) in &parts {
            zip.start_file(name.as_str(), stored).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        let idml = zip.finish().unwrap().into_inner();
        let inter = concat!(env!("CARGO_MANIFEST_DIR"), "/../../corpus/fonts/Inter.ttf");
        let options = CanvasOptions {
            fonts: vec![std::fs::read(inter).expect("Inter")],
            ..CanvasOptions::default()
        };
        CanvasModel::load("design", &idml, options).expect("loads")
    }

    /// Each design finding as `rule subject: before → after`.
    fn found(m: &CanvasModel, design: Option<DesignSpec>) -> Vec<String> {
        let options = PreflightOptions {
            profile: Some("design".into()),
            design,
            ..PreflightOptions::default()
        };
        let report = preflight(m, &options, &Reports::of_model(m)).expect("a report");
        assert!(report.design.is_some());
        let of = report.findings.iter();
        let of = of.filter(|f| f.rule.starts_with("design.") && f.detail.is_some());
        let mut out: Vec<String> = of
            .map(|f| {
                let d = f.detail.as_ref().unwrap();
                let subject = f.subject.as_deref().unwrap_or_default();
                format!("{} {subject}: {} → {}", f.rule, d["before"], d["after"])
            })
            .collect();
        out.sort();
        out
    }

    #[test]
    fn text_and_pictures_are_held_to_what_reads() {
        let m = load();
        assert_eq!(
            found(&m, None),
            [
                // Black on black; pale and 12 pt grey on paper; the same
                // grey is enough at 24 pt.
                r#"design.altText file:/a/bare.jpg: null → null"#,
                r#"design.contrast Mid: "Color/Mid" → "Color/Black""#,
                r#"design.contrast Pale: "Color/Pale" → "Color/Black""#,
                r#"design.contrast Unseen: "Color/Black" → "Color/Paper""#,
                r#"design.sizeOverride six bold: 6.0 → null"#,
                r#"design.smallText Cell: 7.0 → 8.0"#,
                r#"design.smallText six bold: 6.0 → 8.0"#,
            ]
        );
        let spec = DesignSpec {
            min_text_pt: 11.0,
            style_contains: "capt".into(),
            min_contrast: 1.0,
            ..DesignSpec::default()
        };
        let named = found(&m, Some(spec));
        assert_eq!(
            named,
            [
                r#"design.altText file:/a/bare.jpg: null → null"#,
                r#"design.sizeOverride six bold: 6.0 → null"#,
                r#"design.smallText Styled: 10.0 → 11.0"#,
                r#"design.smallText six bold: 6.0 → 11.0"#,
            ]
        );
    }

    #[test]
    fn a_finding_says_where_it_is_and_what_was_not_seen() {
        let m = load();
        let options = PreflightOptions {
            design: Some(DesignSpec::default()),
            ..PreflightOptions::default()
        };
        let report = preflight(&m, &options, &Reports::of_model(&m)).unwrap();
        assert_eq!(report.profile, "design");
        let of = |subject: &str| {
            let is = |f: &&Finding| f.subject.as_deref() == Some(subject);
            report.findings.iter().find(is).expect("found").clone()
        };
        let small = of("six bold");
        assert_eq!(small.page, Some(1));
        assert_eq!(small.item.as_deref(), Some("textFrame:fsmall"));
        assert_eq!(small.detail.unwrap()["address"], "storyRange:small@7..15");
        let cell = of("Cell").detail.unwrap();
        assert_eq!(cell["address"], "storyRange:cells@tb/0,0@0..4");
        let unseen = report.findings.iter().filter(|f| f.detail.is_none());
        let unseen = unseen.filter(|f| f.rule == "design.contrast");
        assert_eq!(unseen.count(), 1);
    }

    #[test]
    fn a_specification_is_for_its_own_profile() {
        let m = load();
        let mut options = PreflightOptions {
            profile: Some("print".into()),
            design: Some(DesignSpec::default()),
            ..PreflightOptions::default()
        };
        let ask = |o: &PreflightOptions| preflight(&m, o, &Reports::of_model(&m)).unwrap_err();
        assert!(ask(&options).contains("design specification"));
        options.print = Some(crate::PrintSpec::default());
        assert!(ask(&options).contains("two profiles"));
    }
}
