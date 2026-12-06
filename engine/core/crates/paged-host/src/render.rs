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

//! Pages to PNGs, the way the editor rasterises them.

use std::path::{Path, PathBuf};

use paged_canvas::channel::{MainToWorkerKind, WorkerToMainKind};
use paged_canvas::snapshot::SnapshotPng;
use paged_canvas::{DocumentHandle, PageId};
use serde::{Deserialize, Serialize};

use crate::error::{Error, IoContext, Result};
use crate::expect_reply;
use crate::session::DocSession;

/// The resolution a page renders at when none is named: 72 would make one
/// pixel one point.
pub const DEFAULT_DPI: f32 = 144.0;

/// The page a render takes when none is named.
pub const DEFAULT_PAGE: &str = "1";

/// How pages render, defined once for every surface: the command line's
/// `paged render` flags fill it, and a script's option object
/// deserialises into it (`page` — a 1-based number or a page id —,
/// `all`, `dpi`; an unknown key is refused).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct RenderOptions {
    /// The page, 1-based or a page id; `None`: [`DEFAULT_PAGE`].
    #[serde(deserialize_with = "page_spec")]
    pub page: Option<String>,
    /// Every page, one file each into a folder.
    pub all: bool,
    /// The resolution, [`DEFAULT_DPI`] by default.
    pub dpi: f32,
}

impl Default for RenderOptions {
    fn default() -> Self {
        Self {
            page: None,
            all: false,
            dpi: DEFAULT_DPI,
        }
    }
}

/// A page given as a number or as a string, kept as the string
/// [`resolve_page`] reads.
fn page_spec<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Spec {
        Number(u64),
        Text(String),
    }
    Ok(Option::<Spec>::deserialize(d)?.map(|spec| match spec {
        Spec::Number(n) => n.to_string(),
        Spec::Text(s) => s,
    }))
}

/// A page named as a 1-based number or a literal page id, resolved
/// against `ids`.
pub fn resolve_page(ids: &[PageId], spec: &str) -> Result<PageId> {
    if let Ok(n) = spec.parse::<usize>() {
        let index = n
            .checked_sub(1)
            .ok_or_else(|| Error::invalid("--page is 1-based"))?;
        return ids
            .get(index)
            .cloned()
            .ok_or_else(|| Error::invalid(format!("page {n} of {}", ids.len())));
    }
    ids.iter()
        .find(|id| id.0 == spec)
        .cloned()
        .ok_or_else(|| Error::invalid(format!("no page with id {spec:?}")))
}

/// Rasterise the page `page_id`, `width_pt` wide, at `dpi`, sized the
/// way `pdftoppm -r DPI` sizes it — which is what every reference
/// rasterisation in this workspace is produced with. `what` names the
/// page in an error.
pub fn snapshot(
    session: &mut DocSession,
    page_id: &PageId,
    width_pt: f32,
    dpi: f32,
    what: &str,
) -> Result<SnapshotPng> {
    let target_width_px = (width_pt * dpi / 72.0).round().max(1.0) as u32;
    let reply = session.send(MainToWorkerKind::RequestSnapshot {
        page_id: page_id.clone(),
        target_width_px,
        dpi: Some(dpi),
        hide_items: Vec::new(),
        // ADR 205 — a file the user keeps: drawn as the exports draw it.
        markers: false,
        only: Vec::new(),
        clip: None,
        format: Default::default(),
        background: Default::default(),
        trim: false,
        quality: None,
        story: None,
    })?;
    expect_reply!(reply, WorkerToMainKind::SnapshotReady(p) => p, what)
}

/// One page [`render_pages`] wrote.
pub struct RenderedPage {
    pub path: PathBuf,
    /// 0-based.
    pub index: usize,
    pub width_px: u32,
    pub height_px: u32,
}

/// Rasterise from an already-open session, so a script's run can render
/// what it just authored without reloading (and without the reload
/// silently discarding the script's work): one page to the file `out`,
/// or with `all` every page into the folder `out` as `page-NNN.png`.
/// `written` hears of each page as its file is written.
pub fn render_pages(
    session: &mut DocSession,
    handle: &DocumentHandle,
    opts: &RenderOptions,
    out: &Path,
    mut written: impl FnMut(&RenderedPage),
) -> Result<()> {
    let RenderOptions { page, all, dpi } = opts;
    let (all, dpi) = (*all, *dpi);
    let targets: Vec<PageId> = if all {
        handle.page_ids.clone()
    } else {
        let spec = page.as_deref().unwrap_or(DEFAULT_PAGE);
        vec![resolve_page(&handle.page_ids, spec)?]
    };
    // CLI-1: `all` always writes `<dir>/page-NNN.png`, however many
    // pages the document has.
    if all && !out.is_dir() {
        return Err(Error::invalid(format!(
            "--all writes one file per page, so -o must be a directory ({} is not)",
            out.display()
        )));
    }

    for (n, page_id) in targets.iter().enumerate() {
        let index = handle
            .page_ids
            .iter()
            .position(|p| p == page_id)
            .unwrap_or(n);
        let width_pt = handle
            .page_sizes_pt
            .get(index)
            .map(|s| s.0)
            .ok_or_else(|| Error::invalid("page size"))?;
        let png = snapshot(
            session,
            page_id,
            width_pt,
            dpi,
            &format!("render page {}", index + 1),
        )?;

        let path: PathBuf = if all {
            out.join(format!("page-{:03}.png", index + 1))
        } else {
            out.to_path_buf()
        };
        std::fs::write(&path, &png.png_bytes).io_context(|| format!("write {}", path.display()))?;
        written(&RenderedPage {
            path,
            index,
            width_px: png.width_px,
            height_px: png.height_px,
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_is_a_number_from_one_or_an_id() {
        let ids = vec![PageId("ua".into()), PageId("ub".into())];
        assert_eq!(resolve_page(&ids, "2").unwrap(), PageId("ub".into()));
        assert_eq!(resolve_page(&ids, "ua").unwrap(), PageId("ua".into()));
        assert!(resolve_page(&ids, "0").is_err());
        assert!(resolve_page(&ids, "3").is_err());
        assert!(resolve_page(&ids, "uc").is_err());
    }

    #[test]
    fn a_script_names_the_page_as_a_number_or_an_id() {
        let opts: RenderOptions = serde_json::from_str(r#"{"page":2,"dpi":72}"#).unwrap();
        assert_eq!(opts.page.as_deref(), Some("2"));
        assert_eq!(opts.dpi, 72.0);
        let opts: RenderOptions = serde_json::from_str(r#"{"page":"ua"}"#).unwrap();
        assert_eq!(opts.page.as_deref(), Some("ua"));
        assert_eq!(opts.dpi, DEFAULT_DPI);
        assert_eq!(
            serde_json::from_str::<RenderOptions>("{}").unwrap(),
            RenderOptions::default()
        );
    }
}
