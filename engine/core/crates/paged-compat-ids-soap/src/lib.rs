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

//! # paged-compat-ids-soap — InDesign Server's SOAP as a service (PM-0022)
//!
//! A compatibility adapter (engine ADR 1325): the SOAP 1.1 interface
//! InDesign Server's clients speak, `RunScript`, `BeginSession` and
//! `EndSession`, as a [`paged_serve::Service`]. It holds what is InDesign
//! Server's alone and maps it onto paged's generic core:
//!
//! - [`codec`]: the document/literal envelopes read on `quick-xml` and
//!   written with the engine's one XML escaping (`paged_fmt::xml`), faults
//!   for malformed messages, results typed with `xsi:type` from
//!   [`paged_compat_ids_dom::IdsValue`];
//! - [`wsdl`]: the service description, written for paged;
//! - [`script`]: which language and source a `RunScript` names, run through
//!   [`paged_compat_ids_dom::run`] on the instance's document host
//!   ([`paged_host_api::DocumentHost`]), a `scriptFile` read through the
//!   host's sandbox; `paged ids run` runs scripts through the same function;
//! - [`SoapService`]: sessions bound to the connection that began them (a
//!   slot of `paged-serve`'s connection), the documented error when a
//!   header names another connection's session, and the calls queued on
//!   the server's one instance;
//! - [`flags`]: InDesign Server's single-dash command line.
//!
//! It has no HTTP code of its own: the server, the connections and the
//! instances are `paged-serve`'s. Nothing outside the `paged-compat-*`
//! layer depends on it but the `paged` binary that assembles it.

pub mod codec;
pub mod flags;
pub mod script;
mod service;
pub mod wsdl;

use std::sync::Arc;

use paged_serve::{Config, Log, Pool, PoolConfig, Routes, Server, ServerHandle};

pub use service::{Host, Options, SoapService};

/// Start InDesign Server's SOAP interface as `flags` ask: one instance whose
/// host `factory` builds (on the instance's thread; again after a call
/// panicked), the service on every path of the port, the WSDL at
/// `GET /service?wsdl`.
pub fn start<F>(flags: &flags::Flags, factory: F, log: Log) -> std::io::Result<ServerHandle>
where
    F: Fn() -> Result<Host, String> + Send + Sync + 'static,
{
    let pool = Pool::start(
        PoolConfig {
            name: "ids-instance".into(),
            instances: 1,
            queue: 64,
        },
        factory,
    )
    .map_err(std::io::Error::other)?;
    let service = Arc::new(SoapService::new(pool, Options::default()));
    Server::new(Config {
        log,
        ..Config::default()
    })
    .listen(
        (flags.bind.as_str(), flags.port),
        Routes::new().fallback(service),
    )?
    .start()
}
