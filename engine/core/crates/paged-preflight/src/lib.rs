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

//! # paged-preflight — a document checked before it goes out (engine ADR 1352)
//!
//! [`preflight`] checks a document against a profile of rules and answers
//! one report, the same JSON on every surface: `paged preflight`, a script's
//! `doc.preflight()`, `paged serve` and the InDesign adapter's preflight
//! processes.
//!
//! paged's profile, `basic`, holds InDesign's [Basic] checks — a link that
//! is missing or modified, a font that is missing, text that is overset, a
//! variable that cannot be resolved — and what paged's own PDF preflight
//! reports from the engine's build: a picture it cannot decode or render, a
//! footnote that does not fit, a picture drawn from its preview, and a
//! template's findings. A rule paged cannot check on a document says so in
//! the report's `rules` (`unavailable`, with why), never passes silently.
//!
//! The link and font checks read the reports every surface answers
//! ([`Reports`]): a host's link report, which resolves each link on disk and
//! knows a modified file (`outOfDate`), and its missing-font report (engine
//! ADRs 1330, 1331) — [`on_host`] — or, in a script inside one document,
//! the same reports read off the model ([`Reports::of_model`]), where a
//! modified link cannot be known. The other checks read the build's render
//! diagnostics.

use std::collections::{BTreeMap, BTreeSet};

use paged_canvas::channel::LinkSummary;
use paged_canvas::CanvasModel;
use paged_host_api::reports::{model_fonts, model_links};
use paged_host_api::{
    DocHandle, DocumentFont, DocumentHost, FontStatus, HostError, HostErrorKind, LinkInfo,
    LinkStatus,
};
use paged_renderer::{DiagnosticCode, Severity};
use serde::{Deserialize, Serialize};

pub use paged_host_api::{DesignSpec, PreflightOptions, PrintSpec, SignOffOptions};

pub mod contract;
pub mod data;
pub mod design;
pub mod print;
pub mod sign_off;

/// The profiles paged offers, by name.
pub const PROFILES: &[(&str, &str)] = &[
    (
        "basic",
        "InDesign's [Basic] checks (missing and modified links, missing fonts, overset text, \
         unresolved variables), pictures too coarse to print, and the engine's own render \
         findings and a template's findings",
    ),
    (
        "contract",
        "basic, and the document's publication contract (editor ADR 1236, engine ADR 1384): \
         page size, bleed, output intent, RGB pictures, fonts, resolution, complete data, approval",
    ),
    (
        "print",
        "basic, and what a printer asks for (PrintSpec; by default the bleed, output intent and \
         resolution of the publication contract, else sheet-fed offset on coated paper): output intent, bleed and art that fills it, safety margin, resolution, ink \
         limit, thin lines, spot and RGB colour, overprinting white",
    ),
    (
        "design",
        "basic, and how the document keeps to its own design and reads (DesignSpec): its design \
         constraints, text below a size, text too faint on its frame, text that departs from its \
         style's size, pictures without an alternative text",
    ),
];

/// What the link and font checks read: the document's link report and its
/// missing-font report.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Reports {
    pub links: Vec<LinkInfo>,
    pub fonts: Vec<DocumentFont>,
    /// The links were resolved on disk (a host's report): only then is a
    /// modified link known.
    pub links_on_disk: bool,
}

impl Reports {
    /// The reports read off the model alone: a script inside one document.
    pub fn of_model(model: &CanvasModel) -> Reports {
        Reports {
            links: model_links(model),
            fonts: model_fonts(model),
            links_on_disk: false,
        }
    }

    /// The host's reports of document `doc`. A host that reports neither
    /// (`unsupported`) answers the model's.
    pub fn of_host<H: DocumentHost + ?Sized>(
        host: &mut H,
        doc: DocHandle,
    ) -> Result<Reports, HostError> {
        let unsupported = |e: &HostError| e.kind == HostErrorKind::Unsupported;
        let (links, links_on_disk) = match host.links(doc) {
            Ok(links) => (links, true),
            Err(e) if unsupported(&e) => (model_links(host.model(doc)?), false),
            Err(e) => return Err(e),
        };
        let fonts = match host.document_fonts(doc) {
            Ok(fonts) => fonts,
            Err(e) if unsupported(&e) => model_fonts(host.model(doc)?),
            Err(e) => return Err(e),
        };
        Ok(Reports {
            links,
            fonts,
            links_on_disk,
        })
    }
}

/// Preflight document `doc` of `host` with `options`, on the host's link
/// and font reports: what every surface with a host runs (`paged
/// preflight`, a script's `doc.preflight()`, `paged serve`).
pub fn on_host<H: DocumentHost + ?Sized>(
    host: &mut H,
    doc: DocHandle,
    options: &PreflightOptions,
) -> Result<PreflightReport, HostError> {
    let invalid = |e: String| HostError::new(HostErrorKind::Invalid, e);
    profile_of(options).map_err(invalid)?;
    host.show_module_content(doc)?;
    let reports = Reports::of_host(host, doc)?;
    preflight(host.model(doc)?, options, &reports).map_err(invalid)
}

/// Sign the publication contract of the document `doc` names off, on
/// `host`'s links, fonts and clock (engine ADR 1388): its approval is
/// written to the document, one undo step, unless something stands in the
/// way. Answers [`sign_off::sign_off`]'s report.
pub fn sign_off_on_host<H: DocumentHost + ?Sized>(
    host: &mut H,
    doc: DocHandle,
    options: &SignOffOptions,
) -> Result<serde_json::Value, HostError> {
    let invalid = |e: String| HostError::new(HostErrorKind::Invalid, e);
    host.show_module_content(doc)?;
    let reports = Reports::of_host(host, doc)?;
    let now = host.unix_ms() as i64;
    sign_off::sign(host.model(doc)?, options, &reports, Some(now)).map_err(invalid)
}

/// How bad a finding is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FindingSeverity {
    /// Worth knowing, nothing to fix (a contract not approved yet).
    Info,
    Warning,
    Error,
}

/// One problem found.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    /// The rule that found it (`links.missing`, `text.overset`, …).
    pub rule: String,
    pub severity: FindingSeverity,
    pub message: String,
    /// The page item it is about (`rectangle:u12`), when one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    /// The story it is about, when one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub story: Option<String>,
    /// The 1-based page it is on, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<usize>,
    /// A link's URI, a font's name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subject: Option<String>,
    /// The data it is about, when a data run found it (engine ADR 1384):
    /// the binding, its query, the record and the record's key.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context: Option<FindingContext>,
    /// The values its message is made of, by name (editor ADR 1244), for a
    /// surface that words the finding in its own language: a contract
    /// finding's pages, sizes, profiles, fonts and resolutions.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<serde_json::Value>,
    /// What an exception names this finding by ([`Finding::identity`]),
    /// under the `contract` profile (engine ADR 1519).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    /// The contract's exception that lets it pass: it is information then.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exception: Option<FindingException>,
}

impl Finding {
    /// The finding by its rule and what it measured, in no language: the
    /// same finding has the same identity on every surface, and one whose
    /// facts have changed since has another.
    pub fn identity(&self) -> String {
        let facts = serde_json::json!([
            self.item,
            self.story,
            self.subject,
            self.detail,
            self.context
                .as_ref()
                .map(|c| (&c.binding, &c.query, &c.key)),
        ]);
        let hash = paged_pixel::fnv1a_64(facts.to_string().as_bytes());
        format!("{}:{hash:016x}", self.rule)
    }
}

/// Who let a finding pass, and why.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FindingException {
    pub by: String,
    pub reason: String,
}

/// What a data finding is about.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FindingContext {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub binding: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub query: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub record: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
}

/// What a rule did on this document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleState {
    pub rule: String,
    /// `checked`, or `unavailable` (with `why`).
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
}

/// The report.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreflightReport {
    pub profile: String,
    /// No error found.
    pub ok: bool,
    pub errors: usize,
    pub warnings: usize,
    pub findings: Vec<Finding>,
    pub rules: Vec<RuleState>,
    /// What the `print` profile held the document to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub print: Option<PrintSpec>,
    /// What the `design` profile held its text to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub design: Option<DesignSpec>,
}

/// The rules of `basic`, in report order.
const RULES: &[&str] = &[
    "links.missing",
    "links.modified",
    "fonts.missing",
    "text.overset",
    "variables.unresolved",
    "images.undecodable",
    "images.unrenderable",
    "images.preview",
    "images.resolution",
    "footnotes.overflow",
    "template",
];

/// The profile `options` name, or why there is none.
fn profile_of(options: &PreflightOptions) -> Result<&str, String> {
    // A specification is for one profile, and names it.
    let given = [
        (options.print.is_some(), "print"),
        (options.design.is_some(), "design"),
    ];
    let mut given = given.iter().filter(|(is, _)| *is).map(|(_, name)| *name);
    let profile = match (options.profile.as_deref(), given.next()) {
        (_, Some(_)) if given.next().is_some() => {
            return Err("a print and a design specification are for two profiles".into())
        }
        (Some(p), Some(name)) if p != name => {
            return Err(format!(
                "a {name} specification is for the {name} profile, not {p:?}"
            ))
        }
        (Some(p), _) => p,
        (None, name) => name.unwrap_or("basic"),
    };
    if PROFILES.iter().any(|(name, _)| *name == profile) {
        return Ok(profile);
    }
    Err(format!(
        "no preflight profile {profile:?}: {}",
        PROFILES
            .iter()
            .map(|(n, _)| *n)
            .collect::<Vec<_>>()
            .join(", ")
    ))
}

/// Preflight `model` with `options`, its links and fonts as `reports` say.
/// An unknown profile is refused.
pub fn preflight(
    model: &CanvasModel,
    options: &PreflightOptions,
    reports: &Reports,
) -> Result<PreflightReport, String> {
    preflight_with_data(model, options, reports, None)
}

/// [`preflight`], with the errors a data run found (`None`: none was made),
/// which the contract's complete data is judged by.
pub(crate) fn preflight_with_data(
    model: &CanvasModel,
    options: &PreflightOptions,
    reports: &Reports,
    data_errors: Option<usize>,
) -> Result<PreflightReport, String> {
    let profile = profile_of(options)?;
    let pages: Vec<String> = model.built().pages.iter().map(|p| p.id.0.clone()).collect();
    let page_of_index = |i: Option<usize>| i.filter(|i| *i < pages.len()).map(|i| i + 1);
    let mut findings = Vec::new();
    let mut rules: Vec<RuleState> = RULES
        .iter()
        .map(|r| RuleState {
            rule: r.to_string(),
            state: "checked".into(),
            why: None,
        })
        .collect();
    let mut unavailable = |rule: &str, why: &str| {
        if let Some(r) = rules.iter_mut().find(|r| r.rule == rule) {
            r.state = "unavailable".into();
            r.why = Some(why.into());
        }
    };
    if !reports.links_on_disk {
        unavailable(
            "links.modified",
            "a modified link is known to a host that reads links from disk (the command \
             line, a server); inside one document links are checked for presence only",
        );
    }
    unavailable(
        "variables.unresolved",
        "paged sets no caption or metadata variables a link could leave unresolved",
    );

    // Links, as the link report has them: one finding per missing or
    // modified link, on the page the build drew its frame.
    let diags = &model.built().diagnostics.items;
    let drawn_on: BTreeMap<&str, usize> = diags
        .iter()
        .filter_map(|d| Some((d.frame_id.as_deref()?, page_of_index(d.page_index)?)))
        .collect();
    let mut linked_frames = BTreeSet::new();
    for l in &reports.links {
        let frame = l.id.split_once(':').map_or(l.id.as_str(), |(_, f)| f);
        linked_frames.insert(frame.to_string());
        let (rule, what) = match l.status {
            LinkStatus::Missing => ("links.missing", "is missing"),
            LinkStatus::OutOfDate => ("links.modified", "was modified since it was placed"),
            LinkStatus::Normal | LinkStatus::Embedded => continue,
        };
        findings.push(Finding {
            rule: rule.into(),
            severity: FindingSeverity::Error,
            message: format!("the linked file {} {what}", l.uri),
            item: Some(l.id.clone()),
            story: None,
            page: drawn_on.get(frame).copied(),
            subject: Some(l.uri.clone()),
            context: None,
            detail: None,
            key: None,
            exception: None,
        });
    }
    // Fonts, as the missing-font report has them: a face of the family in
    // the asked style that no font source serves, the text set in another
    // face (`substituted`) or not at all (`missing`).
    for f in &reports.fonts {
        let message = match f.status {
            FontStatus::Installed => continue,
            FontStatus::Substituted => format!(
                "the font {} {} is missing: {} sets its text",
                f.family,
                f.style,
                f.postscript_name.as_deref().unwrap_or("another face")
            ),
            FontStatus::Missing if f.family.is_empty() => {
                "text that names no font is not drawn: no fallback face serves it".to_string()
            }
            FontStatus::Missing => format!(
                "the font {} {} is missing: its text is not drawn",
                f.family, f.style
            ),
        };
        findings.push(Finding {
            rule: "fonts.missing".into(),
            severity: FindingSeverity::Error,
            message,
            item: None,
            story: None,
            page: None,
            subject: Some(f.family.clone()),
            context: None,
            detail: None,
            key: None,
            exception: None,
        });
    }
    // The build's findings.
    let mut overset_stories = BTreeSet::new();
    for d in diags {
        let (rule, severity) = match d.code {
            DiagnosticCode::OversetTextDropped => {
                // One finding per story (a story's cells count with it).
                let key = d.story_id.clone().unwrap_or_default();
                if !overset_stories.insert(key) {
                    continue;
                }
                ("text.overset", FindingSeverity::Error)
            }
            DiagnosticCode::ImageLinkMissing => {
                // Reported with the links, unless the link report did not
                // list the frame.
                if d.frame_id
                    .as_ref()
                    .is_some_and(|f| linked_frames.contains(f))
                {
                    continue;
                }
                ("links.missing", FindingSeverity::Error)
            }
            DiagnosticCode::ImageDecodeFailed => ("images.undecodable", FindingSeverity::Error),
            DiagnosticCode::ImageContentUnrenderable => {
                ("images.unrenderable", FindingSeverity::Warning)
            }
            DiagnosticCode::ImageDrawnFromPreview => ("images.preview", FindingSeverity::Warning),
            DiagnosticCode::FootnoteOverflow => ("footnotes.overflow", FindingSeverity::Warning),
            // Reported by the font report (a substitution of a face the
            // document never names is a scene layer's, not the document's).
            DiagnosticCode::FontSubstituted
            | DiagnosticCode::ImageClippingPathDeferred
            | DiagnosticCode::SectionNumberingFallback => continue,
        };
        let severity = match d.severity {
            Severity::Error => FindingSeverity::Error,
            _ => severity,
        };
        findings.push(Finding {
            rule: rule.into(),
            severity,
            message: d.message.clone(),
            item: d.frame_id.as_ref().map(|f| format!("frame:{f}")),
            story: d.story_id.clone(),
            page: page_of_index(d.page_index),
            subject: d.uri.clone(),
            context: None,
            detail: None,
            key: None,
            exception: None,
        });
    }
    // Pictures too coarse for the size they are placed at (engine ADR 1533),
    // unless the profile holds them to a resolution of its own.
    let own_resolution = profile == "print"
        || profile == "contract"
            && matches!(contract::contract_of(model), Ok(Some(c)) if c.min_image_ppi.is_some());
    if own_resolution {
        unavailable(
            "images.resolution",
            "this profile holds pictures to a resolution of its own",
        );
    } else {
        for l in model.links() {
            if let (Some(ppi), Some(min)) = (l.effective_ppi, l.below_ppi) {
                let mut f = coarse_picture("images.resolution", &l, ppi, min);
                f.page = drawn_on.get(l.host_self_id.as_str()).copied();
                findings.push(f);
            }
        }
    }
    // A template's own findings (engine ADR 1001).
    for t in paged_template::preflight(model.scene()) {
        findings.push(Finding {
            rule: "template".into(),
            severity: match t.severity {
                paged_template::FindingSeverity::Error => FindingSeverity::Error,
                paged_template::FindingSeverity::Warning => FindingSeverity::Warning,
            },
            message: t.message,
            item: t.item.map(|i| format!("frame:{i}")),
            story: None,
            page: None,
            subject: t.field,
            context: None,
            detail: None,
            key: None,
            exception: None,
        });
    }
    // Errors first, then by rule as the profile lists them, then by page.
    let order = |r: &str| RULES.iter().position(|x| *x == r).unwrap_or(RULES.len());
    findings.sort_by(|a, b| {
        b.severity
            .cmp(&a.severity)
            .then(order(&a.rule).cmp(&order(&b.rule)))
            .then(a.page.cmp(&b.page))
    });
    let mut report = PreflightReport {
        profile: profile.to_string(),
        ok: true,
        errors: 0,
        warnings: 0,
        findings,
        rules,
        print: None,
        design: None,
    };
    if profile == "contract" {
        contract::add_contract(&mut report, model, reports, data_errors);
    }
    if profile == "print" {
        let spec = options
            .print
            .clone()
            .unwrap_or_else(|| print::spec_of(model));
        print::add_print(&mut report, model, &spec);
        report.print = Some(spec);
    }
    if profile == "design" {
        let spec = options.design.clone().unwrap_or_default();
        design::add_design(&mut report, model, &spec);
        report.design = Some(spec);
    }
    report.recount();
    Ok(report)
}

/// A picture whose resolution at the size it is placed, `ppi`, is below
/// `min`.
pub(crate) fn coarse_picture(rule: &str, link: &LinkSummary, ppi: f32, min: f32) -> Finding {
    let mut f = contract::finding(
        rule,
        FindingSeverity::Warning,
        format!("{} is {} ppi, below {min} ppi", link.uri, ppi.round()),
    );
    // A link names its host's kind as the file does (`Rectangle`).
    let mut kind = link.host_kind.clone();
    if let Some(first) = kind.get_mut(..1) {
        first.make_ascii_lowercase();
    }
    f.item = Some(format!("{kind}:{}", link.host_self_id));
    f.subject = Some(link.uri.clone());
    f.detail = Some(serde_json::json!({ "ppi": ppi.round(), "min": min }));
    f
}

impl PreflightReport {
    /// Count the errors and warnings again, and whether it is ok.
    pub fn recount(&mut self) {
        let count = |s| self.findings.iter().filter(|f| f.severity == s).count();
        self.errors = count(FindingSeverity::Error);
        self.warnings = count(FindingSeverity::Warning);
        self.ok = self.errors == 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use paged_canvas::CanvasOptions;

    fn load(sample: &str) -> CanvasModel {
        let s = paged_gen::samples::build(sample).expect("a sample");
        let bytes = paged_gen::write_idml(&s).expect("writes");
        CanvasModel::load(sample, &bytes, CanvasOptions::default()).expect("loads")
    }

    fn in_document(m: &CanvasModel) -> PreflightReport {
        preflight(m, &PreflightOptions::default(), &Reports::of_model(m)).unwrap()
    }

    #[test]
    fn an_unknown_profile_is_refused_and_basic_is_the_default() {
        let m = load("text");
        assert!(preflight(
            &m,
            &PreflightOptions {
                profile: Some("press".into()),
                ..Default::default()
            },
            &Reports::of_model(&m)
        )
        .unwrap_err()
        .contains("basic"));
        let r = in_document(&m);
        assert_eq!(r.profile, "basic");
        assert_eq!(r.rules.len(), RULES.len());
        // Inside one document a modified link cannot be known.
        assert!(r
            .rules
            .iter()
            .any(|x| x.rule == "links.modified" && x.state == "unavailable"));
    }

    #[test]
    fn a_picture_is_judged_at_the_size_it_is_placed() {
        let m = load("images");
        let rule = |m: &CanvasModel, profile: &str| {
            let options = PreflightOptions {
                profile: Some(profile.into()),
                ..Default::default()
            };
            let r = preflight(m, &options, &Reports::of_model(m)).unwrap();
            let found = r
                .findings
                .into_iter()
                .filter(|f| f.rule == "images.resolution");
            (found.collect::<Vec<_>>(), r.rules)
        };
        let of_links = |m: &CanvasModel| -> Vec<String> {
            let coarse = m.links().into_iter().filter(|l| l.below_ppi.is_some());
            coarse.map(|l| l.uri).collect()
        };
        let (found, _) = rule(&m, "basic");
        let subjects =
            |f: &[Finding]| -> Vec<String> { f.iter().filter_map(|f| f.subject.clone()).collect() };
        assert_eq!(subjects(&found), of_links(&m));
        assert!(!found.is_empty(), "the sample has a coarse picture");
        // The print profile has its own floor.
        let (found, rules) = rule(&m, "print");
        assert!(found.is_empty());
        assert!(rules
            .iter()
            .any(|r| r.rule == "images.resolution" && r.state == "unavailable"));
    }

    #[test]
    fn a_document_with_no_font_has_its_families_missing() {
        // Loaded with no font registered: every family the text names is
        // substituted, an error of the profile.
        let r = in_document(&load("text"));
        assert!(!r.ok);
        assert!(r.findings.iter().any(|f| f.rule == "fonts.missing"));
        assert_eq!(r.errors + r.warnings, r.findings.len());
    }

    #[test]
    fn the_host_reports_are_what_the_link_and_font_rules_find() {
        let m = load("text");
        let link = |id: &str, status| LinkInfo {
            id: id.into(),
            name: "a.jpg".into(),
            uri: format!("file:/links/{id}.jpg"),
            path: None,
            status,
            size: None,
            modified: None,
            format: "JPEG".into(),
            drawn: true,
        };
        let font = |family: &str, status| DocumentFont {
            family: family.into(),
            style: "Bold".into(),
            status,
            origin: None,
            path: None,
            postscript_name: None,
            runs: 1,
        };
        let reports = Reports {
            links: vec![
                link("rectangle:u1", LinkStatus::Normal),
                link("rectangle:u2", LinkStatus::OutOfDate),
                link("rectangle:u3", LinkStatus::Missing),
                link("rectangle:u4", LinkStatus::Embedded),
            ],
            fonts: vec![
                font("Served", FontStatus::Installed),
                font("Elsewhere", FontStatus::Substituted),
                font("Nowhere", FontStatus::Missing),
            ],
            links_on_disk: true,
        };
        let r = preflight(&m, &PreflightOptions::default(), &reports).unwrap();
        let found = |rule: &str| {
            r.findings
                .iter()
                .filter(|f| f.rule == rule)
                .map(|f| f.item.clone().or(f.subject.clone()).unwrap_or_default())
                .collect::<Vec<_>>()
        };
        assert_eq!(found("links.missing"), ["rectangle:u3"]);
        assert_eq!(found("links.modified"), ["rectangle:u2"]);
        assert_eq!(found("fonts.missing"), ["Elsewhere", "Nowhere"]);
        // A host reads links from disk: the modified-link rule is checked.
        assert!(r
            .rules
            .iter()
            .any(|x| x.rule == "links.modified" && x.state == "checked"));
    }
}
