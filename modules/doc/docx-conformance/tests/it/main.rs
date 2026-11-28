//! The integration tests of `docx-conformance`, built as one test binary: one link,
//! and on macOS one first-run malware scan, instead of one per file.
//! Each file in this directory is a module; nextest still runs every test in
//! its own process. A new test file goes here and gets a `mod` line below.

#[path = "../support/layout.rs"]
mod layout;

mod annual_report;
mod breaks;
mod charts;
mod columns;
mod conformance;
mod container_bytes;
mod continuous;
mod crop_saveback;
mod drop_cap;
mod embedded_fonts;
mod equations;
mod feature_evidence;
mod files;
mod first_fit;
mod floats;
mod footnote_numbering;
mod headers;
mod keeps;
mod line_breaks;
mod line_spacing;
mod merge_fields;
mod mixed_sizes;
mod objects;
mod paragraph_spacing;
mod picture_effects;
mod pictures;
mod poi_corpus;
mod reach;
mod real_docx;
mod real_word_corpus;
mod review;
mod run_specials;
mod save_back;
mod sections;
mod shapes;
mod smartart;
mod structure;
mod structure_saveback;
mod symbols;
mod tall_rows;
mod template_fields;
mod theme_saveback;
mod w0_losses;
mod w4b;
mod word_opencheck;
mod wordart;
mod written;
