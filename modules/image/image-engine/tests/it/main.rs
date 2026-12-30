#![allow(non_snake_case)]
//! The integration tests of `image-engine`, built as one test binary: one link,
//! and on macOS one first-run malware scan, instead of one per file.
//! Each file in this directory is a module; nextest still runs every test in
//! its own process. A new test file goes here and gets a `mod` line below.

mod actions;
mod brush_engine;
mod brush_photoshop;
mod encode_opt;
mod ingest;
mod ingest_16bit;
mod ingest_formats;
mod object;
mod object_schema;
mod psd_write;
mod stroke_tapes;
