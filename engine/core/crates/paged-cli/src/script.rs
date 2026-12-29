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

//! `paged script` — author a document from a `.js` file.
//!
//! ## The budget is a parameter, not a second door
//!
//! Every document command in this crate goes through [`Session::send`],
//! and until protocol v63 this one did not: the `ExecuteScript` wire
//! kind hardcoded `ScriptBudget::default()` — a 2 s wall clock,
//! justified in `paged-script` as an editor-REPL guard ("short enough
//! that a stuck native chain in the editor REPL doesn't feel like a
//! hang"). That is the right rule for a REPL and the wrong one for a
//! batch CLI, where authoring a 134-page document is the normal case
//! and two seconds is not a hang, it is the job.
//!
//! So the CLI called `execute_script_with` directly, which the
//! dispatcher's own comment sanctioned for hosts. It still cost
//! something the comment did not price in: `ExecuteScript` became the
//! one wire kind this crate could not be said to reach, and the CLI's
//! script path stopped being the same path the editor takes. A second
//! implementation of "run a script" is a place for the two to drift.
//!
//! v63 moves the budget ONTO the wire as an optional
//! [`ScriptBudgetWire`]: absent means the engine's own ceilings, so the
//! editor's 2 s is untouched and unchanged, and a host that wants a
//! different ceiling says so in the message instead of going around it.
//! The surface is now shared and only the parameter differs — which is
//! what the difference always was.
//!
//! `session`'s `run-script` sends no budget deliberately: the docs gate
//! validates its corpus against the SHIPPED default, and quietly
//! raising it there would let an example that times out in the editor
//! pass the docs gate.

use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use paged_host::{App, AppOptions, ConsoleSink, LinkResolution, Mount, NoticeSink, OpenOptions};

use paged_canvas::channel::ScriptBudgetWire;

use crate::export::PdfOptions;
use crate::options::DocumentOptions;

#[derive(Debug, Clone, clap::Args)]
pub struct ScriptOptions {
    /// Wall-clock ceiling in milliseconds, or "none" to disable the
    /// deadline (the loop, recursion and stack guards still apply).
    #[arg(long, default_value = "60000")]
    pub timeout: String,
    /// Loop-iteration ceiling.
    #[arg(long, default_value_t = 10_000_000)]
    pub max_loop_iterations: u64,
    /// Write the authored document here. The format follows the
    /// extension: .paged, .idml or .pdf. Without it the script's changes
    /// are not saved (the run warns when there were any).
    #[arg(short, long, visible_alias = "export")]
    pub out: Option<PathBuf>,
    /// Also rasterise a page of the result here.
    #[arg(long, value_name = "FILE.png")]
    pub render: Option<PathBuf>,
    /// Which page `--render` takes (1-based, or a page id).
    #[arg(long, default_value = paged_host::render::DEFAULT_PAGE)]
    pub page: String,
    /// Render resolution.
    #[arg(long, default_value_t = paged_host::render::DEFAULT_DPI)]
    pub dpi: f32,
    /// The session's role (engine ADR 1001): `author` may write a
    /// template's policy, `filler` is bound by it. Default: `editor`.
    #[arg(long, value_parser = ["author", "editor", "filler", "viewer"])]
    pub role: Option<String>,
    /// A data source's file, repeatable: `--source products=products.csv`.
    /// The script reads it as `paged.data.*` (tables, records, query,
    /// evaluate), with the document's binding labels' queries run through
    /// the query guard, as `paged data apply` runs them. A source the
    /// labels do not declare is read by the file's extension.
    #[arg(long = "source", value_name = "ID=FILE")]
    pub sources: Vec<String>,
    /// A folder the script reaches, read-write, at a sandbox path,
    /// repeatable: `--mount /jobs=./jobs`. Without any mount the working
    /// directory is the sandbox's root, read-write.
    #[arg(long = "mount", value_name = "VPATH=DIR")]
    pub mounts: Vec<String>,
    /// A folder the script reaches read-only, repeatable:
    /// `--mount-read-only /templates=./templates`.
    #[arg(long = "mount-read-only", value_name = "VPATH=DIR")]
    pub read_only_mounts: Vec<String>,
}

/// The sandbox these flags name: every `--mount` and `--mount-read-only`,
/// or the working directory at `/`, read-write.
pub fn mounts(opts: &ScriptOptions) -> Result<Vec<Mount>> {
    let mut out = named_mounts(&opts.mounts, &opts.read_only_mounts)?;
    if out.is_empty() {
        out.push(Mount {
            at: paged_host_api::VPath::root(),
            dir: std::env::current_dir().context("the working directory")?,
            writable: true,
        });
    }
    Ok(out)
}

/// The folders `--mount` and `--mount-read-only` name.
pub fn named_mounts(writable: &[String], read_only: &[String]) -> Result<Vec<Mount>> {
    let mut out = Vec::new();
    for (specs, writable) in [(writable, true), (read_only, false)] {
        for spec in specs {
            out.push(Mount::parse(spec, writable).map_err(|e| anyhow::anyhow!("--mount: {e}"))?);
        }
    }
    Ok(out)
}

/// The CLI's flags as the wire's optional budget. `--timeout none`
/// travels as `Some(0)` rather than as an absent field, because absent
/// means "the engine's default" — which is the opposite of "no
/// deadline". The guards the CLI has no flag for (recursion, stack) are
/// left absent so they keep tracking the engine.
fn budget(opts: &ScriptOptions) -> Result<ScriptBudgetWire> {
    let wall_clock_ms = match opts.timeout.trim() {
        "none" | "off" | "0" => 0,
        n => n
            .parse::<u64>()
            .with_context(|| format!("--timeout wants milliseconds or \"none\", got {n:?}"))?,
    };
    Ok(ScriptBudgetWire {
        loop_iterations: Some(opts.max_loop_iterations),
        wall_clock_ms: Some(wall_clock_ms),
        ..Default::default()
    })
}

/// A lone positional that names a document: the pre-host spelling of a
/// command missing its script, refused as before rather than run as one.
pub fn names_a_document(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
        ["idml", "paged", "indd", "indt"].contains(&e.to_ascii_lowercase().as_str())
    })
}

pub fn run(
    doc: Option<&Path>,
    assets: &DocumentOptions,
    script: &Path,
    opts: &ScriptOptions,
    pdf: &PdfOptions,
) -> Result<()> {
    let source =
        std::fs::read_to_string(script).with_context(|| format!("read {}", script.display()))?;

    // The application host (engine ADR 1323): DOC's assets are every
    // document's, the sandbox the flags'.
    let mut app = App::new(AppOptions {
        mounts: mounts(opts)?,
        assets: assets.host(),
        notices: NoticeSink::Stderr,
        console: ConsoleSink::Keep,
        profiles: Vec::new(),
    });
    // A script's `doc.dataApply({ allowOrigins })` fetches as `paged data
    // apply --allow-origin` does.
    app.set_fetch(Some(std::sync::Arc::new(crate::data::fetch_factory)));
    let given = match doc {
        Some(doc) => Some(app.open_file(doc, &OpenOptions::default())?),
        None => None,
    };
    app.activate(given);
    if given.is_none() && opts.role.is_some() {
        bail!("--role is the role of DOC's session: name the document");
    }
    if given.is_none() && !opts.sources.is_empty() {
        bail!("--source reads DOC's bindings: name the document");
    }

    if let (Some(role), Some(doc)) = (&opts.role, given) {
        let role: paged_template::Role = serde_json::from_value(serde_json::json!(role))?;
        let policy = paged_template::SessionPolicy {
            role,
            overrides: vec![],
        };
        match app
            .session(doc)?
            .send(paged_canvas::channel::MainToWorkerKind::SetSessionPolicy { policy })?
        {
            paged_canvas::channel::WorkerToMainKind::SessionPolicyApplied { .. } => {}
            other => bail!("the engine did not take the role: {other:?}"),
        }
    }
    let before = match given {
        Some(doc) => Some(app.session(doc)?.model()?.current_state_hash()),
        None => None,
    };
    // PM-0015 — `paged.data.*`: the document's bindings and the given
    // files, attached for this run only. Neither, and the script's
    // `paged.data` calls say no data is attached.
    let budget = paged_script::ScriptBudget::from_wire(Some(&budget(opts)?));
    let data = match given {
        Some(doc) => paged_host::data::script_data(app.session(doc)?, &opts.sources)?,
        None => None,
    };
    let result = match data {
        Some(mut data) => paged_script::with_data(&mut data, || app.run_script(&source, budget)),
        None => app.run_script(&source, budget),
    };

    // The script's own console output first: when it fails, the lines
    // it printed before failing are usually the diagnosis.
    for line in &result.output {
        println!("{line}");
    }
    if let Some(error) = &result.error {
        match &result.budget_kind {
            // Naming the budget that tripped turns "it failed" into
            // "raise --timeout" or "your loop does not terminate".
            Some(kind) => bail!(
                "{script:?}: {error} (budget: {kind:?})",
                script = script.display()
            ),
            None => bail!("{}: {error}", script.display()),
        }
    }

    let open = paged_host_api::DocumentHost::documents(&app);
    // `-o` and `--render` write DOC, or without it the document the
    // script left active.
    let target = given.filter(|d| open.contains(d)).or_else(|| app.active());

    if let (Some(doc), Some(doc_path)) = (given.filter(|d| open.contains(d)), doc) {
        // `paged.placeImage(frame, uri)` only writes a link, and this CLI's
        // documents resolve none: embed every one the disk can serve (an
        // SVG as native items), looked up next to the script, the
        // document, then in the working directory (`paged_host::embed_links`).
        let links = LinkResolution::beside(&[script, doc_path])?;
        let session = app.session(doc)?;
        let embedded = paged_host::embed_links(session, &links)?;
        for line in &embedded.placed {
            println!("placed {line}");
        }
        for line in &embedded.unresolved {
            eprintln!("warning: link not embedded: {line}");
        }
        // The document was blank when it loaded, so the load-time check
        // had no runs to look at; the script has just made some.
        if let Some(stats) = session.model().ok().map(|m| m.handle().stats) {
            session.warn_if_nothing_shaped(&stats);
        }
        // Without `-o` the authored document goes nowhere. That used to
        // pass in silence, so a script that "worked" left its file
        // untouched.
        if opts.out.is_none() && Some(session.model()?.current_state_hash()) != before {
            eprintln!(
                "warning: the script changed the document, but its changes were not saved — \
                 pass -o <file> (.paged, .idml or .pdf) to write the result."
            );
        }
    }
    for other in open {
        let written_by_out = Some(other) == target && opts.out.is_some();
        if Some(other) != given && !written_by_out && app.modified(other)? {
            let name = paged_host_api::DocumentHost::info(&app, other)
                .map(|i| i.name)
                .unwrap_or_default();
            eprintln!(
                "warning: the script changed {name} and did not save it — save it in the \
                 script (doc.save(path))."
            );
        }
    }

    if let Some(out) = &opts.out {
        let Some(doc) = target else {
            bail!("-o writes a document: name DOC, or leave one open and active in the script");
        };
        let format = paged_host::ExportFormat::for_path(out)?;
        let options = match format {
            paged_host::ExportFormat::Pdf => pdf.host()?,
            _ => paged_host::PdfExportOptions::default(),
        };
        let bytes = app.export_file(doc, out, format, &options)?;
        println!("{} — {format}, {bytes} bytes", out.display());
    }
    if let Some(png) = &opts.render {
        let Some(doc) = target else {
            bail!(
                "--render draws a document: name DOC, or leave one open and active in the script"
            );
        };
        // Rasterise from the SAME session, so the render is of what the
        // script authored rather than of a reloaded copy of the input.
        let render = paged_host::RenderOptions {
            page: Some(opts.page.clone()),
            dpi: opts.dpi,
            ..paged_host::RenderOptions::default()
        };
        app.render_file(doc, png, &render, |page| {
            crate::render::say_rendered(page, opts.dpi)
        })?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::Parser;

    /// The flags, as clap hands them over with nothing typed.
    #[derive(Parser)]
    struct OnlyTheFlags {
        #[command(flatten)]
        opts: ScriptOptions,
    }

    fn parse(args: &[&str]) -> ScriptOptions {
        let mut argv = vec!["script"];
        argv.extend_from_slice(args);
        OnlyTheFlags::parse_from(argv).opts
    }

    /// The whole reason this command once reached past the wire: its
    /// ceiling is 60 s, not the engine's 2 s. Now that the ceiling
    /// travels as a parameter, THIS is where the difference lives, and
    /// it is one assertion rather than a paragraph of prose.
    #[test]
    fn the_default_ceiling_is_the_cli_s_own_minute() {
        let b = budget(&parse(&[])).expect("defaults parse");
        assert_eq!(b.wall_clock_ms, Some(60_000));
        assert_eq!(b.loop_iterations, Some(10_000_000));
        // No flag, so no opinion: these keep tracking the engine.
        assert_eq!(b.recursion_depth, None);
        assert_eq!(b.stack_size, None);
    }

    /// `--timeout none` must travel as an explicit zero. Absent would
    /// mean "the engine's default", which is the opposite of what the
    /// user asked for, and the mistake is invisible until a long script
    /// dies at two seconds.
    #[test]
    fn disabling_the_deadline_is_a_zero_not_an_absence() {
        for spelling in ["none", "off", "0"] {
            let b = budget(&parse(&["--timeout", spelling])).expect("parses");
            assert_eq!(b.wall_clock_ms, Some(0), "--timeout {spelling}");
        }
    }

    #[test]
    fn a_timeout_that_is_not_a_number_says_so() {
        let err = budget(&parse(&["--timeout", "soon"])).expect_err("rejected");
        assert!(err.to_string().contains("milliseconds"), "unhelpful: {err}");
    }
}
