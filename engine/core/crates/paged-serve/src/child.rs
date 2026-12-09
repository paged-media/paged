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

//! Process isolation, the child's half: a process its supervisor started
//! connects back, builds its worker, and answers calls until the supervisor
//! goes. `paged`'s hidden instance subcommand calls [`serve_child`].

use std::net::TcpStream;
use std::panic::{catch_unwind, AssertUnwindSafe};

use crate::frame::{self, read_frame, write_frame};
use crate::pool::{build_warm, panic_text, BuildWorker, InstanceInfo};

/// The supervisor's address the child connects to.
pub const ENV_ADDR: &str = "PAGED_SERVE_CHILD";
/// The token the child proves itself with.
pub const ENV_TOKEN: &str = "PAGED_SERVE_TOKEN";
/// The pool's name.
pub const ENV_POOL: &str = "PAGED_SERVE_POOL";
/// The instance's index.
pub const ENV_INDEX: &str = "PAGED_SERVE_INSTANCE";
/// The instance's generation.
pub const ENV_GENERATION: &str = "PAGED_SERVE_GENERATION";

/// The exit status of a child whose call panicked (it answered first).
pub const EXIT_PANICKED: i32 = 70;

/// Who this child is, when a supervisor started it.
pub fn child_info() -> Option<InstanceInfo> {
    std::env::var(ENV_ADDR).ok()?;
    Some(InstanceInfo {
        pool: std::env::var(ENV_POOL).unwrap_or_default(),
        index: std::env::var(ENV_INDEX).ok()?.parse().ok()?,
        generation: std::env::var(ENV_GENERATION)
            .ok()
            .and_then(|g| g.parse().ok())
            .unwrap_or(1),
    })
}

/// Serve as the instance a supervisor started: connect back, build the
/// worker with `factory`, answer calls until the supervisor closes the
/// connection. Answers the process's exit status: 0 when the supervisor
/// went, [`EXIT_PANICKED`] after a call panicked (answered first), 1 when
/// the worker could not be built or the process was not started by a
/// supervisor.
pub fn serve_child(factory: &BuildWorker<'_>) -> i32 {
    let (Some(info), Ok(addr), Ok(token)) = (
        child_info(),
        std::env::var(ENV_ADDR),
        std::env::var(ENV_TOKEN),
    ) else {
        eprintln!("this command is started by a server's supervisor, not by hand");
        return 1;
    };
    let mut stream = match TcpStream::connect(&addr) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("connecting to the supervisor at {addr}: {e}");
            return 1;
        }
    };
    let _ = stream.set_nodelay(true);
    if write_frame(&mut stream, frame::HELLO, token.as_bytes()).is_err() {
        return 1;
    }
    let (mut worker, warm_ms) = match build_warm(factory, &info) {
        Ok(w) => w,
        Err(e) => {
            let _ = write_frame(&mut stream, frame::START_FAILED, e.as_bytes());
            return 1;
        }
    };
    // READY carries the warm-up's time, for the instance's log.
    let warm = format!("{warm_ms:.1}");
    if write_frame(&mut stream, frame::READY, warm.as_bytes()).is_err() {
        return 1;
    }
    loop {
        let request = match read_frame(&mut stream) {
            Ok((frame::CALL, request)) => request,
            // The supervisor went (or spoke out of turn): nothing to answer.
            _ => return 0,
        };
        let outcome = catch_unwind(AssertUnwindSafe(|| {
            crate::faults::inject(&request);
            worker.call(&request)
        }));
        match outcome {
            Ok(answer) => {
                if write_frame(&mut stream, frame::ANSWER, &answer).is_err() {
                    return 0;
                }
            }
            Err(p) => {
                // The worker may be half-changed: say so, and end; the
                // supervisor starts a fresh process.
                let _ = write_frame(
                    &mut stream,
                    frame::PANICKED,
                    panic_text(p.as_ref()).as_bytes(),
                );
                return EXIT_PANICKED;
            }
        }
    }
}
