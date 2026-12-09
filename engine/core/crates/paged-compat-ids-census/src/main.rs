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

//! The InDesign adapter's script census. From `engine/core`:
//!
//! ```sh
//! cargo run -p paged-compat-ids-census -- fetch    # the sources into the cache
//! cargo run -p paged-compat-ids-census -- public   # docs/reference/ids-census.json
//! cargo run -p paged-compat-ids-census -- corpus   # the private lane, into target/
//! cargo run -p paged-compat-ids-census -- scan <dir>...   # any directories, to stdout
//! ```
//!
//! `fetch` and `public` read `sources.toml` beside the manifest; the cache is
//! `$PAGED_IDS_CENSUS_CACHE` (default `$HOME/.paged-scratch/ids-census-cache`).
//! `public` prints the input set's sha256, which the committed file records:
//! the same sources at the same commits give the same file. `corpus` reads
//! `$PAGED_CORPUS_DIR/ids-scripts` (each directory under it one source) and
//! writes `target/ids-census/corpus.json`, which never leaves the machine.

use std::path::{Path, PathBuf};

use paged_compat_ids_census::census::{self, Census, Rules};
use paged_compat_ids_census::usage::Feature;
use paged_compat_ids_census::{sources, Language, Method};

/// The committed census, relative to `engine/core`.
const OUTPUT: &str = "docs/reference/ids-census.json";
/// `sources.toml` as the committed census names it.
const SOURCES: &str = "crates/paged-compat-ids-census/sources.toml";

fn main() {
    // A deeply nested script recurses deeply in the parser and the walk.
    let worker = std::thread::Builder::new()
        .stack_size(256 << 20)
        .spawn(run)
        .expect("spawn the census thread");
    match worker.join() {
        Ok(Ok(())) => {}
        Ok(Err(e)) => {
            eprintln!("paged-compat-ids-census: {e}");
            std::process::exit(1);
        }
        Err(_) => std::process::exit(101),
    }
}

fn core_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn run() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("fetch") => fetch(),
        Some("public") => public(args.get(1).map(PathBuf::from)),
        Some("corpus") => corpus(),
        Some("scan") if args.len() > 1 => scan(&args[1..]),
        _ => Err(
            "usage: paged-compat-ids-census fetch | public [out.json] | corpus | scan <dir>..."
                .into(),
        ),
    }
}

fn fetch() -> Result<(), String> {
    let (file, _) = sources::load(&sources::sources_path())?;
    let cache = sources::cache_dir()?;
    for s in &file.sources {
        let fetched = sources::fetch(&cache, s)?;
        eprintln!(
            "{} {} {}",
            if fetched { "fetched" } else { "cached " },
            &s.commit[..10],
            s.name
        );
    }
    Ok(())
}

fn public(out: Option<PathBuf>) -> Result<(), String> {
    let (file, sha) = sources::load(&sources::sources_path())?;
    let cache = sources::cache_dir()?;
    let mut c = Census::new();
    for s in &file.sources {
        let dir = sources::checkout(&cache, s);
        if !dir.join(".paged-census-complete").is_file() {
            return Err(format!("{} is not in the cache; run `fetch` first", s.name));
        }
        c.source(&s.name, Some(&s.commit), Some(&s.license));
        let mut exclude = file.census.exclude.clone();
        exclude.extend(s.exclude.iter().cloned());
        for (rel, path) in sources::files(&dir, &s.includes(), &exclude) {
            let script = paged_compat_ids_census::is_script(&rel);
            let library = paged_compat_ids_census::is_library(&rel);
            if script.is_none() && !library {
                continue;
            }
            let bytes = std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display()))?;
            match script {
                Some(ext) => c.add(&rel, &ext, &bytes),
                None => c.define(&rel, &bytes),
            }
        }
    }
    let json = c.to_json(Rules::PUBLIC, SOURCES, &sha);
    let out = out.unwrap_or_else(|| core_root().join(OUTPUT));
    std::fs::write(&out, json).map_err(|e| format!("{}: {e}", out.display()))?;
    summary(&c, Rules::PUBLIC);
    eprintln!("wrote {}", out.display());
    Ok(())
}

fn corpus() -> Result<(), String> {
    let c = census::of_children(&corpus_dir()?)?;
    let target = std::env::var_os("CARGO_TARGET_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| core_root().join("target"))
        .join("ids-census");
    std::fs::create_dir_all(&target).map_err(|e| format!("{}: {e}", target.display()))?;
    let out = target.join("corpus.json");
    std::fs::write(
        &out,
        c.to_json(Rules::LOCAL, "$PAGED_CORPUS_DIR/ids-scripts", "-"),
    )
    .map_err(|e| format!("{}: {e}", out.display()))?;
    summary(&c, Rules::LOCAL);
    eprintln!("wrote {}", out.display());
    Ok(())
}

/// `$PAGED_CORPUS_DIR/ids-scripts`. (The test lane reaches it through
/// paged-test-resources, which reports a missing corpus as unavailable.)
fn corpus_dir() -> Result<PathBuf, String> {
    let root = std::env::var_os("PAGED_CORPUS_DIR")
        .map(PathBuf::from)
        .ok_or("unavailable: private corpus: PAGED_CORPUS_DIR is not set")?;
    let dir = root.join("ids-scripts");
    if dir.is_dir() {
        Ok(dir)
    } else {
        Err(format!(
            "unavailable: private corpus: {} is not a directory",
            dir.display()
        ))
    }
}

fn scan(dirs: &[String]) -> Result<(), String> {
    let mut c = Census::new();
    for (i, d) in dirs.iter().enumerate() {
        census::add_dir(&mut c, &format!("dir{}", i + 1), Path::new(d));
    }
    print!("{}", c.to_json(Rules::LOCAL, "-", "-"));
    summary(&c, Rules::LOCAL);
    Ok(())
}

fn summary(c: &Census, rules: Rules) {
    let n = c.scripts().max(1) as f64;
    let pct = |k: usize| format!("{k} ({:.1} %)", k as f64 * 100.0 / n);
    eprintln!("input sha256    {}", c.input_sha256());
    eprintln!("sources         {}", c.sources().len());
    eprintln!("scripts         {}", c.scripts());
    eprintln!("parsed          {}", pct(c.method_count(Method::Parsed)));
    eprintln!("lexical         {}", pct(c.method_count(Method::Lexical)));
    eprintln!("jsxbin          {}", pct(c.method_count(Method::Jsxbin)));
    eprintln!("uxp             {}", pct(c.language_count(Language::Uxp)));
    let includes = c.includes();
    eprintln!(
        "includes        {} followed, {} not found in their source",
        includes.followed, includes.unresolved
    );
    for f in Feature::ALL {
        eprintln!("  {:<18} {}", f.name(), pct(c.feature_count(f)));
    }
    eprintln!("top members (scripts, repositories):");
    for (i, (name, scripts, repos)) in c.top(rules, 40).iter().enumerate() {
        eprintln!("  {:>2}. {name:<28} {scripts:>5} {repos:>3}", i + 1);
    }
}
