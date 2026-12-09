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

//! Engine ADR 1357 — Overprint `[Black]`: with the document's preference on
//! (InDesign's default) the PDF sets the overprint state on the column
//! strokes and fills the `strokes-fills` sample paints in `[Black]`; off, it
//! sets it on nothing. The build's list is the same either way: output
//! applies the preference. Engine ADR 1377 — converted to sRGB, the same
//! black is RGB black where the export asks for it.

use paged_compose::{Color, DisplayCommand, Paint};
use paged_export_pdf::{
    export_pdf, ColorDestination, ExportColorPolicy, ExportInkSettings, ExportInput, ExportOptions,
    ExportProfiles, PdfStandard,
};
use paged_renderer::pipeline::{self, FontTable, PipelineOptions};

fn exported(preference: Option<bool>) -> (lopdf::Document, usize) {
    let options = ExportOptions {
        standard: PdfStandard::Pdf17,
        ..Default::default()
    };
    exported_with(preference, options)
}

fn exported_with(preference: Option<bool>, options: ExportOptions) -> (lopdf::Document, usize) {
    let bytes = paged_gen::write_idml(&paged_gen::samples::strokes_fills::build()).unwrap();
    let mut document = idml_import::import_idml_doc(&bytes).unwrap();
    document.designmap.document_preference.overprint_black = preference;
    let opts = PipelineOptions::default();
    let fonts = FontTable::build(&document, &opts);
    let mut doc = pipeline::build_document(&document, &opts).unwrap();
    // Without a CMYK profile the build paints RGB; paint the sample's black
    // as the black ink alone, as a build with one does.
    for cmd in doc
        .pages
        .iter_mut()
        .flat_map(|p| p.list.commands.iter_mut())
    {
        if let DisplayCommand::FillPath { paint, .. } | DisplayCommand::StrokePath { paint, .. } =
            cmd
        {
            if matches!(paint, Paint::Solid(c) if c.r == 0.0 && c.g == 0.0 && c.b == 0.0) {
                *paint = Paint::Cmyk {
                    c: 0.0,
                    m: 0.0,
                    y: 0.0,
                    k: 1.0,
                    // The profile's grey of black ink alone (11 % in sRGB).
                    rgb: Color {
                        r: 0.0122,
                        g: 0.0122,
                        b: 0.0122,
                        a: 1.0,
                    },
                    spot: None,
                };
            }
        }
    }
    let built = doc
        .pages
        .iter()
        .flat_map(|p| &p.list.commands)
        .filter(|c| matches!(c, DisplayCommand::FillPathOverprint { .. }))
        .count();
    let palette = document.palette.clone();
    let cmm = paged_color::IccCmm::new(None, paged_color::DisplaySetup::default());
    let input = ExportInput {
        doc: &doc,
        palette: &palette,
        fonts: Some(&fonts),
        cmm: &cmm,
        profiles: ExportProfiles {
            cmyk_working: None,
            output_intent: None,
            srgb: None,
        },
        inks: ExportInkSettings::default(),
        options,
        doc_bleed: [0.0; 4],
        doc_slug: [0.0; 4],
    };
    let pdf = export_pdf(input).expect("export").bytes;
    (
        lopdf::Document::load_mem(&pdf).expect("lopdf re-parse"),
        built,
    )
}

/// The graphics-state dictionaries that turn overprint on (`/OP true`).
fn overprint_states(doc: &lopdf::Document) -> usize {
    fn walk(o: &lopdf::Object, n: &mut usize) {
        let dict = match o {
            lopdf::Object::Dictionary(d) => d,
            lopdf::Object::Stream(s) => &s.dict,
            lopdf::Object::Array(a) => return a.iter().for_each(|o| walk(o, n)),
            _ => return,
        };
        if matches!(dict.get(b"OP"), Ok(lopdf::Object::Boolean(true))) {
            *n += 1;
        }
        dict.iter().for_each(|(_, o)| walk(o, n));
    }
    let mut n = 0;
    doc.objects.values().for_each(|o| walk(o, &mut n));
    n
}

#[test]
fn black_overprints_in_the_pdf_with_the_preference_on() {
    let (on, built_on) = exported(None);
    let (off, built_off) = exported(Some(false));
    assert!(
        overprint_states(&on) > 0,
        "[Black] sets the overprint state"
    );
    assert_eq!(overprint_states(&off), 0, "off: [Black] knocks out");
    assert_eq!(built_on, built_off, "the build's list does not change");
}

#[test]
fn full_black_is_rgb_black_where_the_srgb_export_asks() {
    let srgb = |rich_black| ExportOptions {
        standard: PdfStandard::Pdf17,
        color_policy: ExportColorPolicy::ConvertToDestination,
        destination: ColorDestination::Srgb,
        rich_black,
        ..Default::default()
    };
    let content = |doc: &lopdf::Document| -> String {
        doc.get_pages()
            .values()
            .map(|id| String::from_utf8_lossy(&doc.get_page_content(*id).unwrap()).into_owned())
            .collect()
    };
    let rich = content(&exported_with(Some(false), srgb(true)).0);
    let plain = content(&exported_with(Some(false), srgb(false)).0);
    assert!(rich.contains("0 0 0 rg"), "RGB black: {rich}");
    assert!(!plain.contains("0 0 0 rg"), "the profile's grey: {plain}");
    assert!(plain.contains("0.11"), "the profile's grey: {plain}");
}
