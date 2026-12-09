//! The integration tests of `paged-export-pdf`, built as one test binary: one link,
//! and on macOS one first-run malware scan, instead of one per file.
//! Each file in this directory is a module; nextest still runs every test in
//! its own process. A new test file goes here and gets a `mod` line below.

mod anchored_effects;
mod appearance;
mod blend_modes_27;
mod bookmarks;
mod clip_groups;
mod cmyk_image;
mod comments;
mod effect_stack;
mod effects_export;
mod export_x4;
mod feathered_picture;
mod feathered_stroke_and_text;
mod fill_rule;
mod image_adjustments;
mod indesign_pdfx;
mod links;
mod mesh_fill;
mod opacity_mask;
mod overprint_black;
mod paint_v2;
mod pattern_paint;
mod pdf_fragments;
mod pdfx;
mod pdfx_check;
mod placed_eps;
mod placed_svg;
mod scene_layer_effects;
mod symbols;
mod tagged_styles;
mod tagged_tables;
mod text_layer;
mod transparency_groups;
mod user_unit;
mod vector_effects;
