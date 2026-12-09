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

//! Faults injected into an instance, for the tests of isolation and
//! supervision only: with `PAGED_SERVE_FAULTS=1` in the server's
//! environment (a test sets it; nothing else does), a call whose request
//! holds `paged-fault:<kind>` fails that way in the instance before its
//! worker sees it. A crash that a real script provokes is a bug to fix,
//! so the tests cannot rely on one; this gives them the crash itself.
//!
//! | Kind | What the instance does |
//! |---|---|
//! | `panic` | panics (caught: the call answers `Panicked`) |
//! | `abort` | aborts the process, as an out-of-memory abort does |
//! | `overflow` | recurses until the native stack overflows |
//! | `exit` | exits with status 3 |
//! | `hang` | sleeps for ever, answering nothing (the supervisor's timeout) |

use std::sync::OnceLock;

/// The environment variable that turns injection on (`1`).
pub const ENV: &str = "PAGED_SERVE_FAULTS";

/// The marker a request holds, followed by the kind.
pub const MARKER: &str = "paged-fault:";

fn enabled() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| std::env::var(ENV).is_ok_and(|v| v == "1"))
}

/// Say on standard error, once per process, that injection is on: a call
/// can then end its instance on purpose, which no production server wants
/// (engine ADR 1366). A pool calls it as it starts.
pub fn warn_when_on() {
    static SAID: OnceLock<()> = OnceLock::new();
    if enabled() {
        SAID.get_or_init(|| {
            eprintln!(
                "warning: {ENV}=1: a call that names a fault ends its instance on purpose \
                 (for the tests of isolation only; unset it in production)"
            );
        });
    }
}

/// The kind a request asks for, if it holds the marker.
fn kind(request: &[u8]) -> Option<&str> {
    let marker = MARKER.as_bytes();
    let at = request.windows(marker.len()).position(|w| w == marker)?;
    let rest = &request[at + marker.len()..];
    let end = rest
        .iter()
        .position(|b| !b.is_ascii_lowercase())
        .unwrap_or(rest.len());
    std::str::from_utf8(&rest[..end]).ok()
}

#[inline(never)]
#[allow(unconditional_recursion)]
fn overflow(depth: u64) -> u64 {
    let frame = [depth; 512];
    std::hint::black_box(&frame);
    overflow(depth + 1).wrapping_add(frame[7])
}

/// Fail as `request` asks, when injection is on; otherwise nothing.
pub fn inject(request: &[u8]) {
    if !enabled() {
        return;
    }
    match kind(request) {
        Some("panic") => panic!("an injected fault (paged-fault:panic)"),
        Some("abort") => std::process::abort(),
        Some("overflow") => {
            std::hint::black_box(overflow(0));
        }
        Some("exit") => std::process::exit(3),
        Some("hang") => loop {
            std::thread::sleep(std::time::Duration::from_secs(3600));
        },
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_marker_names_the_kind() {
        assert_eq!(
            kind(b"{\"script\":\"// paged-fault:abort\\n\"}"),
            Some("abort")
        );
        assert_eq!(kind(b"paged-fault:hang"), Some("hang"));
        assert_eq!(kind(b"nothing here"), None);
    }
}
