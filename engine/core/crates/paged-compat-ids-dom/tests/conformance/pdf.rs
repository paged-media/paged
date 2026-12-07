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

//! A PDF paged wrote against InDesign's: both rasterised by `pdftoppm` at
//! the case's resolution, then page by page through `paged-fidelity`
//! (ΔE2000 mean and 99th percentile, SSIM), the fidelity gate's measures.

use std::path::{Path, PathBuf};
use std::process::Command;

use super::case::PdfPolicy;

/// The pages of `pdf` as PNG files in `dir`, in order.
fn rasterise(
    pdftoppm: &Path,
    pdf: &Path,
    dpi: u32,
    dir: &Path,
    prefix: &str,
) -> Result<Vec<PathBuf>, String> {
    let out = Command::new(pdftoppm)
        .args(["-r", &dpi.to_string(), "-png"])
        .arg(pdf)
        .arg(dir.join(prefix))
        .output()
        .map_err(|e| format!("pdftoppm: {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "pdftoppm could not read {}: {}",
            pdf.display(),
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    let mut pages: Vec<PathBuf> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with(prefix) && n.ends_with(".png"))
        })
        .collect();
    pages.sort();
    Ok(pages)
}

/// `None` when `candidate` (paged's bytes) is within `policy` of
/// `reference` (InDesign's file), else why not.
pub fn compare(
    pdftoppm: &Path,
    reference: &Path,
    candidate: &[u8],
    policy: &PdfPolicy,
) -> Result<Option<String>, String> {
    let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
    let cand_pdf = dir.path().join("candidate.pdf");
    std::fs::write(&cand_pdf, candidate).map_err(|e| e.to_string())?;
    let refs = rasterise(pdftoppm, reference, policy.dpi, dir.path(), "ref")?;
    let cands = rasterise(pdftoppm, &cand_pdf, policy.dpi, dir.path(), "cand")?;
    if refs.len() != cands.len() {
        return Ok(Some(format!(
            "{} page(s), InDesign {}",
            cands.len(),
            refs.len()
        )));
    }
    for (i, (r, c)) in refs.iter().zip(&cands).enumerate() {
        let (report, _) =
            paged_fidelity::diff::compare_pngs(r, c).map_err(|e| format!("page {}: {e}", i + 1))?;
        if report.mean_delta_e > policy.max_mean_de
            || report.p99_delta_e > policy.max_p99_de
            || report.ssim < policy.min_ssim
        {
            return Ok(Some(format!(
                "page {}: mean ΔE {:.2} (≤ {}), p99 ΔE {:.2} (≤ {}), SSIM {:.4} (≥ {})",
                i + 1,
                report.mean_delta_e,
                policy.max_mean_de,
                report.p99_delta_e,
                policy.max_p99_de,
                report.ssim,
                policy.min_ssim
            )));
        }
    }
    Ok(None)
}
