//! The integration tests of `sheet-js`, built as one test binary: one link,
//! and on macOS one first-run malware scan, instead of one per file.
//! Each file in this directory is a module; nextest still runs every test in
//! its own process. A new test file goes here and gets a `mod` line below.

mod cells;
mod csv_files;
mod dataset_snapshot;
mod doc_style_map;
mod fit;
mod input_language;
mod object_places;
mod objects;
mod page_binding;
mod page_doors;
mod page_drawn;
mod page_edits;
mod page_support;
mod page_table;
mod print;
mod sheets;
mod surface;
mod w2_annotations;
mod w2_cf_authoring;
mod w2_visual;
mod w3_shapes;
mod w5_files;
mod wave4_features;
mod wave6_format;
mod wave9_colors;
mod widths;
