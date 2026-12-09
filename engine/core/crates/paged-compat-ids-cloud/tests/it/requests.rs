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

//! The shapes (engine ADR 1363): every fixture reads into its type and
//! writes back the same JSON; a request maps onto the job the table in
//! `docs/automation/jobs.md` gives; a wrong request answers the documented
//! error shape; an option paged does not take is refused and counted.

use paged_compat_ids_cloud::map::{self, MapError};
use paged_compat_ids_cloud::schema::*;
use paged_jobs::Auth;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Value};

use crate::support::*;

fn round_trip<T: DeserializeOwned + Serialize>(name: &str) -> T {
    let value = fixture(name);
    let parsed: T = serde_json::from_value(value.clone())
        .unwrap_or_else(|e| panic!("{name} does not read: {e}"));
    let back = serde_json::to_value(&parsed).unwrap();
    assert_eq!(back, value, "{name} round-trips");
    parsed
}

#[test]
fn every_fixture_round_trips() {
    round_trip::<JobRequest<RenditionParams>>("create-rendition-pdf.json");
    round_trip::<JobRequest<RenditionParams>>("create-rendition-jpeg.json");
    round_trip::<JobRequest<MergeParams>>("merge-data.json");
    round_trip::<JobRequest<MergeParams>>("merge-data-v4.json");
    round_trip::<JobRequest<MergeTagsParams>>("merge-data-tags.json");
    round_trip::<JobRequest<DocumentInfoParams>>("document-info.json");
    round_trip::<JobRequest<RemapLinksParams>>("remap-links.json");
    round_trip::<ScriptJobRequest>("script-run.json");
    round_trip::<Manifest>("manifest.json");
    round_trip::<AppVersionUpdate>("app-version.json");
    round_trip::<StatusEvent>("status-succeeded.json");
}

#[test]
fn a_rendition_maps_onto_an_export() {
    let req: JobRequest<RenditionParams> = round_trip("create-rendition-pdf.json");
    let spec = map::rendition(&req).expect("maps");
    assert_eq!(spec.operation, "export");
    let paths: Vec<&str> = spec.inputs.iter().map(|i| i.path.as_str()).collect();
    assert_eq!(paths, ["jobs/catalogue.idml", "fonts/Sans.ttf"]);
    // The preset's settings, as an export through it in a script takes
    // them (engine ADR 1359), with the request's own fields over them: the
    // document's bleed, hyperlinks, no tags, bookmarks.
    let mut pdf = paged_compat_ids_dom::pdf_preset_options("High Quality Print").unwrap();
    assert_eq!(pdf["profile"], "standard");
    assert_eq!(pdf["jpegQuality"], 95);
    assert_eq!(pdf["tagged"], true);
    assert_eq!(pdf["hyperlinks"], false);
    pdf.insert("tagged".into(), json!(false));
    pdf.insert("bookmarks".into(), json!(true));
    pdf.insert("hyperlinks".into(), json!(true));
    pdf.remove("bleed").expect("the preset's own bleed");
    assert_eq!(
        spec.params,
        json!({
            "document": "jobs/catalogue.idml",
            "pages": "2-3",
            "open": { "fontFolders": ["fonts"], "missingFonts": "fail" },
            "relink": [{ "uri": "file:/old/Sans.ttf", "to": "fonts/Sans.ttf" }],
            "numbering": "sequence",
            "format": "pdf",
            "pdf": pdf,
            "separate": false,
            "to": "print/catalogue-print.pdf",
        })
    );
    // Without the document's bleeds, the preset's.
    let mut own = req.clone();
    own.params.use_document_bleeds = Some(false);
    let bled = map::rendition(&own).expect("maps");
    assert_eq!(bled.params["pdf"]["bleed"], json!([0.0, 0.0, 0.0, 0.0]));
    assert_eq!(spec.outputs.len(), 1);
    assert_eq!(spec.outputs[0].path, "print/catalogue-print.pdf");
    assert_eq!(
        spec.outputs[0].url.as_deref(),
        Some("https://storage.example/out/catalogue.pdf?sig=three")
    );
    assert_eq!(spec.meta[map::META]["kind"], "create-rendition");

    // An image: JPEG where this build's raster export writes it, else
    // refused by name (engine ADR 1363: never PNG in its place).
    let req: JobRequest<RenditionParams> = round_trip("create-rendition-jpeg.json");
    let jpeg = paged_jobs::ops::render_options(&json!({ "format": "jpeg" })).is_ok();
    match map::rendition(&req) {
        Ok(spec) => {
            assert!(jpeg, "JPEG mapped though the build does not write it");
            assert_eq!(spec.params["format"], "jpeg");
            assert_eq!(spec.params["to"], "flyer.jpg");
        }
        Err(e) => {
            assert!(!jpeg, "{e:?}");
            assert_eq!(refused(Err(e)), ["params.outputMediaType"]);
        }
    }
    let spec = map::rendition(&png(req)).expect("maps");
    // No destination: the URL's file name.
    assert_eq!(spec.inputs[0].path, "flyer.idml");
    assert_eq!(spec.params["format"], "png");
    assert_eq!(spec.params["render"], json!({ "dpi": 150 }));
    assert_eq!(spec.params["to"], "flyer.png");
}

/// The JPEG fixture asking for PNG.
fn png(mut req: JobRequest<RenditionParams>) -> JobRequest<RenditionParams> {
    req.params.output_media_type = "image/png".into();
    req.params.quality = None;
    req.params.rendering_style = None;
    req
}

#[test]
fn a_merge_maps_onto_a_data_merge() {
    let req: JobRequest<MergeParams> = round_trip("merge-data.json");
    let spec = map::merge(&req, false).expect("maps");
    assert_eq!(spec.operation, "dataMerge");
    assert_eq!(spec.params["source"], "people.csv");
    assert_eq!(
        spec.params["options"],
        json!({
            "records": "1-4",
            "recordsPerPage": "multiple",
            "arrange": "columns",
            "columnSpacing": 12.0,
            "rowSpacing": 6.0,
            "fit": "FillProportionally",
            "removeBlankLines": true,
        })
    );
    // The basic merge's first range folder.
    assert_eq!(spec.params["to"], "range1/badges.pdf");
    assert_eq!(spec.params["pdf"]["profile"], "standard");

    // The advanced merge's fields are not the basic merge's.
    let v4: JobRequest<MergeParams> = round_trip("merge-data-v4.json");
    match map::merge(&v4, false) {
        Err(MapError::Invalid(m)) => assert!(m.contains("/v4/merge-data"), "{m}"),
        other => panic!("{other:?}"),
    }
    let spec = map::merge(&v4, true).expect("maps on /v4");
    // An InDesign document's name holding paged's document.
    assert_eq!(spec.params["format"], "paged");
    assert_eq!(spec.params["to"], "merged/badge.indd");
}

#[test]
fn tags_info_relinks_and_scripts_map() {
    let req: JobRequest<MergeTagsParams> = round_trip("merge-data-tags.json");
    let spec = map::merge_tags(&req).expect("maps");
    assert_eq!(spec.operation, "info");
    assert_eq!(spec.params["fields"], true);
    assert_eq!(spec.meta[map::META]["filter"], json!(["text", "image"]));
    assert_eq!(spec.meta[map::META]["pageItemIds"], true);

    let req: JobRequest<DocumentInfoParams> = round_trip("document-info.json");
    let spec = map::document_info(&req).expect("maps");
    assert_eq!(
        (
            &spec.params["pages"],
            &spec.params["links"],
            &spec.params["fonts"]
        ),
        (&json!(true), &json!(true), &json!(true))
    );

    let req: JobRequest<RemapLinksParams> = round_trip("remap-links.json");
    let spec = map::remap_links(&req).expect("maps");
    assert_eq!(spec.operation, "relink");
    assert_eq!(
        spec.params["relink"],
        json!([{ "uri": "file:/old/photo.png", "to": "Links/new-photo.png" }])
    );
    // Saved in place, in its own format.
    assert_eq!(spec.params["to"], "report.idml");
    assert_eq!(spec.params["format"], "idml");

    let req: ScriptJobRequest = round_trip("script-run.json");
    let entry = EntryPoint {
        kind: "capability".into(),
        path: "main.jsx".into(),
        language: "extendscript".into(),
    };
    let bundle = vec![("main.jsx".to_string(), b"'ok';".to_vec())];
    let spec = map::script(&req, &bundle, &entry, "reports/first").expect("maps");
    assert_eq!(spec.operation, "script");
    assert_eq!(
        spec.params["runner"],
        paged_compat_ids_cloud::runner::CAPABILITY
    );
    assert_eq!(spec.params["script"], "_script/main.jsx");
    assert_eq!(
        spec.params["args"]["assets"],
        json!([{ "path": "report.idml" }])
    );
    assert_eq!(spec.params["args"]["params"]["greeting"], "hello");
    assert_eq!(spec.params["options"]["logs"], "logs/run.log");
    assert!(spec
        .inputs
        .iter()
        .any(|i| i.path == "_script/main.jsx" && i.data.is_some()));
}

/// A field refused: its path named, never dropped.
fn refused(result: Result<paged_jobs::JobSpec, MapError>) -> Vec<String> {
    match result {
        Err(MapError::Unsupported(r)) => r.into_iter().map(|r| r.field).collect(),
        other => panic!("not refused: {other:?}"),
    }
}

#[test]
fn an_option_paged_does_not_take_is_refused_by_name() {
    let mut req: JobRequest<RenditionParams> = round_trip("create-rendition-pdf.json");
    req.params.job_options_file = Some("press.joboptions".into());
    req.params.optimize_for_fast_web_view = Some(true);
    // A value that matches paged's behaviour is accepted.
    req.params.embed_page_thumbnails = Some(false);
    assert_eq!(
        refused(map::rendition(&req)),
        ["params.jobOptionsFile", "params.optimizeForFastWebView"]
    );

    let mut req = png(round_trip("create-rendition-jpeg.json"));
    req.params.color_space = Some("cmyk".into());
    req.params.anti_alias = Some(false);
    assert_eq!(
        refused(map::rendition(&req)),
        ["params.colorSpace", "params.antiAlias"]
    );

    let mut req: JobRequest<MergeParams> = round_trip("merge-data-v4.json");
    req.params.rules_file = Some("rules.json".into());
    req.params.copyfitting_settings = Some(json!({ "enabled": true }));
    assert_eq!(
        refused(map::merge(&req, true)),
        ["params.rulesFile", "params.copyfittingSettings"]
    );

    let mut req: JobRequest<DocumentInfoParams> = round_trip("document-info.json");
    req.params.page_item_info = Some(Enabled {
        enabled: Some(true),
    });
    assert_eq!(refused(map::document_info(&req)), ["params.pageItemInfo"]);

    // An InDesign document without the IDML beside it.
    let mut req: JobRequest<DocumentInfoParams> = round_trip("document-info.json");
    req.assets[0].destination = Some("report.indd".into());
    req.params.target_document = "report.indd".into();
    assert_eq!(refused(map::document_info(&req)), ["params.targetDocument"]);
    // With it: the IDML is opened.
    req.assets.push(InputAsset {
        source: AssetSource {
            url: "https://storage.example/in/report.indd.idml".into(),
            storage_type: None,
        },
        destination: Some("report.indd.idml".into()),
    });
    let spec = map::document_info(&req).expect("maps");
    assert_eq!(spec.params["document"], "report.indd.idml");
}

#[test]
fn a_wrong_request_is_invalid() {
    let invalid = |r: Result<paged_jobs::JobSpec, MapError>| match r {
        Err(MapError::Invalid(m)) => m,
        other => panic!("not invalid: {other:?}"),
    };
    let mut req: JobRequest<RenditionParams> = round_trip("create-rendition-jpeg.json");
    req.params.output_media_type = "image/gif".into();
    assert!(invalid(map::rendition(&req)).contains("params.outputMediaType"));

    let mut req: JobRequest<RenditionParams> = round_trip("create-rendition-jpeg.json");
    req.params.target_documents = vec!["missing.idml".into()];
    assert!(invalid(map::rendition(&req)).contains("not the destination"));

    let mut req: JobRequest<RenditionParams> = round_trip("create-rendition-jpeg.json");
    req.assets[0].destination = Some("../escape.idml".into());
    assert!(invalid(map::rendition(&req)).contains("assets[0].destination"));

    let mut req: JobRequest<RenditionParams> = round_trip("create-rendition-pdf.json");
    req.outputs[0].destination.storage_type = Some("Floppy".into());
    assert!(invalid(map::rendition(&req)).contains("storageType"));

    let mut req: JobRequest<RenditionParams> = round_trip("create-rendition-jpeg.json");
    req.params.resolution = Some(0);
    assert!(invalid(map::rendition(&req)).contains("params.resolution"));
}

#[test]
fn errors_answer_the_documented_shape() {
    let s = server(Auth::open(), None);
    // A field the description does not give.
    let mut body = fixture("create-rendition-jpeg.json");
    body["params"]["surprise"] = json!(true);
    let r = s.post("/v3/create-rendition", &body);
    assert_eq!(r.status, 400);
    assert_eq!(error_code(&r), "invalid_request");
    // A missing required field.
    let mut body = fixture("create-rendition-jpeg.json");
    body["params"]
        .as_object_mut()
        .unwrap()
        .remove("outputMediaType");
    let r = s.post("/v3/create-rendition", &body);
    assert_eq!((r.status, error_code(&r)), (400, "invalid_request".into()));
    // Not JSON.
    let r = s.call("POST", "/v3/document-info", b"{", &[]);
    assert_eq!((r.status, error_code(&r)), (400, "invalid_request".into()));
    // An origin the server does not fetch from: refused when submitted.
    let r = s.post(
        "/v3/create-rendition",
        &fixture("create-rendition-pdf.json"),
    );
    assert_eq!((r.status, error_code(&r)), (400, "invalid_request".into()));
    assert!(json(&r)["message"].as_str().unwrap().contains("not listed"));
    // Past the description's payload limit.
    let big = vec![b' '; 1024 * 1024 + 1];
    let r = s.call("POST", "/v3/create-rendition", &big, &[]);
    assert_eq!(
        (r.status, error_code(&r)),
        (413, "payload_too_large".into())
    );
    // No such job, no such route, no such method.
    let r = s.call(
        "GET",
        "/v3/status/00000000-0000-4000-8000-000000000000",
        b"",
        &[],
    );
    assert_eq!((r.status, error_code(&r)), (404, "not_found".into()));
    let r = s.call("GET", "/v3/status/x?size=0", b"", &[]);
    assert_eq!((r.status, error_code(&r)), (400, "invalid_request".into()));
    let r = s.call("GET", "/v3/nothing-here", b"", &[]);
    assert_eq!((r.status, error_code(&r)), (404, "not_found".into()));
    let r = s.call("PATCH", "/v3/create-rendition", b"", &[]);
    assert_eq!(
        (r.status, error_code(&r)),
        (405, "method_not_allowed".into())
    );
    // remap-links wants its token (and never uses it).
    let r = s.call(
        "POST",
        "/v3/remap-links",
        fixture("remap-links.json").to_string().as_bytes(),
        &[],
    );
    assert_eq!((r.status, error_code(&r)), (400, "invalid_request".into()));
}

#[test]
fn refusals_are_answered_and_counted() {
    let s = server(Auth::open(), None);
    let mut body = fixture("create-rendition-pdf.json");
    body["params"]["jobOptionsFile"] = json!("press.joboptions");
    for _ in 0..2 {
        let r = s.post("/v3/create-rendition", &body);
        assert_eq!(r.status, 400);
        assert_eq!(error_code(&r), "unsupported_option");
        assert!(json(&r)["message"]
            .as_str()
            .unwrap()
            .contains("params.jobOptionsFile"));
    }
    for route in [
        "/v3/convert-indesign-to-idml",
        "/v3/convert-pdf-to-indesign",
    ] {
        let r = s.post(route, &json!({}));
        assert_eq!(
            (r.status, error_code(&r)),
            (400, "unsupported_option".into())
        );
    }
    let r = s.call("GET", "/ids-cloud/unsupported", b"", &[]);
    assert_eq!(r.status, 200);
    let counted = json(&r);
    assert_eq!(counted["total"], 4);
    let rows = counted["refused"].as_array().unwrap();
    assert!(rows.contains(&json!({
        "route": "create-rendition",
        "field": "params.jobOptionsFile",
        "count": 2
    })));
    assert_eq!(
        s.cloud.refused().iter().map(|r| r.2).sum::<u64>(),
        4,
        "{:?}",
        s.cloud.refused()
    );
}

#[test]
fn the_server_asks_for_its_own_key() {
    const KEY: &str = "test-key-not-a-secret-0123456789";
    let s = server(Auth::with_keys([KEY.to_string()]).unwrap(), None);
    let r = s.call("GET", "/v3/app-versions", b"", &[]);
    assert_eq!((r.status, error_code(&r)), (401, "unauthorized".into()));
    assert_eq!(header(&r, "www-authenticate"), Some("Bearer"));
    let bearer = format!("Bearer {KEY}");
    let r = s.call(
        "GET",
        "/v3/app-versions",
        b"",
        &[("authorization", &bearer)],
    );
    assert_eq!(r.status, 200);
    let versions: Vec<AppVersion> = serde_json::from_slice(&r.body).unwrap();
    assert_eq!(versions.len(), 1);
    assert_eq!(versions[0].product, "indesign");
    assert_eq!(versions[0].status, "active");
    let r = s.call("GET", "/v3/scripts", b"", &[("x-api-key", KEY)]);
    assert_eq!(r.status, 200);
    assert_eq!(json(&r), json!({ "capabilities": [] }));
}

#[test]
fn every_documented_status_value_is_one_of_five() {
    assert_eq!(
        STATUSES,
        [
            "not_started",
            "running",
            "succeeded",
            "failed",
            "partial_success"
        ]
    );
    let ev: StatusEvent = serde_json::from_value(fixture("status-succeeded.json")).unwrap();
    assert!(STATUSES.contains(&ev.status.as_str()));
    let _: Value = serde_json::to_value(ev).unwrap();
}
