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
//! Everything is read off the model as the engine built it: the links and
//! fonts collections and the build's render diagnostics.

use std::collections::BTreeSet;

use paged_canvas::CanvasModel;
use paged_renderer::{DiagnosticCode, Severity};
use serde::{Deserialize, Serialize};

/// The profiles paged offers, by name.
pub const PROFILES: &[(&str, &str)] = &[(
    "basic",
    "InDesign's [Basic] checks (missing and modified links, missing fonts, overset text, \
     unresolved variables) and the engine's own render findings and a template's findings",
)];

/// How to preflight; every field has a default.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct PreflightOptions {
    /// The profile's name (default `basic`).
    pub profile: Option<String>,
}

/// How bad a finding is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FindingSeverity {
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
    "footnotes.overflow",
    "template",
];

/// Preflight `model` with `options`. An unknown profile is refused.
pub fn preflight(
    model: &CanvasModel,
    options: &PreflightOptions,
) -> Result<PreflightReport, String> {
    let profile = options.profile.as_deref().unwrap_or("basic");
    if !PROFILES.iter().any(|(name, _)| *name == profile) {
        return Err(format!(
            "no preflight profile {profile:?}: {}",
            PROFILES
                .iter()
                .map(|(n, _)| *n)
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }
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
    unavailable(
        "links.modified",
        "a link's file is compared with what the document recorded by the host that reads \
         links from disk; this document's links are checked for presence only",
    );
    unavailable(
        "variables.unresolved",
        "paged sets no caption or metadata variables a link could leave unresolved",
    );

    // Links: one finding per frame whose picture the build could not
    // resolve, with the page the build drew it on.
    let diags = &model.built().diagnostics.items;
    let mut missing_frames = BTreeSet::new();
    for l in model.links().into_iter().filter(|l| l.status == "missing") {
        let page = diags
            .iter()
            .find(|d| {
                d.code == DiagnosticCode::ImageLinkMissing
                    && d.frame_id.as_deref() == Some(l.host_self_id.as_str())
            })
            .and_then(|d| page_of_index(d.page_index));
        missing_frames.insert(l.host_self_id.clone());
        findings.push(Finding {
            rule: "links.missing".into(),
            severity: FindingSeverity::Error,
            message: format!("the linked file {} is missing", l.uri),
            item: Some(format!("{}:{}", lower_first(&l.host_kind), l.host_self_id)),
            story: None,
            page,
            subject: Some(l.uri.clone()),
        });
    }
    // Fonts: a family the document sets in that no registered face serves.
    for f in model.fonts().into_iter().filter(|f| f.is_missing) {
        findings.push(Finding {
            rule: "fonts.missing".into(),
            severity: FindingSeverity::Error,
            message: format!("the font {} is missing", f.family),
            item: None,
            story: None,
            page: None,
            subject: Some(f.family.clone()),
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
                // Reported with the links, unless the links collection did
                // not list the frame.
                if d.frame_id
                    .as_ref()
                    .is_some_and(|f| missing_frames.contains(f))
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
            // Reported by the fonts collection (a substitution of a face the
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
        });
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
    let errors = findings
        .iter()
        .filter(|f| f.severity == FindingSeverity::Error)
        .count();
    Ok(PreflightReport {
        profile: profile.to_string(),
        ok: errors == 0,
        errors,
        warnings: findings.len() - errors,
        findings,
        rules,
    })
}

fn lower_first(kind: &str) -> String {
    let mut c = kind.chars();
    match c.next() {
        Some(f) => f.to_lowercase().chain(c).collect(),
        None => String::new(),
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

    #[test]
    fn an_unknown_profile_is_refused_and_basic_is_the_default() {
        let m = load("text");
        assert!(preflight(
            &m,
            &PreflightOptions {
                profile: Some("press".into())
            }
        )
        .unwrap_err()
        .contains("basic"));
        let r = preflight(&m, &PreflightOptions::default()).unwrap();
        assert_eq!(r.profile, "basic");
        assert_eq!(r.rules.len(), RULES.len());
        assert!(r
            .rules
            .iter()
            .any(|x| x.rule == "links.modified" && x.state == "unavailable"));
    }

    #[test]
    fn a_document_with_no_font_has_its_families_missing() {
        // Loaded with no font registered: every family the text names is
        // missing, an error of the profile.
        let r = preflight(&load("text"), &PreflightOptions::default()).unwrap();
        assert!(!r.ok);
        assert!(r.findings.iter().any(|f| f.rule == "fonts.missing"));
        assert_eq!(r.errors + r.warnings, r.findings.len());
    }
}
