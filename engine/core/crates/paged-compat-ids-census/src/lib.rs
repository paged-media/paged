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

//! The script census of the InDesign adapter (PM-0022, engine ADR 1321):
//! which members of InDesign's scripting object model scripts use, so the
//! adapter is built, and its coverage weighted, in the order of real use.
//!
//! One script at a time ([`analyse`]): the ExtendScript directives are read
//! and blanked ([`preprocess`]), the rest is parsed by Boa with Annex B and
//! walked ([`extract`]), or scanned lexically when the parser refuses it
//! ([`lexical`]). The [`census`] aggregates scripts into document
//! frequencies under a privacy rule; [`sources`] holds the public input set.
//! Receivers are not typed yet ([`typed`]).

pub mod census;
pub mod extract;
pub mod lexical;
pub mod preprocess;
pub mod sources;
pub mod typed;
pub mod usage;

use preprocess::Host;
use usage::{Feature, Usage};

/// How a script's uses were found.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Method {
    /// Parsed and walked.
    Parsed,
    /// The parser refused it; scanned lexically.
    Lexical,
    /// Compiled ExtendScript: not decoded (PM-0022), nothing counted.
    Jsxbin,
}

impl Method {
    pub fn name(self) -> &'static str {
        match self {
            Method::Parsed => "parsed",
            Method::Lexical => "lexical",
            Method::Jsxbin => "jsxbin",
        }
    }
}

/// The scripting language a script is written for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Language {
    ExtendScript,
    /// A UXP script (`.idjs`, or one that requires `indesign` / `uxp`).
    Uxp,
    /// Compiled ExtendScript.
    Jsxbin,
}

impl Language {
    pub fn name(self) -> &'static str {
        match self {
            Language::ExtendScript => "extendscript",
            Language::Uxp => "uxp",
            Language::Jsxbin => "jsxbin",
        }
    }
}

/// What the census knows about one script.
#[derive(Debug, Clone)]
pub struct ScriptReport {
    /// The file extension, lower case, without the dot.
    pub extension: String,
    pub language: Language,
    pub method: Method,
    pub host: Host,
    pub usage: Usage,
    /// Why the parser refused the script, when it did.
    pub parse_error: Option<String>,
    /// The files its `#include` directives name and the folders its
    /// `#includepath` ones do, as written (engine ADR 1370).
    pub include_files: Vec<String>,
    pub include_dirs: Vec<String>,
}

/// Parses with Boa, treating a parser panic as a refusal.
fn parse_guarded(source: &str) -> Result<Usage, String> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| extract::parse(source)))
        .unwrap_or_else(|_| Err("the parser panicked".to_owned()))
}

/// Analyses one script, given its extension and bytes.
pub fn analyse(extension: &str, bytes: &[u8]) -> ScriptReport {
    let extension = extension.to_ascii_lowercase();
    let text = preprocess::decode(bytes);
    let pre = preprocess::preprocess(&text);
    let d = &pre.directives;
    let (method, mut usage, parse_error) = if d.jsxbin {
        (Method::Jsxbin, Usage::default(), None)
    } else {
        match parse_guarded(&pre.source) {
            Ok(u) => (Method::Parsed, u, None),
            Err(e) => (Method::Lexical, lexical::scan(&pre.source), Some(e)),
        }
    };
    if d.jsxbin {
        usage.flags.insert(Feature::Jsxbin);
    } else if d.for_each > 0 || lexical::has_e4x(&pre.source) {
        usage.flags.insert(Feature::E4x);
    }
    if d.triple_quoted > 0 {
        usage.flags.insert(Feature::TripleQuote);
    }
    if d.includes > 0 {
        usage.flags.insert(Feature::Include);
    }
    if d.target_engine {
        usage.flags.insert(Feature::TargetEngine);
    }
    if extension == "idjs" {
        usage.flags.insert(Feature::Uxp);
    }
    usage.derive_flags();
    let language = if d.jsxbin {
        Language::Jsxbin
    } else if usage.flags.contains(&Feature::Uxp) {
        Language::Uxp
    } else {
        Language::ExtendScript
    };
    ScriptReport {
        extension,
        language,
        method,
        host: d.host,
        usage,
        parse_error,
        include_files: d.include_files.clone(),
        include_dirs: d.include_dirs.clone(),
    }
}

/// Whether a file name is one the census reads, by extension.
pub fn is_script(name: &str) -> Option<String> {
    let ext = name.rsplit_once('.')?.1.to_ascii_lowercase();
    matches!(ext.as_str(), "jsx" | "jsxinc" | "js" | "idjs" | "jsxbin").then_some(ext)
}

/// Whether a file is an ExtendScript library a framework's scripts include
/// (`.jsxlib`, IdExtenso's modules): the census reads it for the names it
/// defines, and does not count it as a script (engine ADR 1370).
pub fn is_library(name: &str) -> bool {
    name.rsplit_once('.')
        .is_some_and(|(_, ext)| ext.eq_ignore_ascii_case("jsxlib"))
}
