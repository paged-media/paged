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

//! v92 (engine ADR 1392) — `RequestPackagePlan` over the wire, as the
//! editor's worker sends it: the package's files by path, their bytes in
//! one detached buffer, and the report.

use std::io::Write;

use paged_canvas_wasm::dispatch::WorkerCore;

fn clock() -> f64 {
    0.0
}

/// One page with two rectangles.
fn idml() -> Vec<u8> {
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        let mut put = |name: &str, body: &str| {
            zip.start_file(name, opts).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        };
        put("mimetype", "application/vnd.adobe.indesign-idml-package");
        put(
            "META-INF/container.xml",
            r#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#,
        );
        put(
            "designmap.xml",
            r#"<?xml version="1.0" encoding="UTF-8"?>
<Document DOMVersion="13.1" Self="d1">
<idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
</Document>"#,
        );
        put(
            "Spreads/Spread_s1.xml",
            r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="s1" PageCount="1">
<Page Self="p1" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
<Rectangle Self="r1" GeometricBounds="100 100 300 300" ItemTransform="1 0 0 1 0 0"/>
<Rectangle Self="r2" GeometricBounds="400 100 600 300" ItemTransform="1 0 0 1 0 0"/>
</Spread></idPkg:Spread>"#,
        );
        zip.finish().unwrap();
    }
    buf
}

/// A 1x1 PNG.
fn png() -> Vec<u8> {
    vec![
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F,
        0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0xF8,
        0xCF, 0xC0, 0xF0, 0x1F, 0x00, 0x05, 0x00, 0x01, 0xFF, 0x89, 0x99, 0x3D, 0x1D, 0x00, 0x00,
        0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
    ]
}

fn send(core: &mut WorkerCore, mut msg: serde_json::Value) -> serde_json::Value {
    msg["protocol"] = serde_json::json!(0);
    let (reply, _) = core.handle_message(&msg.to_string(), &clock);
    serde_json::from_str(&reply).unwrap()
}

#[test]
fn a_package_plan_carries_its_files_in_one_detached_buffer() {
    let mut core = WorkerCore::new();
    let empty = send(
        &mut core,
        serde_json::json!({ "seq": 1, "kind": "requestPackagePlan", "payload": { "name": "x" } }),
    );
    assert_eq!(empty["kind"], "mutationFailed", "no document: {empty}");

    let loaded = send(
        &mut core,
        serde_json::json!({ "seq": 2, "kind": "loadDocument", "payload": { "bytes": idml() } }),
    );
    assert_eq!(loaded["kind"], "documentLoaded", "{loaded}");
    let placed = send(
        &mut core,
        serde_json::json!({ "seq": 3, "kind": "mutate", "payload": {
            "op": "batch", "args": { "ops": [
                { "op": "replaceImageBytes", "args": { "elementId": "r1", "bytes": png() } },
                { "op": "placeImage", "args": { "elementId": "r2", "uri": "file:///art/photo.png" } },
            ] } } }),
    );
    assert_eq!(placed["kind"], "mutationApplied", "{placed}");

    let msg = serde_json::json!({ "seq": 4, "protocol": 0, "kind": "requestPackagePlan",
        "payload": { "name": "Issue 04" } });
    let (reply, _) = core.handle_message_detached(&msg.to_string(), &clock);
    let reply: serde_json::Value = serde_json::from_str(&reply).unwrap();
    let bytes = core
        .take_detached_bytes()
        .expect("the files' bytes, detached");
    assert_eq!(reply["kind"], "packagePlan", "{reply}");
    assert_eq!(reply["detached"]["field"], "bytes");
    let plan = &reply["payload"];
    let files: Vec<(&str, usize, usize)> = plan["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| {
            (
                f["path"].as_str().unwrap(),
                f["offset"].as_u64().unwrap() as usize,
                f["size"].as_u64().unwrap() as usize,
            )
        })
        .collect();
    let paths: Vec<&str> = files.iter().map(|f| f.0).collect();
    assert_eq!(paths[0], "Issue 04.idml");
    assert_eq!(paths[1], "Issue 04.paged");
    assert_eq!(
        paths.iter().filter(|p| p.starts_with("Links/")).count(),
        1,
        "{paths:?}"
    );
    assert_eq!(
        &paths[paths.len() - 2..],
        ["Instructions.txt", "Issue 04 Report.txt"]
    );
    assert_eq!(bytes.len(), files.iter().map(|f| f.2).sum::<usize>());
    let slice = |i: usize| &bytes[files[i].1..files[i].1 + files[i].2];
    assert_eq!(&slice(0)[..2], b"PK");
    let link = paths.iter().position(|p| p.starts_with("Links/")).unwrap();
    assert_eq!(slice(link), png().as_slice());
    assert_eq!(
        slice(files.len() - 1),
        plan["reportText"].as_str().unwrap().as_bytes()
    );
    // The IDML points its links into the package, relative to itself.
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(slice(0).to_vec())).unwrap();
    let mut spread = String::new();
    std::io::Read::read_to_string(
        &mut zip.by_name("Spreads/Spread_s1.xml").unwrap(),
        &mut spread,
    )
    .unwrap();
    assert!(spread.contains("LinkResourceURI=\"file:Links/"), "{spread}");
    // The picture the document holds no file for is missing.
    let statuses: Vec<&str> = plan["report"]["links"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l["status"].as_str().unwrap())
        .collect();
    assert_eq!(statuses, ["written", "missing"]);
}
