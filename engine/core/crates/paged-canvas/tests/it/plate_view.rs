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

//! Engine ADR 1391 — the separations plate view through the canvas: the
//! plate raster a snapshot draws, the screen's plates by the view
//! settings, the ink at a point, and the Ink Manager's routing.

use std::io::Write;

use paged_canvas::view::{PlateViewMode, PlateViewSettings, ViewSettings};
use paged_canvas::{
    render_snapshot, render_snapshot_request, CanvasModel, CanvasOptions, Mutation, PageId,
    SnapshotRequest,
};
use paged_mutate::Value;
use paged_wire::VirtualTarget;

/// The spot red's swatch, as InDesign writes a spot defined in CMYK.
const WARM_RED: &str = r#"<Color Self="Color/pms" Model="Spot" Space="CMYK" ColorValue="0 91 76 0" AlternateSpace="CMYK" AlternateColorValue="0 91 76 0" Name="Warm Red"/>"#;

/// A 400 pt page: process cyan over its top half, a spot red (alternate
/// 0/91/76/0) over its bottom half.
fn plates_idml() -> Vec<u8> {
    plates_idml_with(WARM_RED)
}

/// [`plates_idml`] with the spot red's swatch given.
fn plates_idml_with(spot: &str) -> Vec<u8> {
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        let ns = "http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging";
        let files = [
            (
                "mimetype",
                "application/vnd.adobe.indesign-idml-package".to_string(),
            ),
            (
                "META-INF/container.xml",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#
                    .to_string(),
            ),
            (
                "designmap.xml",
                format!(
                    r#"<?xml version="1.0" encoding="UTF-8"?>
<Document DOMVersion="13.1" Self="d1">
<idPkg:Graphic src="Resources/Graphic.xml" xmlns:idPkg="{ns}"/>
<idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="{ns}"/>
</Document>"#
                ),
            ),
            (
                "Resources/Graphic.xml",
                format!(
                    r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Graphic xmlns:idPkg="{ns}" DOMVersion="13.1">
<Color Self="Color/cyan" Model="Process" Space="CMYK" ColorValue="100 0 0 0" Name="Process Cyan"/>
{spot}
</idPkg:Graphic>"#
                ),
            ),
            (
                "Spreads/Spread_s1.xml",
                format!(
                    r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="{ns}" DOMVersion="13.1">
<Spread Self="s1" PageCount="1">
<Page Self="p1" Name="1" GeometricBounds="0 0 400 400" ItemTransform="1 0 0 1 0 0"/>
<Rectangle Self="r1" FillColor="Color/cyan" GeometricBounds="0 0 200 400" ItemTransform="1 0 0 1 0 0"/>
<Rectangle Self="r2" FillColor="Color/pms" GeometricBounds="200 0 400 400" ItemTransform="1 0 0 1 0 0"/>
</Spread></idPkg:Spread>"#
                ),
            ),
        ];
        for (name, text) in files {
            zip.start_file(name, opts).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }
    buf
}

fn model() -> CanvasModel {
    CanvasModel::load("doc-1", &plates_idml(), CanvasOptions::default()).expect("load")
}

fn page() -> PageId {
    PageId("p1".into())
}

fn gray(plates: &[&str]) -> PlateViewSettings {
    PlateViewSettings {
        plates: plates.iter().map(|p| p.to_string()).collect(),
        mode: PlateViewMode::Gray,
    }
}

/// The plate raster at 18 dpi (100 × 100 px), as straight RGBA.
fn plate_raster(model: &CanvasModel, spec: &PlateViewSettings) -> Vec<u8> {
    let page = page();
    let snap = render_snapshot_request(
        model,
        &SnapshotRequest {
            dpi: Some(18.0),
            format: paged_canvas::snapshot::SnapshotFormat::Rgba,
            plates: Some(spec),
            ..SnapshotRequest::page(&page, 100)
        },
    )
    .expect("plate raster");
    assert_eq!((snap.width_px, snap.height_px), (100, 100));
    snap.rgba
}

fn red_at(rgba: &[u8], x: usize, y: usize) -> u8 {
    rgba[(y * 100 + x) * 4]
}

#[test]
#[allow(non_snake_case)]
fn a_plate_raster_leaves_out_what_its_plate_does_not_carry__feat__editor_shell_panels_separations()
{
    let model = model();
    // The cyan half on the cyan plate is solid; on the magenta plate it is gone.
    assert!(red_at(&plate_raster(&model, &gray(&["cyan"])), 50, 25) < 10);
    assert!(red_at(&plate_raster(&model, &gray(&["magenta"])), 50, 25) > 245);
    // The spot red is its own plate: on it, not on magenta or cyan.
    assert!(red_at(&plate_raster(&model, &gray(&["Color/pms"])), 50, 75) < 10);
    assert!(red_at(&plate_raster(&model, &gray(&["magenta"])), 50, 75) > 245);
    assert!(red_at(&plate_raster(&model, &gray(&["cyan"])), 50, 75) > 245);
}

#[test]
#[allow(non_snake_case)]
fn the_screen_draws_the_plates_its_view_settings_name__feat__editor_shell_panels_separations() {
    let mut model = model();
    let composite = render_snapshot(&model, &page(), 100).expect("composite");
    // Composite cyan: no red light.
    assert!(composite.rgba[(25 * 100 + 50) * 4] < 60);
    model
        .set_view_settings(ViewSettings {
            plates: Some(gray(&["magenta"])),
            ..ViewSettings::default()
        })
        .expect("view settings");
    let shown = render_snapshot(&model, &page(), 100).expect("plates");
    assert!(
        shown.rgba[(25 * 100 + 50) * 4] > 245,
        "cyan is not on magenta"
    );
}

#[test]
#[allow(non_snake_case)]
fn the_ink_at_a_point_reads_the_plates__feat__editor_shell_panels_separations() {
    let model = model();
    let top = model.ink_at(&page(), (200.0, 100.0)).expect("a page");
    let tint = |r: &paged_canvas::channel::InkAtReading, id: &str| {
        r.plates
            .iter()
            .find(|p| p.ink_id == id)
            .map(|p| p.tint_pct)
            .unwrap_or(-1.0)
    };
    assert_eq!(
        top.plates
            .iter()
            .map(|p| p.ink_id.as_str())
            .collect::<Vec<_>>(),
        ["cyan", "magenta", "yellow", "black", "Color/pms"]
    );
    assert!((tint(&top, "cyan") - 100.0).abs() < 1.0);
    assert!(tint(&top, "Color/pms") < 1.0);
    assert!((top.total_pct - 100.0).abs() < 1.0);
    assert_eq!(top.unmeasured_pct, 0.0);
    let red = top.plates.iter().find(|p| p.is_spot).unwrap();
    assert_eq!(red.name, "Warm Red");

    let bottom = model.ink_at(&page(), (200.0, 300.0)).expect("a page");
    assert!((tint(&bottom, "Color/pms") - 100.0).abs() < 1.0);
    assert!(tint(&bottom, "magenta") < 1.0);
    assert!(model.ink_at(&PageId("nope".into()), (0.0, 0.0)).is_none());
}

#[test]
#[allow(non_snake_case)]
fn a_spot_converted_to_process_separates_on_the_process_plates__feat__editor_shell_panels_ink_manager(
) {
    let mut model = model();
    let before = model.ink_coverage();
    assert!(before[0].plates.iter().any(|p| p.ink_id == "Color/pms"));
    let outcome = model
        .apply_mutation(&Mutation::SetInkSetting {
            spot_id: "Color/pms".into(),
            convert_to_process: true,
            alias_to: None,
        })
        .expect("ink setting");
    // The composite does not change: no page to redraw.
    assert!(outcome.page_ids.is_empty());
    let at = model.ink_at(&page(), (200.0, 300.0)).expect("a page");
    assert!(at.plates.iter().all(|p| p.ink_id != "Color/pms"));
    let tint = |id: &str| at.plates.iter().find(|p| p.ink_id == id).unwrap().tint_pct;
    assert!((tint("magenta") - 91.0).abs() < 1.5, "{}", tint("magenta"));
    assert!((tint("yellow") - 76.0).abs() < 1.5, "{}", tint("yellow"));
    // The coverage reads the same routing.
    let after = model.ink_coverage();
    assert!(after[0].plates.iter().all(|p| p.ink_id != "Color/pms"));
    assert!(after[0].plates.iter().any(|p| p.ink_id == "yellow"));
}

/// Engine ADR 1520 — a setting is one undo step, whichever of its two
/// spellings wrote it: its own mutation, or a `Set` of its property.
#[test]
fn a_setting_is_one_undo_step_however_it_is_written() {
    let ink = |m: &CanvasModel| {
        let at = m.ink_at(&page(), (200.0, 300.0)).expect("a page");
        at.plates.iter().any(|p| p.ink_id == "Color/pms")
    };
    let settings = [
        Mutation::SetInkSetting {
            spot_id: "Color/pms".into(),
            convert_to_process: true,
            alias_to: None,
        },
        Mutation::Set {
            address: VirtualTarget::Swatch {
                swatch_id: "Color/pms".into(),
            }
            .into(),
            path: "convertToProcess".into(),
            value: Value::Bool(true),
        },
    ];
    for setting in settings {
        let mut model = model();
        model.apply_mutation(&setting).expect("the setting");
        assert_eq!(model.applied_log_len(), 1, "{setting:?}");
        assert!(!ink(&model), "{setting:?}");
        model.undo().expect("undo");
        assert!(ink(&model), "{setting:?}");
        assert_eq!(model.applied_log_len(), 0, "{setting:?}");
        model.redo().expect("redo");
        assert!(!ink(&model), "{setting:?}");
    }
    // One the host opens the document with is part of opening it.
    let mut opened = model();
    opened
        .apply_opening_setting(&Mutation::SetUseStandardLabForSpots { enabled: true })
        .expect("the setting");
    assert_eq!(opened.applied_log_len(), 0);
    assert!(opened.undo().is_none());
    // The settings of the whole document, by their own mutations.
    for setting in [
        Mutation::SetUseStandardLabForSpots { enabled: true },
        Mutation::SetProofSetup {
            profile_name: None,
            simulate_paper_white: false,
            intent: None,
        },
        Mutation::SetColorSettings {
            cmyk_profile_name: None,
            rgb_policy: None,
            intent: Some("Perceptual".into()),
            bpc: Some(false),
            output_intent_profile_name: None,
        },
    ] {
        let mut model = model();
        let before = format!("{:?}", model.document_meta());
        model.apply_mutation(&setting).expect("the setting");
        assert_eq!(model.applied_log_len(), 1, "{setting:?}");
        model.undo().expect("undo");
        assert_eq!(format!("{:?}", model.document_meta()), before);
    }
}

#[test]
#[allow(non_snake_case)]
fn a_screen_showing_plates_redraws_when_an_ink_setting_changes__feat__editor_shell_panels_separations(
) {
    let mut model = model();
    model
        .set_view_settings(ViewSettings {
            plates: Some(gray(&["Color/pms"])),
            ..ViewSettings::default()
        })
        .expect("view settings");
    let key = model.plate_view_key();
    assert!(key.is_some());
    let outcome = model
        .apply_mutation(&Mutation::SetInkSetting {
            spot_id: "Color/pms".into(),
            convert_to_process: true,
            alias_to: None,
        })
        .expect("ink setting");
    assert_eq!(outcome.page_ids, vec![page()]);
    assert_ne!(
        model.plate_view_key(),
        key,
        "the scene key follows the routing"
    );
    // The converted spot leaves its own plate empty.
    let shown = render_snapshot(&model, &page(), 100).expect("plates");
    assert!(shown.rgba[(75 * 100 + 50) * 4] > 245);
}

/// A spot defined in CMYK without an alternate (the editor's swatch
/// editor writes none) is still an ink: its value is its alternate.
#[test]
#[allow(non_snake_case)]
fn a_spot_without_an_alternate_keeps_its_plate__feat__editor_shell_panels_separations() {
    let bare = WARM_RED.replace(
        r#" AlternateSpace="CMYK" AlternateColorValue="0 91 76 0""#,
        "",
    );
    assert_ne!(bare, WARM_RED);
    let model = CanvasModel::load("doc-1", &plates_idml_with(&bare), CanvasOptions::default())
        .expect("load");
    let at = model.ink_at(&page(), (200.0, 300.0)).expect("a page");
    let red = at.plates.iter().find(|p| p.ink_id == "Color/pms");
    assert!(
        red.is_some_and(|p| (p.tint_pct - 100.0).abs() < 1.0),
        "{at:?}"
    );
}
