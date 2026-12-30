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

//! `paged` — the engine on the command line.
//!
//! A library as well as a binary, because `paged-run` is a shim over
//! [`session::run`]: that binary has three independent consumers who
//! spawn it by name, with no argv, from `target/<profile>/paged-run`
//! (editor-server's automation lane, the docs scripting gate, and this
//! workspace's own `CARGO_BIN_EXE_paged-run` test), so it keeps
//! existing exactly as it is while `paged session` speaks the same
//! protocol from the same code.

pub mod bake;
pub mod cli;
pub mod comments;
pub mod data;
pub mod data_merge;
pub mod diff;
pub mod engine;
pub mod export;
pub mod gen;
pub mod ids;
pub mod inspect;
pub mod instance;
pub mod invoke;
pub mod jobs;
pub mod library;
pub mod links;
pub mod mcp;
pub mod new;
pub mod object;
pub mod options;
pub mod package;
pub mod parity;
pub mod parts;
pub mod place;
pub mod preflight;
pub mod query;
pub mod read;
pub mod render;
pub mod script;
pub mod serve;
pub mod session;
pub mod snippet;
pub mod template;
pub mod xml;

/// The host's reply narrowing, used across the subcommands as
/// `crate::expect_reply!`.
pub use paged_host::expect_reply;

/// The version `paged --version` reports and the network client names: the
/// release's (`0.<protocol>.<patch>`) when the build was told one, as the
/// binaries npm ships are (`PAGED_RELEASE_VERSION`, set by
/// `.github/workflows/paged-binaries.yml`; docs/adr/PM-0021), else the
/// crate's own.
pub const VERSION: &str = match option_env!("PAGED_RELEASE_VERSION") {
    Some(v) => v,
    None => env!("CARGO_PKG_VERSION"),
};
