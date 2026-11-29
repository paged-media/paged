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

//! What a damaged file makes a decoder ask for: the largest single
//! allocation each call requests, recorded by this binary's allocator on
//! the calling thread. A request past [`REFUSED`] is recorded and refused
//! (a null pointer), so a test never really allocates it: a fallible
//! reservation then fails, an infallible one aborts the run.
//!
//! The `__feat__images_graphics_format_extensions` suffix links the tests
//! to the `images-graphics.format-extensions` feature row (see
//! `tests/it/main.rs`). The cases are AVIF's, so a build without the
//! decoder has none.
#![cfg(feature = "avif")]
#![allow(non_snake_case)]

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

/// Requests past this are refused.
const REFUSED: usize = 256 << 20;

struct Recording;

thread_local! {
    static LARGEST: Cell<usize> = const { Cell::new(0) };
}

fn note(size: usize) {
    let _ = LARGEST.try_with(|l| l.set(l.get().max(size)));
}

// SAFETY: every call is forwarded to `System` unchanged, except that a
// request past `REFUSED` returns null, which `GlobalAlloc` allows.
unsafe impl GlobalAlloc for Recording {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        note(layout.size());
        if layout.size() > REFUSED {
            return std::ptr::null_mut();
        }
        // SAFETY: the caller's contract, passed on.
        unsafe { System.alloc(layout) }
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        note(layout.size());
        if layout.size() > REFUSED {
            return std::ptr::null_mut();
        }
        // SAFETY: the caller's contract, passed on.
        unsafe { System.alloc_zeroed(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        // SAFETY: the caller's contract, passed on.
        unsafe { System.dealloc(ptr, layout) }
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        note(new_size);
        if new_size > REFUSED {
            return std::ptr::null_mut();
        }
        // SAFETY: the caller's contract, passed on.
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static ALLOCATOR: Recording = Recording;

/// The result of `f` and the largest allocation it requested.
fn largest<T>(f: impl FnOnce() -> T) -> (T, usize) {
    LARGEST.with(|l| l.set(0));
    let out = f();
    (out, LARGEST.with(Cell::get))
}

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(format!(
        "{}/tests/fixtures/{name}",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap()
}

/// The fuzzer's finding (`fuzz/regressions/raster-avif-mdat-past-end.avif`):
/// a 558-byte AVIF whose `mdat` box declares 0x8600_0088 bytes, which the
/// container reader reserved in full before reading the 128 that are
/// there. This is the 10-bit fixture with that one size field.
#[test]
fn an_avif_box_past_the_end_asks_for_nothing_it_does_not_hold__feat__images_graphics_format_extensions(
) {
    let mut bytes = fixture("bars-420-10bit.avif");
    assert_eq!(&bytes[0x1aa..0x1ae], b"mdat");
    let (_, sound) = largest(|| paged_raster::decode_rgba8(&bytes, Some(64)).unwrap());
    bytes[0x1a6] = 0x86;
    let (probed, probe_asked) = largest(|| paged_raster::probe(&bytes));
    let (decoded, decode_asked) = largest(|| paged_raster::decode_rgba8(&bytes, Some(64)));
    for asked in [probe_asked, decode_asked] {
        assert!(
            asked <= sound.max(64 << 10),
            "asked for {asked} bytes (the sound file: {sound})"
        );
    }
    let err = decoded.unwrap_err().to_string();
    assert!(err.contains("runs past the end"), "{err}");
    assert!(probed.is_err());
}
