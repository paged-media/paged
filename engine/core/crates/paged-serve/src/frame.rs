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

//! The frames a supervisor and its child process exchange over their
//! private loopback connection: a length (four bytes, big-endian, counting
//! the kind and the payload), a kind byte, the payload.

use std::io::{self, Read, Write};

/// Child → supervisor: the token the supervisor handed the child.
pub(crate) const HELLO: u8 = 1;
/// Child → supervisor: the worker is built (startup done); calls may come.
pub(crate) const READY: u8 = 2;
/// Child → supervisor: the worker could not be built (the payload says why).
pub(crate) const START_FAILED: u8 = 3;
/// Supervisor → child: a call's request.
pub(crate) const CALL: u8 = 4;
/// Child → supervisor: the call's answer.
pub(crate) const ANSWER: u8 = 5;
/// Child → supervisor: the call panicked (the payload is the message); the
/// child exits after it.
pub(crate) const PANICKED: u8 = 6;

/// The largest frame either side reads: a call carries whole documents
/// (`paged serve` takes up to 256 MiB as base64 in JSON).
const MAX_FRAME: u32 = 1 << 30;

pub(crate) fn write_frame(w: &mut impl Write, kind: u8, payload: &[u8]) -> io::Result<()> {
    let len = u32::try_from(payload.len() + 1)
        .ok()
        .filter(|n| *n <= MAX_FRAME)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "a frame over 1 GiB"))?;
    w.write_all(&len.to_be_bytes())?;
    w.write_all(&[kind])?;
    w.write_all(payload)?;
    w.flush()
}

pub(crate) fn read_frame(r: &mut impl Read) -> io::Result<(u8, Vec<u8>)> {
    read_frame_within(r, MAX_FRAME)
}

/// A frame of at most `max` bytes: what a connection that has not proved
/// itself yet may send (nothing is allocated past it).
pub(crate) fn read_frame_within(r: &mut impl Read, max: u32) -> io::Result<(u8, Vec<u8>)> {
    let mut len = [0u8; 4];
    r.read_exact(&mut len)?;
    let len = u32::from_be_bytes(len);
    if len == 0 || len > max.min(MAX_FRAME) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("a frame of {len} bytes"),
        ));
    }
    let mut kind = [0u8; 1];
    r.read_exact(&mut kind)?;
    let mut payload = vec![0u8; len as usize - 1];
    r.read_exact(&mut payload)?;
    Ok((kind[0], payload))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_round_trip_and_a_bad_length_is_refused() {
        let mut buf = Vec::new();
        write_frame(&mut buf, CALL, b"abc").unwrap();
        write_frame(&mut buf, READY, b"").unwrap();
        let mut r = &buf[..];
        assert_eq!(read_frame(&mut r).unwrap(), (CALL, b"abc".to_vec()));
        assert_eq!(read_frame(&mut r).unwrap(), (READY, Vec::new()));
        assert!(read_frame(&mut r).is_err(), "the end of the stream");
        let mut big = Vec::new();
        write_frame(&mut big, HELLO, &[7u8; 300]).unwrap();
        assert_eq!(
            read_frame_within(&mut &big[..], 256).unwrap_err().kind(),
            io::ErrorKind::InvalidData,
            "a greeting larger than a token is refused before it is read"
        );
        let mut zero = &[0u8, 0, 0, 0][..];
        assert_eq!(
            read_frame(&mut zero).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
    }
}
