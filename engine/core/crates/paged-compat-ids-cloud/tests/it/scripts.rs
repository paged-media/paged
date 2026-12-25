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

//! Custom scripts (engine ADR 1364): a bundle registered, listed, fetched,
//! pinned and deleted; its capability run as a job, its files uploaded and
//! its data answered in the status.

use std::io::Write as _;

use paged_jobs::stub::Stub;
use paged_jobs::Auth;
use serde_json::{json, Value};

use crate::support::*;

/// The capability: open the sent document, export its first page, write a
/// data file, and answer the convention's JSON string.
const EXPORT_FIRST_PAGE: &str = r#"var p = JSON.parse(app.scriptArgs.getValue("parameters"));
var doc = app.open(File(p.workingFolder + p.assets[0].path), false);
var pages = doc.pages.length;
app.pdfExportPreferences.pageRange = "1";
doc.exportFile(ExportFormat.PDF_TYPE, File(p.workingFolder + "result.pdf"), false,
    app.pdfExportPresets.item("[High Quality Print]"));
app.pdfExportPreferences.pageRange = PageRange.ALL_PAGES;
doc.close(SaveOptions.NO);
var f = File(p.workingFolder + "data.json");
f.open("w");
f.write(JSON.stringify({ pages: pages, greeting: p.params.greeting, job: p.jobID }));
f.close();
$.writeln("exported page 1 of " + pages);
JSON.stringify({ status: "SUCCESS", assetsToBeUploaded: [{ path: "result.pdf" }], dataURL: "data.json" });
"#;

const FAILS: &str =
    r#"JSON.stringify({ status: "FAILURE", errorCode: "E42", errorString: "nothing to do" });"#;

fn manifest(name: &str, version: &str, entry: &str) -> String {
    json!({
        "manifestVersion": "1.0.0",
        "name": name,
        "version": version,
        "host": { "app": "indesign" },
        "apiEntryPoints": [{ "type": "capability", "path": entry, "language": "extendscript" }],
    })
    .to_string()
}

/// A bundle: its files, in a folder as a ZIP tool makes one.
fn bundle(files: &[(&str, &str)]) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default();
    for (name, text) in files {
        zip.start_file(format!("bundle/{name}"), options).unwrap();
        zip.write_all(text.as_bytes()).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

const BOUNDARY: &str = "test-boundary-0123";

/// `curl -F file=@bundle.zip`'s body.
fn multipart(zip: &[u8]) -> Vec<u8> {
    let mut body = format!(
        "--{BOUNDARY}\r\ncontent-disposition: form-data; name=\"file\"; filename=\"bundle.zip\"\r\ncontent-type: application/zip\r\n\r\n"
    )
    .into_bytes();
    body.extend_from_slice(zip);
    body.extend_from_slice(format!("\r\n--{BOUNDARY}--\r\n").as_bytes());
    body
}

fn register(s: &Server, zip: &[u8]) -> paged_serve::Response {
    let ct = format!("multipart/form-data; boundary={BOUNDARY}");
    s.call(
        "POST",
        "/v3/scripts",
        &multipart(zip),
        &[("content-type", &ct)],
    )
}

#[test]
fn a_bundle_is_registered_run_and_deleted() {
    let stub = Stub::start();
    stub.file("/in/basic.idml", file("basic.idml"));
    let s = server(Auth::open(), Some(&stub));
    let name = "reports/first-page";
    let zip = bundle(&[
        ("manifest.json", &manifest(name, "1.0.0", "main.jsx")),
        ("main.jsx", EXPORT_FIRST_PAGE),
    ]);
    let r = register(&s, &zip);
    assert_eq!(r.status, 202, "{}", text(&r));
    let registered = json(&r);
    assert_eq!(registered["capability"], name);
    assert_eq!(registered["version"], "1.0.0");
    let run_url = registered["url"].as_str().unwrap().to_string();
    assert!(run_url.ends_with(&format!("/{name}")), "{run_url}");

    // The same version again: a higher one is wanted.
    let r = register(&s, &zip);
    assert_eq!((r.status, error_code(&r)), (409, "conflict".into()));

    // Listed, and its bundle fetched back at the signed download URL.
    let listed = json(&s.call("GET", "/v3/scripts", b"", &[]));
    let details = &listed["capabilities"][0];
    assert_eq!(details["scriptName"], name);
    assert_eq!(details["appVersionStrategy"], "latest_version");
    let download = details["downloadurl"].as_str().unwrap();
    let got = s.call("GET", download, b"", &[]);
    assert_eq!(got.status, 200, "{}", text(&got));
    assert_eq!(got.body, zip);
    let tampered = format!(
        "{}0",
        download.trim_end_matches(|c: char| c.is_ascii_hexdigit())
    );
    let r = s.call("GET", &tampered, b"", &[]);
    assert_eq!((r.status, error_code(&r)), (403, "bad_signature".into()));
    let one = json(&s.call("GET", &format!("/v3/scripts/{name}"), b"", &[]));
    assert_eq!(one["version"], "1.0.0");

    // Pinned to another InDesign: refused, not run on this object model.
    let pin = json!({ "appVersionStrategy": "fixed_major_version", "majorAppVersion": "19" });
    let r = s.call(
        "PUT",
        &format!("/v3/scripts/{name}/app-version"),
        pin.to_string().as_bytes(),
        &[],
    );
    assert_eq!(r.status, 200, "{}", text(&r));
    let request = json!({
        "assets": [{ "source": { "url": stub.url("/in/basic.idml?X-Sig=read") }, "destination": "basic.idml" }],
        "params": {
            "greeting": "hello",
            "generalSettings": { "appLogs": { "logsRelativePath": "logs/run.log" } },
        },
        "outputs": [{ "source": "result.pdf", "destination": { "url": stub.url("/out/result.pdf?X-Sig=write") } }],
    });
    let r = s.post(&run_url, &request);
    assert_eq!(
        (r.status, error_code(&r)),
        (400, "unsupported_option".into())
    );
    let latest = json!({ "appVersionStrategy": "latest_version" });
    let r = s.call(
        "PUT",
        &format!("/v3/scripts/{name}/app-version"),
        latest.to_string().as_bytes(),
        &[],
    );
    assert_eq!(r.status, 200, "{}", text(&r));

    // Run.
    let ev = s.run(&run_url, &request);
    assert_eq!(ev["status"], "succeeded", "{ev}");
    assert_eq!(ev["data"]["greeting"], "hello", "{ev}");
    assert!(ev["data"]["pages"].as_u64().unwrap() >= 1, "{ev}");
    assert_eq!(ev["data"]["job"], ev["jobId"]);
    let pdf = stub.uploaded("/out/result.pdf").expect("the upload");
    assert!(pdf.starts_with(b"%PDF-"));
    let data_url = ev["dataURL"].as_str().expect("dataURL");
    let data: Value = serde_json::from_slice(&s.call("GET", data_url, b"", &[]).body).unwrap();
    assert_eq!(data, ev["data"]);
    let log = ev["outputs"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["source"] == "logs/run.log")
        .expect("the log")["destination"]["url"]
        .as_str()
        .unwrap()
        .to_string();
    let log = s.call("GET", &log, b"", &[]);
    assert!(text(&log).contains("exported page 1 of"), "{}", text(&log));

    // Deleted.
    let r = s.call("DELETE", &format!("/v3/scripts/{name}"), b"", &[]);
    assert_eq!(r.status, 204);
    let r = s.call("GET", &format!("/v3/scripts/{name}"), b"", &[]);
    assert_eq!((r.status, error_code(&r)), (404, "not_found".into()));
    let r = s.post(&run_url, &request);
    assert_eq!((r.status, error_code(&r)), (404, "not_found".into()));
}

#[test]
fn a_script_that_reports_failure_fails_its_job() {
    let s = server(Auth::open(), None);
    let zip = bundle(&[
        ("manifest.json", &manifest("fails", "0.1.0", "script.js")),
        ("script.js", FAILS),
    ]);
    let r = register(&s, &zip);
    assert_eq!(r.status, 202, "{}", text(&r));
    let url = json(&r)["url"].as_str().unwrap().to_string();
    let ev = s.run(&url, &json!({ "params": {} }));
    assert_eq!(ev["status"], "failed", "{ev}");
    assert_eq!(ev["errors"][0]["error_code"], "script_error");
    assert!(ev["errors"][0]["message"]
        .as_str()
        .unwrap()
        .contains("nothing to do"));
}

#[test]
fn a_bundle_that_does_not_hold_is_refused() {
    let s = server(Auth::open(), None);
    let cases: Vec<(Vec<u8>, &str)> = vec![
        (bundle(&[("main.jsx", "1;")]), "manifest"),
        (
            bundle(&[
                ("manifest.json", &manifest("x", "1.0.0", "main.jsx")),
                ("main.jsx", "1;"),
            ]),
            "name",
        ),
        (
            bundle(&[
                ("manifest.json", &manifest("bad/", "1.0.0", "main.jsx")),
                ("main.jsx", "1;"),
            ]),
            "name",
        ),
        (
            bundle(&[
                ("manifest.json", &manifest("good", "1.0.100", "main.jsx")),
                ("main.jsx", "1;"),
            ]),
            "version",
        ),
        (
            bundle(&[
                ("manifest.json", &manifest("good", "1.0.0", "other.jsx")),
                ("main.jsx", "1;"),
            ]),
            "entry point",
        ),
        (b"not a zip".to_vec(), "ZIP"),
    ];
    for (zip, what) in cases {
        let r = register(&s, &zip);
        assert_eq!(r.status, 400, "{what}: {}", text(&r));
        assert_eq!(error_code(&r), "invalid_request");
        assert!(
            json(&r)["message"].as_str().unwrap().contains(what),
            "{what}: {}",
            text(&r)
        );
    }
    let r = s.call(
        "POST",
        "/v3/scripts",
        b"{}",
        &[("content-type", "application/json")],
    );
    assert_eq!((r.status, error_code(&r)), (400, "invalid_request".into()));
}

/// What the head decides is answered without the body.
#[test]
fn a_request_without_a_key_is_refused_by_its_head() {
    use paged_serve::{Request, Service as _};
    const KEY: &str = "test-key-not-a-secret-0123456789";
    let s = server(Auth::with_keys([KEY.to_string()]).unwrap(), None);
    let refused = s.cloud.authorize(&Request::new("POST", "/v3/scripts"));
    assert_eq!(refused.unwrap().status, 401);
    let mut keyed = Request::new("POST", "/v3/scripts");
    keyed.headers.push(("x-api-key".into(), KEY.into()));
    assert!(s.cloud.authorize(&keyed).is_none());
    let unsigned = Request::new("GET", "/ids-cloud/scripts/x/bundle.zip");
    assert_eq!(s.cloud.authorize(&unsigned).unwrap().status, 403);
}
