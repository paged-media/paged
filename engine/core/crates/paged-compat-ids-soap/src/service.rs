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

//! The SOAP service on `paged-serve`: requests decoded, sessions checked
//! against their connection, scripts run on the instance.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

use paged_compat_ids_dom::RunBudget;
use paged_host_api::DocumentHost;
use paged_serve::{CallError, ConnectionCtx, Pool, Rejection, Request, Response, Service};

use crate::codec::{self, Fault, Operation};
use crate::script;
use crate::wsdl;

/// What an instance owns: the document host scripts run against.
pub type Host = Box<dyn DocumentHost>;

/// The session a connection opened: the slot `BeginSession` fills and
/// `EndSession` (or the connection's end) empties.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Session(u32);

/// The service's settings.
#[derive(Debug, Clone)]
pub struct Options {
    /// Each script run's budget.
    pub budget: RunBudget,
    /// The largest request a client may send.
    pub max_body: usize,
}

impl Default for Options {
    fn default() -> Self {
        Options {
            budget: RunBudget::default(),
            max_body: 64 * 1024 * 1024,
        }
    }
}

/// InDesign Server's SOAP interface as a service (engine ADR 1325).
pub struct SoapService {
    pool: Pool<Host>,
    options: Options,
    next_session: Arc<AtomicU32>,
}

impl SoapService {
    /// The service over `pool`'s instances.
    pub fn new(pool: Pool<Host>, options: Options) -> SoapService {
        SoapService {
            pool,
            options,
            next_session: Arc::new(AtomicU32::new(1)),
        }
    }

    fn fault(fault: &Fault) -> Response {
        // SOAP 1.1 §6.2: a fault is answered with status 500.
        Response::with_body(500, "text/xml; charset=utf-8", codec::encode_fault(fault))
    }

    fn ok(body: String) -> Response {
        Response::with_body(200, "text/xml; charset=utf-8", body)
    }

    fn wsdl(request: &Request) -> Response {
        let host = request.header("host").unwrap_or("localhost");
        Response::with_body(
            200,
            "text/xml; charset=utf-8",
            wsdl::wsdl(&wsdl::location_for_host(host)),
        )
    }

    fn post(&self, request: &Request, conn: &mut ConnectionCtx) -> Response {
        let envelope = match codec::decode(&request.body) {
            Ok(e) => e,
            Err(fault) => return Self::fault(&fault),
        };
        let open = conn.slot::<Session>().copied();
        if let Some(target) = envelope.session_id {
            if let Some(err) = mismatch(open, target) {
                return Self::fault(&err);
            }
        }
        match envelope.operation {
            Operation::BeginSession => {
                let id = self.next_session.fetch_add(1, Ordering::Relaxed);
                conn.insert_slot(Session(id));
                Self::ok(codec::encode_begin_session(id))
            }
            Operation::EndSession { session_id } => {
                let target = session_id.or(envelope.session_id);
                match (open, target) {
                    (Some(_), None) => {
                        conn.remove_slot::<Session>();
                        Self::ok(codec::encode_end_session(0))
                    }
                    (open, Some(target)) => match mismatch(open, target) {
                        Some(err) => Self::fault(&err),
                        None => {
                            conn.remove_slot::<Session>();
                            Self::ok(codec::encode_end_session(0))
                        }
                    },
                    (None, None) => Self::fault(&Fault::client(
                        "EndSession: this connection opened no session",
                    )),
                }
            }
            Operation::RunScript(params) => {
                let budget = self.options.budget;
                match self
                    .pool
                    .call(move |host: &mut Host| script::run(host.as_mut(), &params, budget))
                {
                    Ok(ran) => Self::ok(codec::encode_run_script(&ran.response)),
                    Err(CallError::Busy) => Self::fault(&Fault::server(
                        "the server is busy: every instance is working and the queue is full; retry later",
                    ))
                    .with_status(503),
                    Err(CallError::Panicked(why)) => {
                        eprintln!("paged ids serve: a script run panicked: {why}");
                        Self::fault(&Fault::server(
                            "the instance failed on this call (an internal error); it was restarted, and the documents it held are closed",
                        ))
                    }
                    Err(CallError::Stopped) => {
                        Self::fault(&Fault::server("no instance is running"))
                    }
                }
            }
        }
    }
}

/// The error of a header or `EndSession` naming `target` on a connection
/// whose session is `open`; `None` when they agree.
fn mismatch(open: Option<Session>, target: u32) -> Option<Fault> {
    match open {
        Some(Session(id)) if id == target => None,
        Some(Session(id)) => Some(Fault::client(format!(
            "Client opened session with ID {id} but the SOAP header targets session with ID {target}!"
        ))),
        None => Some(Fault::client(format!(
            "Client opened no session but the SOAP header targets session with ID {target}!"
        ))),
    }
}

trait WithStatus {
    fn with_status(self, status: u16) -> Self;
}

impl WithStatus for Response {
    fn with_status(mut self, status: u16) -> Self {
        self.status = status;
        self
    }
}

impl Service for SoapService {
    fn name(&self) -> &str {
        "ids-soap"
    }

    fn call(&self, request: Request, conn: &mut ConnectionCtx) -> Response {
        match request.method.as_str() {
            "GET" | "HEAD" if request.has_query_key("wsdl") => Self::wsdl(&request),
            "POST" => self.post(&request, conn),
            _ => Response::text(
                405,
                "POST a SOAP 1.1 envelope here, or GET ?wsdl for the service description",
            )
            .header("allow", "GET, POST"),
        }
    }

    fn max_body(&self) -> usize {
        self.options.max_body
    }

    fn reject(&self, why: &Rejection) -> Response {
        Self::fault(&Fault::client(why.to_string())).with_status(why.status())
    }
}
