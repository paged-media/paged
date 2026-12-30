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

//! The application host: what every paged surface does with a document
//! besides parsing its own requests (engine ADR 1317).
//!
//! The command line, the NDJSON session, `engine-serve` and the MCP server
//! all open documents, resolve their links, place files, export and render
//! the same way. That code lived in `paged-cli`; it lives here so that a
//! surface which is not a command line opens, links and exports through
//! the same path.
//!
//! * [`DocSession`] — one document's engine session: a `WorkerCore`, the
//!   editor's own dispatcher, driven through the typed wire. Everything
//!   that mutates or consumes session state goes through
//!   [`DocSession::send`]; the reads with no wire kind go through
//!   [`DocSession::model`]. A session lives on one thread (the model is
//!   not `Send`); a host that holds several documents holds several
//!   sessions.
//! * [`OpenOptions`] and [`DocSession::open`] — fonts registered before
//!   the load, the CMYK profile resolved and made the working space after
//!   it, in the one order that works.
//! * [`LinkResolution`] and [`embed_links`] — a link's file found on disk
//!   and embedded; [`place`] puts a file into a frame (a picture, an SVG's
//!   page items, a PSD's layers).
//! * [`assets`] — what a document reads while it builds: its links from
//!   disk (found by [`LinkResolution`]: beside it, in its `Links/`, in the
//!   options' folders, through their path maps) and its faces from the
//!   shared, lazy font registry ([`fonts`]); [`links`] reports both and
//!   relinks, updates and embeds (engine ADRs 1330, 1331).
//! * [`xml`] — XML import, export, placement and XPath on a document's
//!   structure (engine ADR 1358);
//! * [`export`] — IDML, `.paged` and PDF through the editor's exporters;
//!   [`render`] — pages as the editor rasterises them; [`package`] — the
//!   document, its links and its fonts collected into one folder.
//! * [`write_whole`] — how every one of these files is written: whole or not
//!   at all (engine ADR 1383).
//!
//! **Options are defined once.** [`OpenOptions`], [`PdfExportOptions`],
//! [`RenderOptions`], [`PackageOptions`] and [`PlaceOptions`] are plain
//! structs with serde (camelCase keys, defaults for absent keys, unknown
//! keys refused), their defaults and checks here: the command line's flags
//! fill them, and a script's option object deserialises into the same
//! types, so the command line and scripting are one surface.
//!
//! **One error.** The host answers with [`Error`], whose [`ErrorKind`] each
//! surface maps (the command line to its error status, a script to an
//! exception, a service to a status).
//!
//! What the host has to say while it works (a substituted colour profile,
//! text no font answered for, what IDML could not carry) is a [`Notice`],
//! delivered to the session's [`NoticeSink`]: standard error for a command
//! line, kept on the session for a service.
//!
//! This is the generic host; compatibility adapters build on it.
//!
//! Native only: the host reads and writes files.

pub mod actions;
pub mod app;
pub mod assets;
pub mod data;
mod error;
pub mod export;
mod files;
pub mod fonts;
pub mod link;
pub mod links;
pub mod modules;
mod open;
mod output;
pub mod package;
pub mod profiles;
pub mod reads;
pub mod render;
mod session;
pub mod template;
pub mod warm;
mod web;
mod whole;
mod workbook;
pub mod xml;

pub use app::{App, AppOptions, ConsoleSink, Mount, MountFs};
pub use error::{Error, ErrorKind, Result, ResultExt};
pub use export::{ExportFormat, ExportFormatExt, PdfExportOptions};
pub use link::{embed_links, place, LinkResolution, PlaceOptions, Placed};
pub use open::{check_cmyk_icc, FontBinding, OpenOptions, OpenOptionsExt, BUNDLED_FONT};
pub use package::PackageOptions;
pub use render::RenderOptions;
pub use session::{DocSession, MadeFrom, Notice, NoticeSink};
pub use warm::warm;
pub use whole::{write_whole, write_whole_with};

/// What [`expect_reply!`] names, so a caller needs neither crate itself.
#[doc(hidden)]
pub mod __private {
    pub use paged_canvas::channel::WorkerToMainKind;
}

/// Narrow a reply to the variant a call expects, turning the engine's
/// own failure variants into [`ErrorKind::Engine`] errors that carry its
/// words rather than the caller's.
#[macro_export]
macro_rules! expect_reply {
    ($reply:expr, $pat:pat => $out:expr, $what:expr) => {
        match $reply {
            $pat => Ok($out),
            $crate::__private::WorkerToMainKind::LoadFailed { error } => {
                Err($crate::Error::engine(::std::format!("{}: {error}", $what)))
            }
            $crate::__private::WorkerToMainKind::MutationFailed { error } => {
                Err($crate::Error::engine(::std::format!("{}: {error}", $what)))
            }
            $crate::__private::WorkerToMainKind::ExportPdfFailed { error } => {
                Err($crate::Error::engine(error))
            }
            other => Err($crate::Error::engine(::std::format!(
                "{}: the engine answered {other:?}",
                $what
            ))),
        }
    };
}
