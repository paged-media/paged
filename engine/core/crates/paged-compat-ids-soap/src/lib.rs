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
//!   slot of `paged-serve`'s connection) and to an instance (a session's
//!   calls run there), the documented error when a header names another
//!   connection's session, and the calls on the server's instances;
//! - [`worker`]: the instance's side of a call, on a thread or in a child
//!   process: the call as JSON, the startup scripts, the server settings;
//! - [`flags`]: InDesign Server's command line, every flag mapped onto
//!   paged's server or refused (engine ADR 1328,
//!   `docs/automation/ids-flags.md`).
//!
//! It has no HTTP code of its own: the server, the connections and the
//! instances are `paged-serve`'s. Nothing outside the `paged-compat-*`
//! layer depends on it but the `paged` binary that assembles it.

pub mod codec;
pub mod flags;
pub mod script;
mod service;
pub mod worker;
pub mod wsdl;

use std::net::SocketAddr;
use std::sync::Arc;

use paged_compat_ids_dom::RunBudget;
use paged_serve::{
    AdminAccess, Config, EventLog, Isolation, Log, Pool, PoolConfig, Routes, Server, ServerHandle,
};

pub use service::{Host, Options, SoapService};

/// Where the server's logs go: one line per request, one per instance
/// event.
#[derive(Debug, Clone, Default)]
pub struct Logs {
    pub requests: Log,
    pub events: EventLog,
}

/// A running `paged ids serve`.
pub struct Started {
    pub server: ServerHandle,
    pub pool: Pool,
    /// The SOAP listeners: one, or one per instance (`--port-per-instance`).
    pub soap: Vec<SocketAddr>,
    /// The admin endpoint (`-adminport`).
    pub admin: Option<SocketAddr>,
}

/// The budget of a script the server runs: no wall clock unless
/// `--script-timeout` sets one (InDesign Server sets none), the work budget
/// of every run (engine ADR 1319).
pub fn budget(flags: &flags::Flags) -> RunBudget {
    RunBudget {
        wall_clock_ms: flags.script_timeout.map(|t| t.as_millis() as u64),
        ..RunBudget::default()
    }
}

/// Start InDesign Server's SOAP interface as `flags` ask: the instances
/// (`--instances`, isolated as `isolation` says, each building its worker
/// with [`worker::worker`]), the service on every path of the port (or of
/// each instance's port), the WSDL at `GET /service?wsdl`, and the admin
/// endpoint on `-adminport` (on loopback unless `--admin-bind` says
/// otherwise, keyed by `--admin-key-file`; engine ADR 1366).
pub fn start(flags: &flags::Flags, isolation: Isolation, logs: Logs) -> std::io::Result<Started> {
    // Refused before anything starts: an admin endpoint off loopback
    // without a key.
    let access = flags
        .admin_port
        .map(|_| AdminAccess::new(flags.admin_bind.clone(), flags.admin_key_file.as_deref()))
        .transpose()
        .map_err(std::io::Error::other)?;
    let pool = Pool::start(
        PoolConfig {
            name: "ids-instance".into(),
            instances: flags.instances,
            queue: flags.queue,
            call_timeout: flags.script_timeout.map(paged_serve::kill_after),
            spares: flags.spares,
            events: logs.events.clone(),
            ..PoolConfig::default()
        },
        isolation,
    )
    .map_err(std::io::Error::other)?;
    let service = SoapService::new(
        pool.clone(),
        Options {
            budget: budget(flags),
            script_timeout: flags.script_timeout,
            ..Options::default()
        },
    );
    let mut server = Server::new(Config {
        log: logs.requests,
        ..Config::default()
    });
    let mut soap = 1;
    if flags.port_per_instance {
        soap = flags.instances;
        for k in 0..flags.instances {
            let port = if flags.port == 0 {
                0
            } else {
                u16::try_from(usize::from(flags.port) + k).map_err(|_| {
                    std::io::Error::other(format!("port {} + {k} is past 65535", flags.port))
                })?
            };
            server = server.listen(
                (flags.bind.as_str(), port),
                Routes::new().fallback(Arc::new(service.for_instance(k))),
            )?;
        }
    } else {
        server = server.listen(
            (flags.bind.as_str(), flags.port),
            Routes::new().fallback(Arc::new(service)),
        )?;
    }
    let mut admin = None;
    if let (Some(port), Some(access)) = (flags.admin_port, &access) {
        let about = serde_json::json!({
            "command": "paged ids serve",
            "port": flags.port,
            "portPerInstance": flags.port_per_instance,
            "configuration": flags.configuration,
            "host": flags.host,
            "home": flags.home_dir(),
            "scriptTimeout": flags.script_timeout.map(|t| t.as_secs_f64()),
        });
        let (with_admin, endpoint) = server.admin(access, port, about, vec![pool.clone()])?;
        server = with_admin;
        admin = Some(endpoint);
    }
    let server = server.start()?;
    if let Some(admin) = &admin {
        admin.stop_with(server.stopper());
    }
    let addrs = server.local_addrs().to_vec();
    Ok(Started {
        pool,
        soap: addrs[..soap].to_vec(),
        admin: admin.map(|_| addrs[soap]),
        server,
    })
}
