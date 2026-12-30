//! The integration tests of `paged-cli`, built as one test binary: one link,
//! and on macOS one first-run malware scan, instead of one per file.
//! Each file in this directory is a module; nextest still runs every test in
//! its own process. A new test file goes here and gets a `mod` line below.

mod authoring_chain;
mod catalogue;
mod cli_script_parity;
mod cli_surface;
mod comments_cli;
mod data_cli;
mod engine_serve;
mod golden;
mod golden_document;
mod golden_hosts;
mod golden_jobs;
mod golden_links;
mod golden_read;
mod golden_xml;
mod ids_links;
// The InDesign conformance harness (engine ADRs 1326, 1327), shared with
// paged-compat-ids-dom's replay; ids_surfaces runs it over this binary's
// surfaces.
#[allow(dead_code)]
#[path = "../../../paged-compat-ids-dom/tests/conformance/harness.rs"]
mod ids_harness;
mod ids_surfaces;
mod invoke_surface;
mod isolation;
mod jobs_surfaces;
mod library_sync;
mod mcp_stdio;
mod object_surface;
mod other_files;
mod package_folder;
mod pdf_flags;
mod place_image;
mod publication_fixture;
mod query_cli;
mod read_surface;
mod repeat_group;
mod repo_digest;
mod script_conformance;
mod script_conformance_pairs;
mod session_compat;
mod session_role;
mod session_subcommand;
mod soak;
mod surface_outputs;
mod template;
mod web_frames;
