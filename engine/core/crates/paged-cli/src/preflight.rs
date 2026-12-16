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

use std::path::Path;

use anyhow::{anyhow, Result};
use paged_host_api::{PreflightOptions, SignOffOptions};

use crate::engine::Session;
use crate::export::PdfOptions;
use crate::options::DocumentOptions;

/// The links and fonts as `paged links list` and `paged fonts` report them
/// (engine ADRs 1330, 1331): resolved on disk.
fn reports(session: &Session) -> Result<paged_preflight::Reports> {
    Ok(paged_preflight::Reports {
        links: paged_host::links::list(session)?,
        fonts: paged_host::links::fonts(session)?,
        links_on_disk: true,
    })
}

/// `paged preflight DOC [--profile P] [--json]`.
pub fn run(
    doc: &Path,
    assets: &DocumentOptions,
    profile: Option<String>,
    json: bool,
) -> Result<()> {
    let mut session = Session::new();
    assets.open(&mut session, doc)?;
    let reports = reports(&session)?;
    let report =
        paged_preflight::preflight(session.model()?, &PreflightOptions { profile }, &reports)
            .map_err(|e| anyhow!(e))?;
    if json {
        println!("{}", serde_json::to_string_pretty(&report)?);
        return Ok(());
    }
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
    Ok(())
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
    let reports = reports(&session)?;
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
