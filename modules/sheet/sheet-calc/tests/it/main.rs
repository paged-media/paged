//! The integration tests of `sheet-calc`, built as one test binary: one link,
//! and on macOS one first-run malware scan, instead of one per file.
//! Each file in this directory is a module; nextest still runs every test in
//! its own process. A new test file goes here and gets a `mod` line below.

mod accel_equivalence;
mod dynamic_reference_order;
mod set_cells;
mod short_circuit;
mod text_folds;
mod volatile_dependents;
