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
//! against their connection and bound to an instance, scripts run on the
//! instance.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;
use std::time::Duration;

use paged_compat_ids_dom::RunBudget;
use paged_host_api::DocumentHost;
use paged_serve::{
    Affinity, CallError, ConnectionCtx, Pool, Rejection, Request, Response, Service, Sticky,
};

use crate::codec::{self, Fault, Operation};
use crate::worker::{answer, Call};
use crate::wsdl;

/// What an instance owns: the document host scripts run against.
pub type Host = Box<dyn DocumentHost>;

/// The session a connection opened: the slot `BeginSession` fills and
/// `EndSession` (or the connection's end) empties. It holds its instance:
/// the session's calls run there.
#[derive(Debug)]
struct Session {
    id: u32,
    sticky: Sticky,
}

/// The service's settings.
#[derive(Debug, Clone)]
pub struct Options {
    /// Each script run's budget.
    pub budget: RunBudget,
    /// The largest request a client may send.
    pub max_body: usize,
    /// The server's per-call limit, for the fault that says it was reached.
    pub script_timeout: Option<Duration>,
}

impl Default for Options {
    fn default() -> Self {
        Options {
            budget: RunBudget::default(),
            max_body: 64 * 1024 * 1024,
            script_timeout: None,
        }
    }
}

/// InDesign Server's SOAP interface as a service (engine ADRs 1325, 1328).
pub struct SoapService {
    pool: Pool,
    options: Options,
    next_session: Arc<AtomicU32>,
    /// The one instance this service's port serves (`--port-per-instance`).
    instance: Option<usize>,
}

impl SoapService {
    /// The service over `pool`'s instances.
    pub fn new(pool: Pool, options: Options) -> SoapService {
        SoapService {
            pool,
            options,
            next_session: Arc::new(AtomicU32::new(1)),
            instance: None,
        }
    }

    /// The service of instance `i`'s own port; the session IDs are shared
    /// with the services it was cloned from.
    pub fn for_instance(&self, i: usize) -> SoapService {
        SoapService {
            pool: self.pool.clone(),
            options: self.options.clone(),
            next_session: self.next_session.clone(),
            instance: Some(i),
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

    /// The fault a call that gave no answer is told.
    fn call_failed(&self, error: CallError) -> Response {
        let fault = |text: String| Self::fault(&Fault::server(text));
        match error {
            CallError::Busy => fault(
                "the server is busy: every instance is working and the queue is full; retry later"
                    .into(),
            )
            .with_status(503),
            CallError::Panicked(why) => {
                eprintln!("paged ids serve: a script run panicked: {why}");
                fault("the instance failed on this call (an internal error); it was restarted, and the documents it held are closed".into())
            }
            CallError::Crashed(how) => fault(format!(
                "the instance crashed on this call ({how}); it was restarted, and the documents it held are closed"
            )),
            CallError::TimedOut => fault(format!(
                "the call ran past the server's time limit{}; the instance was stopped and restarted, and the documents it held are closed",
                self.options
                    .script_timeout
                    .map(|t| format!(" of {} s", t.as_secs_f64()))
                    .unwrap_or_default()
            )),
            CallError::Restarted => fault(
                "the instance this session runs on was restarted since its last call; the documents it held are closed; the call did not run".into(),
            ),
            CallError::Stopped => fault("no instance is running".into()),
        }
    }

    fn begin(&self, conn: &mut ConnectionCtx) -> Response {
        let sticky = match self.instance {
            Some(i) => self.pool.stick_to(i),
            None => self.pool.stick(),
        };
        match sticky {
            Ok(sticky) => {
                let id = self.next_session.fetch_add(1, Ordering::Relaxed);
                conn.insert_slot(Session { id, sticky });
                Self::ok(codec::encode_begin_session(id))
            }
            Err(e) => self.call_failed(e),
        }
    }

    fn post(&self, request: &Request, conn: &mut ConnectionCtx) -> Response {
        let envelope = match codec::decode(&request.body) {
            Ok(e) => e,
            Err(fault) => return Self::fault(&fault),
        };
        let open = conn.slot::<Session>().map(|s| s.id);
        if let Some(target) = envelope.session_id {
            if let Some(err) = mismatch(open, target) {
                return Self::fault(&err);
            }
        }
        match envelope.operation {
            Operation::BeginSession => self.begin(conn),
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
                let call = Call {
                    params,
                    budget: self.options.budget,
                };
                let request = match serde_json::to_vec(&call) {
                    Ok(r) => r,
                    Err(e) => return Self::fault(&Fault::server(e.to_string())),
                };
                // A connection's session keeps its calls on its instance;
                // without one, a port of an instance's own sends them there,
                // else the first free instance takes them.
                let out = match (conn.slot::<Session>(), self.instance) {
                    (Some(session), _) => self.pool.call_sticky(&mut session.sticky, request),
                    (None, Some(i)) => self.pool.call_on(Affinity::Instance(i), request),
                    (None, None) => self.pool.call(request),
                };
                match out.map(|bytes| answer(&bytes)) {
                    Ok(Ok(ran)) => Self::ok(codec::encode_run_script(&ran.response)),
                    Ok(Err(why)) => Self::fault(&Fault::server(why)),
                    Err(e) => self.call_failed(e),
                }
            }
        }
    }
}

/// The error of a header or `EndSession` naming `target` on a connection
/// whose session is `open`; `None` when they agree.
fn mismatch(open: Option<u32>, target: u32) -> Option<Fault> {
    match open {
        Some(id) if id == target => None,
        Some(id) => Some(Fault::client(format!(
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
