//! The integration tests of `paged-model`, built as one test binary: one link,
//! and on macOS one first-run malware scan, instead of one per file.
//! Each file in this directory is a module; nextest still runs every test in
//! its own process. A new test file goes here and gets a `mod` line below.

mod constructors;
mod guides_on_pages;
mod numbering;
mod object_style_options;
mod read_gap_fields;
