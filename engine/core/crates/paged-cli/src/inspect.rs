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

//! `paged inspect` — what the engine made of a document.
//!
//! Deliberately NOT a second `paged-inspect`: that tool drives the raw
//! pipeline and can resolve external `Links/` off the filesystem, which
//! the canvas model cannot and the editor cannot either. This reports
//! what the CANVAS holds — including a `.paged` container's native
//! model part, which `paged-inspect` never sees — plus the digest that
//! is the workspace's verification oracle.

use std::path::Path;

use anyhow::Result;
use serde_json::json;

use crate::engine::Session;
use crate::options::DocumentOptions;

pub fn run(doc: &Path, opts: &DocumentOptions, as_json: bool, story_lines: bool) -> Result<()> {
    let mut session = Session::new();
    let handle = opts.open(&mut session, doc)?;
    session.show_web_frames()?;
    let model = session.model()?;

    let colour = model.color_settings_state();
    let digests: Vec<String> = handle
        .page_ids
        .iter()
        .map(|id| {
            model
                .display_list_for_page(id)
                .map(|list| format!("{:016x}", list.digest()))
                .unwrap_or_else(|| "-".to_string())
        })
        .collect();

    if as_json {
        println!(
            "{}",
            serde_json::to_string_pretty(&json!({
                "file": doc.display().to_string(),
                "protocol": session.protocol().0,
                "pageCount": handle.page_count,
                "pageIds": handle.page_ids,
                "pageSizesPt": handle.page_sizes_pt,
                "cmykProfile": colour.cmyk_profile_name,
                "pageDigests": digests,
                "stats": {
                    "frames": handle.stats.frames,
                    "stories": handle.stats.stories,
                    "paragraphs": handle.stats.paragraphs,
                    "runs": handle.stats.runs,
                    "glyphs": handle.stats.glyphs,
                    "lines": handle.stats.lines,
                    "oversetStories": handle.stats.overset_stories,
                },
                // Which stories overflow their last frame, by id.
                "oversetStoryIds": model.built().diagnostics.overset_story_ids(),
                // Story id → composed lines per paragraph (body text, not
                // table cells), when asked.
                "storyLines": story_lines.then(|| {
                    let mut out: std::collections::BTreeMap<String, Vec<u32>> = Default::default();
                    for page in &model.built().pages {
                        for line in &page.story_layout {
                            if line.cell.is_some() {
                                continue;
                            }
                            let counts = out.entry(line.story_id.clone()).or_default();
                            let i = line.paragraph_idx as usize;
                            if counts.len() <= i {
                                counts.resize(i + 1, 0);
                            }
                            counts[i] += 1;
                        }
                    }
                    out
                }),
            }))?
        );
        return Ok(());
    }

    println!("file        {}", doc.display());
    println!("protocol    {}", session.protocol().0);
    println!("pages       {}", handle.page_count);
    match &colour.cmyk_profile_name {
        Some(name) => println!("cmyk        {name}"),
        // Worth saying out loud: it is the difference between the
        // engine's colours and a print reference's.
        None => println!("cmyk        (none — naive conversion)"),
    }
    let st = &handle.stats;
    println!(
        "content     {} frame(s), {} story(ies), {} paragraph(s), {} run(s), {} glyph(s), {} line(s)",
        st.frames, st.stories, st.paragraphs, st.runs, st.glyphs, st.lines
    );
    if st.overset_stories > 0 {
        println!(
            "overset     {} story(ies) overflow their last frame",
            st.overset_stories
        );
    }
    for (i, (id, digest)) in handle.page_ids.iter().zip(&digests).enumerate() {
        let size = handle
            .page_sizes_pt
            .get(i)
            .map(|(w, h)| format!("{w:.0} × {h:.0} pt"))
            .unwrap_or_default();
        println!("  page {:>3}  {id}  {size:<16} {digest}", i + 1);
    }
    Ok(())
}

/// `paged describe` — the capability catalog, with no document.
///
/// The catalog is what a consumer (or a model writing a script) reads
/// to learn the surface: the host functions, the id grammar, the
/// settable property paths, the wire ops, the constraints. It was
/// reachable only by speaking NDJSON at `paged session` — so the thing
/// that tells you what the CLI can do was the one thing the CLI could
/// not tell you.
///
/// Same `api_catalog()` the session's `{"cmd":"describe"}` answers with,
/// and the same `protocol` beside it so a consumer can spot a stale
/// catalog.
pub fn describe(compact: bool) -> Result<()> {
    let payload = json!({
        "protocol": paged_canvas::channel::PROTOCOL_VERSION.0,
        "catalog": paged_script::api_catalog(),
    });
    println!(
        "{}",
        if compact {
            serde_json::to_string(&payload)?
        } else {
            serde_json::to_string_pretty(&payload)?
        }
    );
    Ok(())
}

/// `paged digest` — the verification oracle at subcommand level.
///
/// `paged inspect` already prints the per-page digests as a column of a
/// human table; this is the machine form, byte-identical to the
/// session's `{"cmd":"digest"}` because both call
/// [`crate::session::digest_payload`]. A `make` rule comparing two
/// builds wants this, not a table.
pub fn digest(doc: &Path, opts: &DocumentOptions, compact: bool) -> Result<()> {
    let mut session = Session::new();
    opts.open(&mut session, doc)?;
    let payload = crate::session::digest_payload(&mut session)?;
    println!(
        "{}",
        if compact {
            serde_json::to_string(&payload)?
        } else {
            serde_json::to_string_pretty(&payload)?
        }
    );
    Ok(())
}
