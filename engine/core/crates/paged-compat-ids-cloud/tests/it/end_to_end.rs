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

//! Each route end to end (engine ADR 1363): the inputs fetched from a local
//! stand-in for a storage service's presigned URLs, the job run on paged's
//! instances, the outputs uploaded to presigned PUT URLs (or served at
//! paged's signed URLs), the status polled in the documented events.

use paged_jobs::stub::Stub;
use paged_jobs::Auth;
use serde_json::{json, Value};

use crate::support::*;

fn asset(stub: &Stub, path: &str, bytes: Vec<u8>) -> Value {
    let at = format!("/in/{path}");
    stub.file(&at, bytes);
    json!({ "source": { "url": stub.url(&format!("{at}?X-Sig=read")), "storageType": "AWS" }, "destination": path })
}

fn output(stub: &Stub, source: &str, at: &str) -> Value {
    json!({ "source": source, "destination": { "url": stub.url(&format!("{at}?X-Sig=write")), "storageType": "AWS" } })
}

fn succeeded(ev: &Value) {
    assert_eq!(ev["status"], "succeeded", "{ev}");
    assert!(ev.get("errors").is_none(), "{ev}");
}

#[test]
fn a_pdf_rendition_is_uploaded_to_its_presigned_url() {
    let stub = Stub::start();
    let s = server(Auth::open(), Some(&stub));
    let ev = s.run(
        "/v3/create-rendition",
        &json!({
            "assets": [asset(&stub, "basic.idml", file("basic.idml"))],
            "params": {
                "targetDocuments": ["basic.idml"],
                "outputMediaType": "application/pdf",
                "pdfPreset": "High Quality Print",
            },
            "outputs": [output(&stub, "basic.pdf", "/out/basic.pdf")],
        }),
    );
    succeeded(&ev);
    let pdf = stub.uploaded("/out/basic.pdf").expect("the upload");
    assert!(pdf.starts_with(b"%PDF-"));
    assert_eq!(
        ev["outputs"],
        json!([{ "destination": { "url": stub.url("/out/basic.pdf?X-Sig=write") }, "source": "basic.pdf" }])
    );
    assert_eq!(
        ev["data"]["outputs"][0]["renditions"][0]["path"],
        json!(["basic.pdf"])
    );
    assert_eq!(ev["data"]["outputs"][0]["input"], "basic.idml");
    // The read went to the presigned URL as given.
    assert!(stub
        .seen()
        .iter()
        .any(|r| r.method == "GET" && r.target == "/in/basic.idml?X-Sig=read"));
}

#[test]
fn an_image_rendition_without_outputs_is_served_at_a_signed_url() {
    let stub = Stub::start();
    let s = server(Auth::open(), Some(&stub));
    let ev = s.run(
        "/v3/create-rendition",
        &json!({
            "assets": [asset(&stub, "basic.idml", file("basic.idml"))],
            "params": {
                "targetDocuments": ["basic.idml"],
                "outputMediaType": "image/png",
                "resolution": 24,
                "pageRange": "1",
            },
        }),
    );
    succeeded(&ev);
    let url = ev["outputs"][0]["destination"]["url"].as_str().unwrap();
    assert!(url.starts_with(&format!("{BASE}/jobs/")), "{url}");
    let got = s.call("GET", url, b"", &[]);
    assert_eq!(got.status, 200, "{}", text(&got));
    assert!(got.body.starts_with(b"\x89PNG"));
    assert_eq!(ev["data"]["outputs"][0]["renditions"][0]["pageIndex"], 1);
}

#[test]
fn a_merge_writes_its_document_and_the_tags_are_listed() {
    let stub = Stub::start();
    let s = server(Auth::open(), Some(&stub));
    let assets = json!([
        asset(
            &stub,
            "card.idml",
            file("merge/templates/single-record.idml")
        ),
        asset(&stub, "people.csv", file("merge/csv/single-record.csv")),
    ]);
    let ev = s.run(
        "/v3/merge-data",
        &json!({
            "assets": assets,
            "params": {
                "targetDocument": "card.idml",
                "dataSource": "people.csv",
                "outputMediaType": "application/pdf",
            },
            "outputs": [output(&stub, "range1/card.pdf", "/out/card.pdf")],
        }),
    );
    succeeded(&ev);
    assert!(stub
        .uploaded("/out/card.pdf")
        .unwrap()
        .starts_with(b"%PDF-"));

    let ev = s.run(
        "/v3/merge-data-tags",
        &json!({
            "assets": [assets[0].clone()],
            "params": { "targetDocument": "card.idml", "includePageItemIdentifiers": true },
        }),
    );
    succeeded(&ev);
    let tags = ev["data"]["tags"].as_array().expect("tags");
    assert!(!tags.is_empty(), "{ev}");
    for t in tags {
        assert!(t["name"].is_string() && t["type"].is_string(), "{t}");
        assert!(t["pageItemIds"].is_array(), "{t}");
    }
}

#[test]
fn document_info_reports_pages_links_and_fonts() {
    let stub = Stub::start();
    let s = server(Auth::open(), Some(&stub));
    let ev = s.run(
        "/v3/document-info",
        &json!({
            "assets": [
                asset(&stub, "links-fonts.idml", file("links-fonts/links-fonts.idml")),
            ],
            "params": {
                "targetDocument": "links-fonts.idml",
                "linkInfo": { "enabled": true },
                "fontInfo": { "enabled": true },
            },
        }),
    );
    succeeded(&ev);
    let data = &ev["data"];
    assert!(data["numPages"].as_u64().unwrap() >= 1, "{data}");
    assert!(data["numSpreads"].as_u64().unwrap() >= 1, "{data}");
    let spread = &data["pageInfo"]["items"][0];
    assert_eq!(spread["spreadIndex"], 0);
    assert_eq!(spread["pages"][0]["pageIndexInDocument"], 0);
    let links = data["linkInfo"]["items"].as_array().unwrap();
    assert!(
        links
            .iter()
            .any(|l| l["linkName"] == "gone.png" && l["status"] == "link_missing"),
        "{data}"
    );
    assert!(data["fontInfo"]["items"].as_array().is_some(), "{data}");
}

#[test]
fn remap_links_points_a_link_at_a_sent_file_and_saves_the_document() {
    let stub = Stub::start();
    let s = server(Auth::open(), Some(&stub));
    let r = s.post(
        "/v3/remap-links",
        &json!({
            "assets": [
                asset(&stub, "links-fonts.idml", file("links-fonts/links-fonts.idml")),
                asset(&stub, "Links/new.png", file("links-fonts/Links/photo.png")),
            ],
            "params": {
                "targetDocument": ["links-fonts.idml"],
                "dataSource": [{
                    "sourceURI": "file:/jobs/templates/Links/gone.png",
                    "destinationURI": "Links/new.png",
                }],
            },
            "outputs": [output(&stub, "links-fonts.idml", "/out/remapped.idml")],
        }),
    );
    assert_eq!(r.status, 202, "{}", text(&r));
    let id = json(&r)["jobId"].as_str().unwrap().to_string();
    let ev = s.wait(json(&r)["statusUrl"].as_str().unwrap());
    succeeded(&ev);
    let idml = stub.uploaded("/out/remapped.idml").expect("the upload");
    assert!(idml.starts_with(b"PK"), "an IDML package");
    let result = s.jobs.status(&id).unwrap().result;
    let relinked = result["relinked"].as_array().expect("relinked");
    assert_eq!(relinked.len(), 1, "{result}");
    assert_eq!(relinked[0]["status"], "normal", "{result}");
}

#[test]
fn a_fetch_that_fails_fails_the_job_in_the_documented_shape() {
    let stub = Stub::start();
    let s = server(Auth::open(), Some(&stub));
    let ev = s.run(
        "/v3/document-info",
        &json!({
            "assets": [{ "source": { "url": stub.url("/in/missing.idml") }, "destination": "a.idml" }],
            "params": { "targetDocument": "a.idml" },
        }),
    );
    assert_eq!(ev["status"], "failed", "{ev}");
    let e = &ev["errors"][0];
    assert_eq!(e["error_code"], "asset_transfer_failed", "{ev}");
    assert_eq!(e["source"], "a.idml");
    assert!(ev.get("outputs").is_none());
}

#[test]
fn an_upload_that_fails_after_the_work_is_a_partial_success() {
    let stub = Stub::start();
    stub.status("/out/broken.pdf", 500);
    let s = server(Auth::open(), Some(&stub));
    let ev = s.run(
        "/v3/create-rendition",
        &json!({
            "assets": [asset(&stub, "basic.idml", file("basic.idml"))],
            "params": {
                "targetDocuments": ["basic.idml"],
                "outputMediaType": "application/pdf",
                "createSeparateFiles": true,
                "pageRange": "1-2",
            },
            "outputs": [
                output(&stub, "basic.pdf", "/out/good.pdf"),
                output(&stub, "basic2.pdf", "/out/broken.pdf"),
            ],
        }),
    );
    assert_eq!(ev["status"], "partial_success", "{ev}");
    assert!(stub.uploaded("/out/good.pdf").is_some());
    let e = &ev["errors"][0];
    assert_eq!(e["error_code"], "asset_transfer_failed", "{ev}");
    assert_eq!(e["source"], "basic2.pdf");
    assert_eq!(e["url"], stub.url("/out/broken.pdf?X-Sig=write"));
}

#[test]
fn the_status_pages_its_outputs() {
    let stub = Stub::start();
    let s = server(Auth::open(), Some(&stub));
    let r = s.post(
        "/v3/create-rendition",
        &json!({
            "assets": [asset(&stub, "basic.idml", file("basic.idml"))],
            "params": {
                "targetDocuments": ["basic.idml"],
                "outputMediaType": "image/png",
                "resolution": 12,
            },
        }),
    );
    assert_eq!(r.status, 202, "{}", text(&r));
    let url = json(&r)["statusUrl"].as_str().unwrap().to_string();
    let ev = s.wait(&url);
    succeeded(&ev);
    let pages = ev["data"]["outputs"][0]["renditions"]
        .as_array()
        .unwrap()
        .len();
    if pages < 2 {
        return;
    }
    let first = json(&s.call("GET", &format!("{url}?size=1&page=0"), b"", &[]));
    assert_eq!(first["outputs"].as_array().unwrap().len(), 1);
    let next = first["paging"]["nextUrl"].as_str().expect("a next page");
    let second = json(&s.call("GET", next, b"", &[]));
    assert_eq!(second["outputs"].as_array().unwrap().len(), 1);
    assert_ne!(first["outputs"][0], second["outputs"][0]);
    assert!(second["paging"]["prevUrl"].is_string());
}
