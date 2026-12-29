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

//! The `print` profile: a document checked against what a printer asks for
//! ([`PrintSpec`]), measured on the pages as they are drawn. What a rule
//! cannot measure it says: the ink of a picture or an RGB colour is known
//! only once it is converted, so `print.inkLimit` names how much of a page
//! it did not see.

use std::collections::{BTreeMap, BTreeSet};

use paged_canvas::{CanvasModel, ElementId};
use paged_compose::{visible_extents, DisplayCommand, DisplayList, Paint, Rect};
use paged_host_api::PrintSpec;
use paged_renderer::BuiltPage;
use serde_json::json;

use crate::contract::{bleed, contract_of, finding, output_intent, round2, OutputIntent};
use crate::{Finding, FindingSeverity, PreflightReport, RuleState};

/// The print rules, in report order.
pub const PRINT_RULES: &[&str] = &[
    "print.outputIntent",
    "print.bleed",
    "print.bleedArt",
    "print.safety",
    "print.ppi",
    "print.inkLimit",
    "print.lines",
    "print.spots",
    "print.rgb",
    "print.overprintWhite",
    "print.fontEmbedding",
];

/// How near two edges are the same one, in points.
const EDGE_PT: f32 = 0.5;
/// The share of a page over the ink limit that is an area, not the edge
/// between two colours.
const OVER_LIMIT_PCT: f32 = 0.1;

const SIDES: [&str; 4] = ["top", "left", "bottom", "right"];

/// What `model`'s printer asks for: the defaults, with the bleed, the output
/// intent and the resolution its publication contract names. A contract that
/// cannot be read names none (the `contract` profile reports it).
pub fn spec_of(model: &CanvasModel) -> PrintSpec {
    let mut spec = PrintSpec::default();
    let Ok(Some(contract)) = contract_of(model) else {
        return spec;
    };
    if let Some(bleed) = contract.bleed_pt {
        spec.bleed_pt = bleed;
    }
    if let Some(profile) = contract.output_intent.and_then(|i| i.profile) {
        spec.output_intent = profile;
    }
    if let Some(ppi) = contract.min_image_ppi {
        spec.min_ppi = ppi;
        spec.error_ppi = spec.error_ppi.min(ppi);
    }
    spec
}

/// Add the print findings to `report` (its counts are the caller's).
pub fn add_print(report: &mut PreflightReport, model: &CanvasModel, spec: &PrintSpec) {
    let who = "the printer";
    let intent = OutputIntent {
        required: true,
        profile: Some(spec.output_intent.clone()).filter(|p| !p.is_empty()),
    };
    let mut out = Vec::new();
    out.extend(output_intent(model, &intent, "print.outputIntent", who));
    out.extend(bleed(model, spec.bleed_pt, "print.bleed", who));
    for (i, page) in model.built().pages.iter().enumerate() {
        drawn(model, page, i + 1, spec, &mut out);
    }
    pictures(model, spec, &mut out);
    for (family, styles) in model.fonts_not_embeddable() {
        let mut f = finding(
            "print.fontEmbedding",
            FindingSeverity::Warning,
            format!(
                "the licence of {family} {} forbids embedding it in a PDF",
                styles.join(", ")
            ),
        );
        f.detail = Some(json!({ "family": family, "styles": styles }));
        f.subject = Some(family);
        out.push(f);
    }
    let ink = ink(model, spec, &mut out);
    report.findings.extend(out);
    report.rules.extend(PRINT_RULES.iter().map(|rule| {
        let why = match *rule {
            "print.inkLimit" | "print.spots" => ink.clone(),
            _ => None,
        };
        RuleState {
            rule: (*rule).into(),
            state: if why.is_some() {
                "unavailable"
            } else {
                "checked"
            }
            .into(),
            why,
        }
    }));
}

/// A rectangle's `[top, left, bottom, right]`.
fn sides(r: Rect) -> [f32; 4] {
    [r.y, r.x, r.y + r.h, r.x + r.w]
}

pub(crate) fn address(id: &ElementId) -> Option<String> {
    let v = serde_json::to_value(id).ok()?;
    Some(format!("{}:{}", v["kind"].as_str()?, v["id"].as_str()?))
}

/// Whether `paint` leaves the paper as it is.
fn is_paper(paint: &Paint) -> bool {
    match paint {
        Paint::Solid(c) => c.a <= 0.0 || (c.r >= 0.999 && c.g >= 0.999 && c.b >= 0.999),
        Paint::Cmyk {
            c, m, y, k, spot, ..
        } => spot.is_none() && c + m + y + k <= 0.0,
        _ => false,
    }
}

/// Whether `list` draws what the separation cannot turn into ink: a
/// picture, a shading, a paint that is not in CMYK or a spot colour.
fn has_unmeasured_ink(list: &DisplayList) -> bool {
    use DisplayCommand as C;
    list.commands.iter().any(|cmd| match cmd {
        C::Image { .. } | C::MeshShade { .. } => true,
        C::FillPath { paint, .. }
        | C::FillPathBlend { paint, .. }
        | C::FillPathOverprint { paint, .. }
        | C::StrokePath { paint, .. }
        | C::StrokePathOverprint { paint, .. } => {
            !matches!(paint, Paint::Cmyk { .. }) && !is_paper(paint)
        }
        _ => false,
    })
}

/// What a command is to a printer.
#[derive(Clone, Copy, PartialEq)]
enum Art {
    Text,
    Picture,
    Shape,
    /// Its width, in points.
    Line(f32),
}

/// What `cmd` draws, `None` for what leaves no mark or has no edge of its
/// own (a shadow, a glow, the paper colour).
fn art(cmd: &DisplayCommand, list: &DisplayList) -> Option<Art> {
    use DisplayCommand as C;
    let (path, paint, width) = match cmd {
        C::FillPath { path_id, paint, .. }
        | C::FillPathBlend { path_id, paint, .. }
        | C::FillPathOverprint { path_id, paint, .. } => (path_id, paint, None),
        C::StrokePath {
            path_id,
            paint,
            stroke,
            ..
        }
        | C::StrokePathOverprint {
            path_id,
            paint,
            stroke,
            ..
        } => (path_id, paint, Some(stroke.width)),
        C::Image { .. } => return Some(Art::Picture),
        C::MeshShade { .. } => return Some(Art::Shape),
        _ => return None,
    };
    if is_paper(paint) {
        return None;
    }
    Some(match width {
        _ if list.paths.is_glyph(*path) => Art::Text,
        Some(w) => Art::Line(w),
        None => Art::Shape,
    })
}

/// The rules read off one page as drawn.
fn drawn(
    model: &CanvasModel,
    page: &BuiltPage,
    number: usize,
    spec: &PrintSpec,
    out: &mut Vec<Finding>,
) {
    let list = &page.list;
    let trim = [0.0, 0.0, page.height_pt, page.width_pt];
    // A side that runs along the next page of the spread is not trimmed.
    let trimmed = [
        true,
        page.joins.left.is_none(),
        true,
        page.joins.right.is_none(),
    ];
    // How far `e` reaches past the trim on `side`; negative inside.
    let past = |e: &[f32; 4], side: usize| {
        if side < 2 {
            trim[side] - e[side]
        } else {
            e[side] - trim[side]
        }
    };
    let item = |e: [f32; 4]| {
        model
            .item_drawing(&page.id, e)
            .as_ref()
            .and_then(address)
            .unwrap_or_default()
    };
    // By item: the sides its art stops short on.
    let mut short: BTreeMap<String, BTreeSet<usize>> = BTreeMap::new();
    // By item: how near its text or picture comes to the trim.
    let mut near: BTreeMap<(String, bool), f32> = BTreeMap::new();
    // By item: its thinnest line.
    let mut thin: BTreeMap<String, f32> = BTreeMap::new();
    let mut white = 0usize;
    for (cmd, extent) in list.commands.iter().zip(visible_extents(list)) {
        let Some(e) = extent.map(sides) else { continue };
        let on_page = e[0] < trim[2] - EDGE_PT
            && e[2] > EDGE_PT
            && e[1] < trim[3] - EDGE_PT
            && e[3] > EDGE_PT;
        if !on_page {
            continue;
        }
        if let DisplayCommand::FillPathOverprint { paint, .. }
        | DisplayCommand::StrokePathOverprint { paint, .. } = cmd
        {
            white += usize::from(is_paper(paint));
        }
        let Some(kind) = art(cmd, list) else { continue };
        if let Art::Line(w) = kind {
            if w > 0.0 && w + 1e-3 < spec.min_line_pt {
                let least = thin.entry(item(e)).or_insert(w);
                *least = least.min(w);
            }
        }
        for side in (0..4).filter(|s| trimmed[*s]) {
            let past = past(&e, side);
            if kind != Art::Text && past >= -EDGE_PT && past < spec.bleed_pt - EDGE_PT {
                short.entry(item(e)).or_default().insert(side);
            }
            let text = kind == Art::Text;
            let kept = match kind {
                Art::Text => past <= -spec.safety_pt + EDGE_PT,
                // A picture that reaches the trim is the bleed rule's.
                Art::Picture => past <= -spec.safety_pt + EDGE_PT || past >= -EDGE_PT,
                _ => true,
            };
            if !kept {
                let closest = near.entry((item(e), text)).or_insert(-past);
                *closest = closest.min(-past);
            }
        }
    }
    let mut push = |rule: &str, severity, message: String, item: String, detail| {
        let mut f = finding(rule, severity, message);
        f.page = Some(number);
        f.item = Some(item).filter(|i| !i.is_empty());
        f.detail = Some(detail);
        out.push(f);
    };
    for (item, on) in short {
        let on: Vec<&str> = on.into_iter().map(|s| SIDES[s]).collect();
        push(
            "print.bleedArt",
            FindingSeverity::Error,
            format!(
                "art reaches the trim and stops before the bleed's edge ({})",
                on.join(", ")
            ),
            item,
            json!({ "sides": on, "bleedPt": spec.bleed_pt }),
        );
    }
    for ((item, text), distance) in near {
        let what = if text { "text" } else { "a picture" };
        let distance = round2(distance);
        let message = if distance < 0.0 {
            format!("{what} is cut by the trim")
        } else {
            format!(
                "{what} is {distance} pt from the trim, inside the safety margin of {} pt",
                round2(spec.safety_pt)
            )
        };
        push(
            "print.safety",
            FindingSeverity::Warning,
            message,
            item,
            json!({ "text": text, "distancePt": distance, "safetyPt": spec.safety_pt }),
        );
    }
    // One finding a page: a drawing or a table is thin in all its lines.
    if let Some(width) = thin.values().copied().reduce(f32::min) {
        let (least, count) = (spec.min_line_pt, thin.len());
        let message = if count == 1 {
            format!("a line is {width} pt wide, thinner than {least} pt")
        } else {
            format!("{count} objects have lines thinner than {least} pt, down to {width} pt")
        };
        push(
            "print.lines",
            FindingSeverity::Warning,
            message,
            (thin.into_keys().next().filter(|_| count == 1)).unwrap_or_default(),
            json!({ "widthPt": width, "minPt": spec.min_line_pt, "count": count }),
        );
    }
    if white > 0 {
        push(
            "print.overprintWhite",
            FindingSeverity::Error,
            format!("{white} white object(s) overprint and vanish in print"),
            String::new(),
            json!({ "count": white }),
        );
    }
}

/// Every placed picture's resolution and colour space.
fn pictures(model: &CanvasModel, spec: &PrintSpec, out: &mut Vec<Finding>) {
    let mut unknown = 0;
    let mut rgb = Vec::new();
    for l in model.links() {
        if l.colorspace
            .as_deref()
            .is_some_and(|c| c.eq_ignore_ascii_case("rgb"))
        {
            rgb.push(l.uri.clone());
        }
        let Some(ppi) = l.effective_ppi else {
            unknown += 1;
            continue;
        };
        if ppi + 0.5 >= spec.min_ppi {
            continue;
        }
        let severity = if ppi + 0.5 < spec.error_ppi {
            FindingSeverity::Error
        } else {
            FindingSeverity::Warning
        };
        let mut f = finding(
            "print.ppi",
            severity,
            format!(
                "{} is {} ppi, below {} ppi",
                l.uri,
                ppi.round(),
                spec.min_ppi
            ),
        );
        // A link names its host's kind as the file does (`Rectangle`).
        let mut kind = l.host_kind.clone();
        if let Some(first) = kind.get_mut(..1) {
            first.make_ascii_lowercase();
        }
        f.item = Some(format!("{kind}:{}", l.host_self_id));
        f.subject = Some(l.uri.clone());
        f.detail = Some(json!({ "ppi": ppi.round(), "min": spec.min_ppi }));
        out.push(f);
    }
    if unknown > 0 {
        let mut f = finding(
            "print.ppi",
            FindingSeverity::Info,
            format!("{unknown} picture(s) have no measured resolution"),
        );
        f.detail = Some(json!({ "unknown": unknown, "min": spec.min_ppi }));
        out.push(f);
    }
    if !rgb.is_empty() {
        let mut f = finding(
            "print.rgb",
            FindingSeverity::Info,
            format!(
                "{} RGB picture(s) are converted to the output intent",
                rgb.len()
            ),
        );
        f.detail = Some(json!({ "pictures": rgb }));
        out.push(f);
    }
}

/// The ink on every page, and why it could not be measured when it could
/// not.
fn ink(model: &CanvasModel, spec: &PrintSpec, out: &mut Vec<Finding>) -> Option<String> {
    let rows = model.ink_coverage_over(spec.ink_limit_pct);
    if rows.is_empty() {
        return Some("this build does not separate pages into inks".into());
    }
    let mut spots: BTreeMap<String, usize> = BTreeMap::new();
    let mut unseen = Vec::new();
    for row in &rows {
        let page = row.page_index as usize + 1;
        if row.over_limit_pct >= OVER_LIMIT_PCT {
            let mut f = finding(
                "print.inkLimit",
                FindingSeverity::Warning,
                format!(
                    "{:.1} % of the page holds more than {} % ink, {:.0} % at most",
                    row.over_limit_pct, spec.ink_limit_pct, row.max_tac_pct
                ),
            );
            f.page = Some(page);
            f.detail = Some(json!({
                "areaPct": row.over_limit_pct,
                "maxPct": row.max_tac_pct,
                "limitPct": spec.ink_limit_pct,
            }));
            out.push(f);
        }
        if model
            .built()
            .pages
            .get(row.page_index as usize)
            .is_some_and(|p| has_unmeasured_ink(&p.list))
        {
            unseen.push(page);
        }
        for p in row.plates.iter().filter(|p| p.is_spot && p.area_pct > 0.0) {
            spots.entry(p.name.clone()).or_insert(page);
        }
    }
    if !unseen.is_empty() {
        let mut f = finding(
            "print.inkLimit",
            FindingSeverity::Info,
            format!(
                "the ink of pictures, gradients and RGB colour on {} page(s) is not measured",
                unseen.len()
            ),
        );
        f.detail = Some(json!({ "pages": unseen }));
        out.push(f);
    }
    if !spec.spot_colors {
        for (name, page) in spots {
            let mut f = finding(
                "print.spots",
                FindingSeverity::Warning,
                format!("the spot colour {name} makes a plate of its own"),
            );
            f.page = Some(page);
            f.subject = Some(name);
            out.push(f);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{preflight, PreflightOptions, Reports};
    use paged_canvas::CanvasOptions;
    use std::io::Write;

    /// A 400 pt square page with 3 mm of bleed, holding `items`.
    fn page(items: &str) -> CanvasModel {
        let mut buf = Vec::new();
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let pkg = "xmlns:idPkg=\"http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging\"";
        let spread = format!(
            r#"<idPkg:Spread {pkg} DOMVersion="13.1"><Spread Self="s1" PageCount="1">
<Page Self="p1" Name="1" GeometricBounds="0 0 400 400" ItemTransform="1 0 0 1 0 0"/>
{items}</Spread></idPkg:Spread>"#
        );
        let designmap = format!(
            r#"<Document DOMVersion="13.1" Self="d1" {pkg}>
<idPkg:Graphic src="Resources/Graphic.xml"/><idPkg:Preferences src="Resources/Preferences.xml"/>
<idPkg:Spread src="Spreads/Spread_s1.xml"/></Document>"#
        );
        let preferences = format!(
            r#"<idPkg:Preferences {pkg} DOMVersion="13.1"><DocumentPreference PageHeight="400"
PageWidth="400" DocumentBleedTopOffset="8.504" DocumentBleedBottomOffset="8.504"
DocumentBleedInsideOrLeftOffset="8.504" DocumentBleedOutsideOrRightOffset="8.504"/></idPkg:Preferences>"#
        );
        let graphic = format!(
            r#"<idPkg:Graphic {pkg} DOMVersion="13.1">
<Color Self="Color/k" Model="Process" Space="CMYK" ColorValue="0 0 0 100" Name="K"/>
<Color Self="Color/all" Model="Process" Space="CMYK" ColorValue="90 90 90 90" Name="All"/>
<Color Self="Color/Paper" Model="Process" Space="CMYK" ColorValue="0 0 0 0" Name="Paper"/>
<Color Self="Color/pms" Model="Spot" Space="CMYK" ColorValue="0 91 76 0" Name="House Red"/>
</idPkg:Graphic>"#
        );
        for (name, body) in [
            ("mimetype", "application/vnd.adobe.indesign-idml-package"),
            ("designmap.xml", &designmap),
            ("Resources/Graphic.xml", &graphic),
            ("Resources/Preferences.xml", &preferences),
            ("Spreads/Spread_s1.xml", &spread),
        ] {
            zip.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        CanvasModel::load("print", &buf, CanvasOptions::default()).expect("loads")
    }

    fn rect(id: &str, bounds: &str, attrs: &str) -> String {
        format!(
            r#"<Rectangle Self="{id}" GeometricBounds="{bounds}" StrokeWeight="0" ItemTransform="1 0 0 1 0 0" {attrs}/>"#
        )
    }

    /// The print findings but for the output intent, which a page with no
    /// profile always lacks: rule, item, severity.
    fn found(items: &str, spec: Option<PrintSpec>) -> Vec<(String, String, FindingSeverity)> {
        let m = page(items);
        let options = PreflightOptions {
            profile: Some("print".into()),
            print: spec,
            design: None,
        };
        let r = preflight(&m, &options, &Reports::of_model(&m)).expect("preflight");
        assert_eq!(r.profile, "print");
        assert!(r
            .findings
            .iter()
            .any(|f| f.rule == "print.outputIntent" && f.severity == FindingSeverity::Error));
        r.findings
            .into_iter()
            .filter(|f| f.rule.starts_with("print.") && f.rule != "print.outputIntent")
            .map(|f| (f.rule, f.item.unwrap_or_default(), f.severity))
            .collect()
    }

    fn one(
        rule: &str,
        item: &str,
        severity: FindingSeverity,
    ) -> Vec<(String, String, FindingSeverity)> {
        vec![(rule.into(), item.into(), severity)]
    }

    const FULL: &str = "-8.504 -8.504 408.504 408.504";

    #[test]
    fn a_page_made_for_print_has_no_finding() {
        let items = rect("bg", FULL, r#"FillColor="Color/k""#)
            + &rect("in", "50 50 100 100", r#"FillColor="Color/k""#);
        assert_eq!(found(&items, None), []);
    }

    /// The document's contract is its printer's specification; one given by
    /// hand wins over it.
    #[test]
    fn the_contract_says_what_the_printer_asks_for() {
        let mut m = page(&rect("in", "50 50 100 100", r#"FillColor="Color/k""#));
        let contract = json!({ "v": 1, "data": {
            "standard": "pdfx4",
            "bleedPt": 14,
            "outputIntent": { "required": true, "profile": "PSO Uncoated" },
            "minImagePpi": 120,
            "approval": { "status": "draft", "reviewers": [] },
        }});
        m.apply_mutation(&paged_canvas::Mutation::SetDocumentMetadata {
            key: crate::contract::CONTRACT_KEY.into(),
            value: Some(contract.to_string()),
            caller: None,
        })
        .expect("the contract label");
        let check = |print: Option<PrintSpec>| {
            let options = PreflightOptions {
                profile: Some("print".into()),
                print,
                design: None,
            };
            preflight(&m, &options, &Reports::of_model(&m)).expect("preflight")
        };
        let r = check(None);
        let spec = r.print.expect("the specification");
        assert_eq!(
            (spec.bleed_pt, spec.output_intent.as_str()),
            (14.0, "PSO Uncoated")
        );
        assert_eq!((spec.min_ppi, spec.error_ppi), (120.0, 120.0));
        assert!(r.findings.iter().any(|f| f.rule == "print.bleed"));
        let given = check(Some(PrintSpec::default()));
        assert!(!given.findings.iter().any(|f| f.rule == "print.bleed"));
    }

    #[test]
    fn art_that_stops_at_the_trim_is_named_with_its_sides() {
        let m = page(&rect("short", "0 0 50 400", r#"FillColor="Color/k""#));
        let options = PreflightOptions {
            profile: Some("print".into()),
            ..Default::default()
        };
        let r = preflight(&m, &options, &Reports::of_model(&m)).unwrap();
        let f = r
            .findings
            .iter()
            .find(|f| f.rule == "print.bleedArt")
            .expect("found");
        assert_eq!(f.item.as_deref(), Some("rectangle:short"));
        assert_eq!(f.page, Some(1));
        assert_eq!(
            f.detail.as_ref().unwrap()["sides"],
            json!(["top", "left", "right"])
        );
    }

    #[test]
    fn paper_coloured_art_needs_no_bleed_but_must_not_overprint() {
        let paper = rect("w", "0 0 50 400", r#"FillColor="Color/Paper""#);
        assert_eq!(found(&paper, None), []);
        let over = rect(
            "w",
            "60 60 90 90",
            r#"FillColor="Color/Paper" OverprintFill="true""#,
        );
        assert_eq!(
            found(&over, None),
            one("print.overprintWhite", "", FindingSeverity::Error)
        );
    }

    #[test]
    fn ink_lines_and_spots_are_held_to_the_specification() {
        let all = rect("a", "50 50 250 250", r#"FillColor="Color/all""#);
        assert_eq!(
            found(&all, None),
            one("print.inkLimit", "", FindingSeverity::Warning)
        );
        let newsprint = PrintSpec {
            ink_limit_pct: 400.0,
            ..PrintSpec::default()
        };
        assert_eq!(found(&all, Some(newsprint)), []);

        let hairline = r#"<Rectangle Self="h" GeometricBounds="50 50 90 90" StrokeColor="Color/k"
StrokeWeight="0.1" ItemTransform="1 0 0 1 0 0"/>"#;
        assert_eq!(
            found(hairline, None),
            one("print.lines", "rectangle:h", FindingSeverity::Warning)
        );

        // Many on a page are one finding, which names none of them.
        let other = hairline.replace(r#""h""#, r#""h2""#);
        let other = other.replace("50 50 90 90", "150 150 190 190");
        let two = format!("{hairline}{other}");
        assert_eq!(
            found(&two, None),
            one("print.lines", "", FindingSeverity::Warning)
        );

        let spot = rect("s", "50 50 90 90", r#"FillColor="Color/pms""#);
        assert_eq!(
            found(&spot, None),
            one("print.spots", "", FindingSeverity::Warning)
        );
        let five_colours = PrintSpec {
            spot_colors: true,
            ..PrintSpec::default()
        };
        assert_eq!(found(&spot, Some(five_colours)), []);
    }

    #[test]
    fn a_font_whose_licence_forbids_embedding_is_named() {
        let mut face = std::fs::read(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
        )
        .expect("the font");
        let found = |face: &[u8]| {
            let entry = paged_canvas::FontEntry {
                family: "Inter".into(),
                style: None,
                bytes: face.to_vec().into(),
            };
            let mut m = CanvasModel::load(
                "licence",
                &paged_canvas::blank::blank_idml(400.0, 400.0),
                CanvasOptions {
                    font_registry: vec![entry],
                    ..CanvasOptions::default()
                },
            )
            .expect("loads");
            let page_id = m.page_ids().next().expect("a page").clone();
            m.apply_mutation(&paged_canvas::Mutation::InsertTextFrame {
                page_id,
                bounds: (100.0, 50.0, 200.0, 250.0),
            })
            .expect("a frame");
            let story_id = m.scene().spreads[0].spread.text_frames[0]
                .parent_story
                .clone()
                .expect("a story");
            m.apply_mutation(&paged_canvas::Mutation::InsertText {
                story_id: story_id.clone(),
                offset: 0,
                text: "Hello".into(),
                cell: None,
            })
            .expect("text");
            m.apply_mutation(&paged_canvas::Mutation::SetElementProperty {
                element_id: ElementId::StoryRange {
                    story_id,
                    start: 0,
                    end: 5,
                    cell: None,
                    paragraph: None,
                },
                path: paged_mutate::PropertyPath::CharacterFontFamily,
                value: paged_mutate::Value::Text("Inter".into()),
            })
            .expect("the font");
            let options = PreflightOptions {
                profile: Some("print".into()),
                ..Default::default()
            };
            let r = preflight(&m, &options, &Reports::of_model(&m)).unwrap();
            r.findings
                .iter()
                .filter(|f| f.rule == "print.fontEmbedding")
                .map(|f| f.subject.clone().unwrap_or_default())
                .collect::<Vec<_>>()
        };
        assert_eq!(found(&face), Vec::<String>::new());
        // OS/2 `fsType` 2: restricted licence embedding.
        let tables = u16::from_be_bytes([face[4], face[5]]) as usize;
        let os2 = (0..tables)
            .map(|i| 12 + 16 * i)
            .find(|&r| &face[r..r + 4] == b"OS/2")
            .map(|r| u32::from_be_bytes(face[r + 8..r + 12].try_into().unwrap()) as usize)
            .expect("an OS/2 table");
        face[os2 + 8..os2 + 10].copy_from_slice(&2u16.to_be_bytes());
        assert_eq!(found(&face), ["Inter"]);
    }

    #[test]
    fn text_keeps_clear_of_the_trim() {
        let inter = std::fs::read(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf"),
        )
        .expect("the font");
        let near = |x: f32| {
            let mut m = CanvasModel::load(
                "text",
                &paged_canvas::blank::blank_idml(400.0, 400.0),
                CanvasOptions {
                    fonts: vec![inter.clone()],
                    ..CanvasOptions::default()
                },
            )
            .expect("loads");
            let page_id = m.page_ids().next().expect("a page").clone();
            let made = m
                .apply_mutation(&paged_canvas::Mutation::InsertTextFrame {
                    page_id,
                    bounds: (100.0, x, 200.0, x + 200.0),
                })
                .expect("a frame");
            let frame = address(&made.created_id.expect("an id")).expect("an address");
            let story_id = m.scene().spreads[0].spread.text_frames[0]
                .parent_story
                .clone()
                .expect("a story");
            m.apply_mutation(&paged_canvas::Mutation::InsertText {
                story_id,
                offset: 0,
                text: "Hello".into(),
                cell: None,
            })
            .expect("text");
            let options = PreflightOptions {
                profile: Some("print".into()),
                ..Default::default()
            };
            let r = preflight(&m, &options, &Reports::of_model(&m)).unwrap();
            let items: Vec<_> = r
                .findings
                .iter()
                .filter(|f| f.rule == "print.safety")
                .map(|f| (f.item.clone().unwrap_or_default(), f.message.clone()))
                .collect();
            (frame, items)
        };
        assert_eq!(near(30.0).1, []);
        let (frame, items) = near(3.0);
        assert_eq!(items.len(), 1, "{items:?}");
        assert_eq!(items[0].0, frame);
        assert!(items[0].1.contains("safety margin"), "{items:?}");
        assert!(near(-4.0).1[0].1.contains("cut by the trim"));
    }

    /// A profile given for the document's own keeps the document's name for
    /// it; the rule reads the profile.
    #[test]
    fn the_output_intent_is_the_profile_in_use() {
        use paged_test_resources::{skip, Resource};
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../corpus/profiles/default_cmyk.icc");
        let Ok(mut icc) = std::fs::read(&path) else {
            skip!(Resource::Icc, "no CMYK profile (scripts/fetch-profiles.sh)");
        };
        // The press profile the repository can fetch, under the name of the
        // printer's.
        let (own, name) = (b"Artifex CMYK SWOP Profile\0", b"PSO Coated v3\0");
        let at = icc
            .windows(own.len())
            .position(|w| w == own)
            .expect("the profile's description");
        icc[at..at + own.len()].fill(0);
        icc[at..at + name.len()].copy_from_slice(name);
        let m = CanvasModel::load(
            "intent",
            &paged_canvas::blank::blank_idml(400.0, 400.0),
            CanvasOptions {
                cmyk_icc_profile: Some(icc),
                ..CanvasOptions::default()
            },
        )
        .expect("loads");
        let intents = |want: &str| {
            let options = PreflightOptions {
                profile: None,
                print: Some(PrintSpec {
                    output_intent: want.into(),
                    ..PrintSpec::default()
                }),
                design: None,
            };
            let r = preflight(&m, &options, &Reports::of_model(&m)).unwrap();
            r.findings
                .iter()
                .filter(|f| f.rule == "print.outputIntent")
                .count()
        };
        assert_eq!(intents("PSO Coated v3"), 0);
        assert_eq!(intents("FOGRA51"), 0);
        assert_eq!(intents("FOGRA39"), 1);
    }

    #[test]
    fn a_specification_is_the_print_profiles_alone() {
        let m = page("");
        let run = |profile: Option<&str>| {
            preflight(
                &m,
                &PreflightOptions {
                    profile: profile.map(Into::into),
                    print: Some(PrintSpec::default()),
                    design: None,
                },
                &Reports::of_model(&m),
            )
        };
        assert_eq!(run(None).unwrap().profile, "print");
        assert!(run(Some("basic")).is_err());
    }
}
