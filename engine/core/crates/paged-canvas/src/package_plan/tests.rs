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

use super::*;

/// A licence-clear face with its OS/2 `fsType` set to `fs_type`.
fn face(fs_type: u16) -> ByteBuf {
    let mut b = include_bytes!("../../../../corpus/fonts/Inter.ttf").to_vec();
    let tables = u16::from_be_bytes([b[4], b[5]]) as usize;
    let os2 = (0..tables)
        .map(|i| 12 + 16 * i)
        .find(|&rec| &b[rec..rec + 4] == b"OS/2")
        .map(|rec| u32::from_be_bytes([b[rec + 8], b[rec + 9], b[rec + 10], b[rec + 11]]) as usize)
        .expect("Inter has an OS/2 table");
    b[os2 + 8..os2 + 10].copy_from_slice(&fs_type.to_be_bytes());
    ByteBuf(b)
}

fn input(query: PackagePlanQuery) -> PlanInput {
    PlanInput {
        query,
        idml: b"PK-idml".to_vec(),
        links: vec![
            PlanLink {
                file_name: "logo.png".into(),
                source_uri: "file:///art/logo.png".into(),
                bytes: Some(b"png".to_vec()),
            },
            PlanLink {
                file_name: "../../etc/photo.jpg".into(),
                source_uri: "file:///art/photo.jpg".into(),
                bytes: None,
            },
        ],
        lost: json!([{ "code": "idml.module.sheet", "message": "A sheet frame" }]),
        paged: Some(b"PK-paged".to_vec()),
        module_parts: vec!["paged/sheet/u1.json".into()],
        fonts_used: json!([{ "family": "Fraunces" }, { "family": "Locked Sans" }, { "family": "Gone" }]),
        faces: vec![
            PackageFace {
                family: "Fraunces".into(),
                style: None,
                file: None,
                from: None,
                bytes: face(0),
            },
            PackageFace {
                family: "Fraunces".into(),
                style: Some("Italic".into()),
                file: None,
                from: None,
                bytes: face(8),
            },
            PackageFace {
                family: "Locked Sans".into(),
                style: Some("Bold".into()),
                file: None,
                from: None,
                bytes: face(2),
            },
        ],
        inks: json!([{ "name": "PANTONE 186 C", "convertToProcess": false }]),
    }
}

fn paths(plan: &PackagePlan) -> Vec<&str> {
    plan.files.iter().map(|f| f.path.as_str()).collect()
}

/// The folder's layout, a face its licence keeps out named in the report,
/// a link with no file missing, and each file's bytes where the plan says.
#[test]
fn a_plan_lays_out_the_folder_and_reports_what_it_left_out() {
    let plan = plan(input(PackagePlanQuery {
        name: "Issue 04".into(),
        ..Default::default()
    }));
    assert_eq!(
        paths(&plan),
        [
            "Issue 04.idml",
            "Issue 04.paged",
            "Links/logo.png",
            "Document fonts/Fraunces.ttf",
            "Document fonts/Fraunces-Italic.ttf",
            "Instructions.txt",
            "Issue 04 Report.txt",
        ]
    );
    assert_eq!(plan.bytes_of(&plan.files[0]), b"PK-idml");
    assert_eq!(plan.bytes_of(&plan.files[2]), b"png");
    assert_eq!(plan.bytes_of(&plan.files[5]), INSTRUCTIONS.as_bytes());
    assert_eq!(plan.bytes_of(&plan.files[6]), plan.report_text.as_bytes());
    assert_eq!(plan.report["document"], "Issue 04.idml");
    assert_eq!(plan.report["paged"], "Issue 04.paged");
    let fonts: Vec<(&str, &str)> = plan.report["fonts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| (f["family"].as_str().unwrap(), f["status"].as_str().unwrap()))
        .collect();
    assert_eq!(
        fonts,
        [
            ("Fraunces", "copied"),
            ("Gone", "missing"),
            ("Locked Sans", "restricted")
        ]
    );
    let links = plan.report["links"].as_array().unwrap();
    assert_eq!(links[0]["status"], "written");
    assert_eq!(links[1]["fileName"], "photo.jpg");
    assert_eq!(links[1]["status"], "missing");
    let text = &plan.report_text;
    assert!(text.starts_with("Package report — Issue 04\n\nFonts: 3 used\n"));
    assert!(text.contains("    Locked Sans-Bold.ttf — licence restricts copying; not collected\n"));
    assert!(text.contains("  PANTONE 186 C\n"));
    assert!(text.contains("\nNot carried by IDML: 1 (kept in Issue 04.paged)\n  A sheet frame\n"));
    assert!(text.contains("\nModule content: 1 part(s), in Issue 04.paged"));
    assert!(text.ends_with("\nPaged document: Issue 04.paged (the whole document)\n"));
}

/// A host's file for a link with no bytes is copied by the host; the
/// options leave parts out.
#[test]
fn a_host_copies_the_links_it_found_and_the_options_leave_parts_out() {
    let plan = plan(input(PackagePlanQuery {
        name: "doc".into(),
        no_paged: true,
        no_report: true,
        no_fonts: true,
        link_sources: vec![PackageLinkSource {
            source_uri: "file:///art/photo.jpg".into(),
            from: "/art/photo.jpg".into(),
        }],
        instructions: Some("Call the studio.\n".into()),
        ..Default::default()
    }));
    assert_eq!(
        paths(&plan),
        [
            "doc.idml",
            "Links/logo.png",
            "Links/photo.jpg",
            "Instructions.txt"
        ]
    );
    assert_eq!(plan.files[2].copy_from.as_deref(), Some("/art/photo.jpg"));
    assert_eq!(plan.files[2].size, 0);
    assert_eq!(plan.bytes_of(&plan.files[3]), b"Call the studio.\n");
    assert_eq!(plan.report["links"][1]["status"], "copied");
    assert_eq!(plan.report["links"][1]["from"], "/art/photo.jpg");
    assert!(plan.report["fonts"]
        .as_array()
        .unwrap()
        .iter()
        .all(|f| f["status"] == "notCollected"));
    assert_eq!(plan.report["paged"], Value::Null);
    assert!(plan.report_text.contains("(left out: --no-paged)"));
}

/// A link's name is document data. Joined onto `Links/`, none of these
/// may name a file outside it.
#[test]
fn a_file_name_cannot_leave_its_folder() {
    let base = std::path::Path::new("/pkg/Links");
    for hostile in [
        "../../etc/cron.d/job",
        "..\\..\\Windows\\win.ini",
        "/etc/passwd",
        "C:\\Windows\\win.ini",
        "C:evil.txt",
        "..",
        ".",
        "",
        "a/../../b.png",
        "photo.png\0.sh",
    ] {
        let name = safe_file_name(hostile);
        assert!(!name.is_empty(), "{hostile:?}");
        assert!(
            !name.contains(['/', '\\', ':', '\0']) && name != "." && name != "..",
            "{hostile:?} became {name:?}"
        );
        let target = base.join(&name);
        assert_eq!(target.parent(), Some(base), "{hostile:?} became {name:?}");
    }
    // What the exporter hands out passes unchanged.
    for plain in ["CODE 1.jpg", "logo-2.png", "Rectangle_u12.png", "Grüße.png"] {
        assert_eq!(safe_file_name(plain), plain);
    }
}

/// The licence rule reads OS/2 `fsType` as the font crates do: from
/// version 3 on, exactly one of the four values.
#[test]
fn a_faces_licence_is_read_from_its_fs_type() {
    use crate::model::font_embedding;
    assert_eq!(font_embedding(face(0).as_slice()), Some("installable"));
    assert_eq!(font_embedding(face(2).as_slice()), Some("restricted"));
    assert_eq!(
        font_embedding(face(4).as_slice()),
        Some("preview-and-print")
    );
    assert_eq!(font_embedding(face(8).as_slice()), Some("editable"));
    assert_eq!(font_embedding(b"wOF2...."), None);
}

/// The editor asks with a name alone; the reply's fields are camelCase,
/// and a file the host does not copy names no `copyFrom`.
#[test]
fn the_wire_asks_with_a_name_alone() {
    use crate::channel::{MainToWorker, MainToWorkerKind, WorkerToMain, WorkerToMainKind};
    let msg: MainToWorker = serde_json::from_value(json!({
        "seq": 1, "protocol": 92, "kind": "requestPackagePlan", "payload": { "name": "Issue 04" }
    }))
    .unwrap();
    let MainToWorkerKind::RequestPackagePlan(query) = msg.kind else {
        panic!("wrong kind")
    };
    assert_eq!(query.name, "Issue 04");
    assert!(!query.no_idml && !query.no_paged && !query.no_links && !query.no_fonts);
    assert!(query.link_base.is_none() && query.faces.is_none() && query.pdf.is_none());

    let reply = WorkerToMain {
        seq: Some(1),
        protocol: crate::channel::PROTOCOL_VERSION,
        doc: None,
        kind: WorkerToMainKind::PackagePlan(Box::new(plan(input(*query)))),
    };
    let wire = serde_json::to_value(&reply).unwrap();
    assert_eq!(wire["kind"], "packagePlan");
    assert!(wire["payload"]["reportText"].is_string());
    assert_eq!(wire["payload"]["files"][0]["path"], "Issue 04.idml");
    assert!(wire["payload"]["files"][0].get("copyFrom").is_none());
}
