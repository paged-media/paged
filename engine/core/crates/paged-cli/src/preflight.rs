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

//! `paged preflight` (engine ADR 1352): the document checked against a
//! preflight profile by `paged-preflight`, the check a script's
//! `doc.preflight()` runs too, its links and fonts as the host reports them.

use std::path::{Path, PathBuf};

use anyhow::{anyhow, bail, Context, Result};
use paged_host_api::{PreflightOptions, SignOffOptions};

use crate::engine::Session;
use crate::export::PdfOptions;
use crate::options::DocumentOptions;

/// The links and fonts as `paged links list` and `paged fonts` report them
/// (engine ADRs 1330, 1331): resolved on disk; and the document's web frames
/// on its pages, for the checks of these.
fn reports(session: &mut Session) -> Result<paged_preflight::Reports> {
    session.show_web_frames()?;
    Ok(paged_preflight::Reports {
        links: paged_host::links::list(session)?,
        fonts: paged_host::links::fonts(session)?,
        links_on_disk: true,
    })
}

/// What `paged preflight` was asked besides the document.
#[derive(Debug, Default)]
pub struct Ask {
    pub profile: Option<String>,
    pub spec: Option<PathBuf>,
    pub strict: bool,
    pub json: bool,
}

/// `paged preflight DOC [--profile P] [--spec FILE] [--strict] [--json]`;
/// `DOC` may be a finished PDF.
pub fn run(doc: &Path, assets: &DocumentOptions, ask: &Ask) -> Result<()> {
    if doc
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
    {
        return finished_pdf(doc, ask);
    }
    let mut options = PreflightOptions {
        profile: ask.profile.clone(),
        ..PreflightOptions::default()
    };
    if let Some(file) = &ask.spec {
        let named = || file.display().to_string();
        let text = std::fs::read_to_string(file).with_context(|| format!("read {}", named()))?;
        // The printer's, unless the design profile is asked for.
        if ask.profile.as_deref() == Some("design") {
            options.design = Some(serde_json::from_str(&text).with_context(named)?);
        } else {
            options.print = Some(serde_json::from_str(&text).with_context(named)?);
        }
    }
    let mut session = Session::new();
    assets.open(&mut session, doc)?;
    let reports = reports(&mut session)?;
    let report =
        paged_preflight::preflight(session.model()?, &options, &reports).map_err(|e| anyhow!(e))?;
    if ask.json {
        println!("{}", serde_json::to_string_pretty(&report)?);
    } else {
        print_report(&report);
    }
    held(ask, report.errors)
}

/// Fail when `--strict` asked to and there are `errors`.
fn held(ask: &Ask, errors: usize) -> Result<()> {
    if ask.strict && errors > 0 {
        bail!("preflight found {errors} error(s)");
    }
    Ok(())
}

/// A finished PDF read back.
fn finished_pdf(file: &Path, ask: &Ask) -> Result<()> {
    if ask.profile.is_some() || ask.spec.is_some() {
        bail!("--profile and --spec check a document; a finished PDF is checked against the PDF/X level it declares");
    }
    let bytes = std::fs::read(file).with_context(|| format!("read {}", file.display()))?;
    let report = paged_pdfx::read(&bytes).map_err(|e| anyhow!("{}: {e}", file.display()))?;
    if ask.json {
        println!("{}", serde_json::to_string_pretty(&report)?);
        return held(ask, report.violations.len());
    }
    println!(
        "PDF {}, {}, {} page(s): {} error(s)",
        report.version,
        report.standard.as_deref().unwrap_or("no PDF/X level"),
        report.pages.len(),
        report.violations.len()
    );
    if let Some(intent) = &report.output_intent {
        println!(
            "output intent\t{}\t{}",
            intent.identifier.as_deref().unwrap_or("-"),
            intent.condition.as_deref().unwrap_or("-")
        );
    }
    for (i, page) in report.pages.iter().enumerate() {
        let size = page.trim_box.unwrap_or(page.media_box);
        let bleed = page.bleed.map_or_else(
            || "no bleed box".to_string(),
            |b| {
                let least = b.iter().copied().fold(f32::INFINITY, f32::min);
                format!("bleed {least:.2} pt")
            },
        );
        let least = page
            .pictures
            .iter()
            .filter(|p| !p.line_art)
            .map(|p| p.ppi)
            .fold(f32::INFINITY, f32::min);
        let pictures = if least.is_finite() {
            format!(
                "{} picture(s), {least:.0} ppi at least",
                page.pictures.len()
            )
        } else {
            format!("{} picture(s)", page.pictures.len())
        };
        println!(
            "page {}\t{:.2} x {:.2} pt\t{bleed}\t{pictures}",
            i + 1,
            size[2] - size[0],
            size[3] - size[1]
        );
    }
    for font in &report.fonts {
        let how = match (font.embedded, font.subset) {
            (false, _) => "not embedded",
            (true, true) => "embedded subset",
            (true, false) => "embedded",
        };
        println!("font\t{}\t{}\t{how}", font.name, font.kind);
    }
    for v in &report.violations {
        println!("error\t{v}");
    }
    held(ask, report.violations.len())
}

fn print_report(report: &paged_preflight::PreflightReport) {
    println!(
        "preflight {}: {} error(s), {} warning(s)",
        report.profile, report.errors, report.warnings
    );
    for f in &report.findings {
        let severity = match f.severity {
            paged_preflight::FindingSeverity::Error => "error",
            paged_preflight::FindingSeverity::Warning => "warning",
            paged_preflight::FindingSeverity::Info => "info",
        };
        let at = match (f.page, f.item.as_deref().or(f.story.as_deref())) {
            (Some(p), Some(i)) => format!(" (page {p}, {i})"),
            (Some(p), None) => format!(" (page {p})"),
            (None, Some(i)) => format!(" ({i})"),
            (None, None) => String::new(),
        };
        println!("{severity}\t{}\t{}{at}", f.rule, f.message);
    }
    for r in report.rules.iter().filter(|r| r.state != "checked") {
        println!(
            "unchecked\t{}\t{}",
            r.rule,
            r.why.as_deref().unwrap_or_default()
        );
    }
}

/// `paged sign-off DOC --by NAME -o OUT` (engine ADR 1388): blocked, nothing
/// is written and the command fails.
pub fn sign_off(
    doc: &Path,
    assets: &DocumentOptions,
    options: &SignOffOptions,
    out: &Path,
    pdf: &PdfOptions,
    json: bool,
) -> Result<()> {
    let format = crate::export::format_for(out)?;
    let mut session = Session::new();
    assets.open(&mut session, doc)?;
    let reports = reports(&mut session)?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .ok();
    let report = paged_preflight::sign_off::sign(session.model_mut()?, options, &reports, now)
        .map_err(|e| anyhow!(e))?;
    let texts = |k: &str| -> Vec<String> {
        report[k]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect()
    };
    let blocked = report["status"] == "blocked";
    if !blocked {
        let bytes = crate::export::export_bytes(&mut session, format, pdf)?;
        crate::export::write_whole(out, &bytes)?;
    }
    if json {
        println!("{}", serde_json::to_string_pretty(&report)?);
    } else {
        let by = report["by"].as_str().unwrap_or_default();
        match report["status"].as_str().unwrap_or_default() {
            "approved" => println!("approved by {by}"),
            "awaitingSecond" => println!("signed by {by}; a second person signs to approve it"),
            _ => println!("not signed off"),
        }
        for r in texts("reasons") {
            println!("blocked\t{r}");
        }
        for r in texts("unchecked") {
            println!("unchecked\t{r}");
        }
        for r in texts("otherErrors") {
            println!("error\t{r}");
        }
    }
    if blocked {
        anyhow::bail!("the publication contract is not met; nothing was written");
    }
    Ok(())
}
