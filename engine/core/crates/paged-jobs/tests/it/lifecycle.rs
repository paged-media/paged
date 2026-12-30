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

//! Jobs end to end on thread instances (engine ADRs 1360-1362).

use std::time::Duration;

use paged_jobs::stub::Stub;
use paged_jobs::{Auth, FetchLimits, FetchPolicy, JobSpec, JobState, SubmitError, WorkerSettings};
use serde_json::{json, Value};

use crate::support::*;

fn spec(v: Value) -> JobSpec {
    serde_json::from_value(v).expect("a job spec")
}

fn template_job(operation: &str, params: Value) -> JobSpec {
    spec(json!({
        "operation": operation,
        "inputs": [
            { "path": "single-record.idml", "data": b64(&lane("templates/single-record.idml")) },
            { "path": "single-record.csv", "data": b64(&lane("csv/single-record.csv")) },
        ],
        "params": params,
    }))
}

#[test]
fn an_export_job_writes_its_pdf_and_serves_it_at_a_signed_url() {
    let s = server(1, settings(), Auth::open(), |_| {});
    let status = s
        .jobs
        .submit(template_job(
            "export",
            json!({ "document": "single-record.idml", "format": "pdf", "to": "doc.pdf" }),
        ))
        .unwrap();
    assert_eq!(status.state, JobState::Queued);
    let done = wait(&s.jobs, &status.id);
    succeeded(&done);
    assert_eq!(done.outputs.len(), 1, "{:?}", done.outputs);
    let out = &done.outputs[0];
    assert_eq!(out.path, "doc.pdf");
    assert_eq!(out.sha256.len(), 64);
    let url = out.url.clone().expect("a signed URL");
    let got = call(&s.service, "GET", &local(&url), b"", &[]);
    assert_eq!(got.status, 200);
    assert!(got.body.starts_with(b"%PDF-"));
    assert_eq!(got.body.len() as u64, out.size);
    // The inputs are gone once the job has run; the outputs stay.
    let work = s.store().join("jobs").join(&done.id).join("work");
    assert!(!work.join("single-record.idml").exists());
    assert!(work.join("out/doc.pdf").exists());
}

#[test]
fn a_signed_url_expired_or_altered_is_refused() {
    let s = server(1, settings(), Auth::open(), |_| {});
    let id = s
        .jobs
        .submit(template_job(
            "export",
            json!({ "document": "single-record.idml", "format": "pdf" }),
        ))
        .unwrap()
        .id;
    let done = wait(&s.jobs, &id);
    succeeded(&done);
    let url = local(done.outputs[0].url.as_deref().unwrap());
    // Another signature.
    let altered = format!("{}0", url.trim_end_matches(|c: char| c.is_ascii_hexdigit()));
    let r = call(&s.service, "GET", &altered, b"", &[]);
    assert_eq!(r.status, 403);
    assert_eq!(json(&r)["error"]["code"], "bad-signature");
    // No signature at all.
    let bare = url.split('?').next().unwrap().to_string();
    assert_eq!(call(&s.service, "GET", &bare, b"", &[]).status, 403);
    // Signed by the same key, expired a second ago.
    let path = bare.clone();
    let past = paged_serve::now_ms() / 1000 - 1;
    let query = s.jobs.config().signer.query("GET", &path, past);
    let r = call(&s.service, "GET", &format!("{path}?{query}"), b"", &[]);
    assert_eq!(r.status, 403);
    assert_eq!(json(&r)["error"]["code"], "url-expired");
    // Another job's path under this signature.
    let other = url.replace(&id, "00000000-0000-4000-8000-000000000000");
    assert_eq!(call(&s.service, "GET", &other, b"", &[]).status, 403);
}

#[test]
fn inputs_are_fetched_and_outputs_uploaded_under_the_policy() {
    let stub = Stub::start();
    stub.file(
        "/in/single-record.idml",
        lane("templates/single-record.idml"),
    );
    let s = server(1, settings(), Auth::open(), |c| {
        c.fetch = FetchPolicy::new(&[stub.origin()], true, FetchLimits::default()).unwrap();
    });
    let id = s
        .jobs
        .submit(spec(json!({
            "operation": "export",
            "inputs": [{ "path": "doc.idml", "url": stub.url("/in/single-record.idml?X-Sig=1") }],
            "params": { "document": "doc.idml", "format": "png", "dpi": 18, "to": "pages/p.png" },
            "outputs": [{ "path": "pages/p.png", "url": stub.url("/out/p.png?X-Sig=2") }],
        })))
        .unwrap()
        .id;
    let done = wait(&s.jobs, &id);
    succeeded(&done);
    let sent = stub.uploaded("/out/p.png").expect("the upload");
    assert!(sent.starts_with(b"\x89PNG"));
    let out = done
        .outputs
        .iter()
        .find(|o| o.path == "pages/p.png")
        .unwrap();
    assert_eq!(out.size, sent.len() as u64);
    // The status names the origin, never the presigned query.
    assert_eq!(out.sent_to.as_deref(), Some(stub.origin().as_str()));
}

#[test]
fn a_refused_url_is_refused_when_submitted() {
    let stub = Stub::start();
    let s = server(1, settings(), Auth::open(), |c| {
        c.fetch = FetchPolicy::new(
            &["https://bucket.example".into()],
            false,
            FetchLimits::default(),
        )
        .unwrap();
    });
    let e = s
        .jobs
        .submit(spec(json!({
            "operation": "info",
            "inputs": [{ "path": "a.idml", "url": stub.url("/a.idml") }],
            "params": { "document": "a.idml" },
        })))
        .unwrap_err();
    match e {
        SubmitError::Invalid(e) => assert_eq!(e.code, "origin-not-allowed", "{e:?}"),
        other => panic!("{other:?}"),
    }
    // Over HTTP: 400 in the API's shape.
    let body = json!({
        "operation": "info",
        "inputs": [{ "path": "a.idml", "url": "https://169.254.169.254/latest" }],
        "params": { "document": "a.idml" },
    });
    let r = call(
        &s.service,
        "POST",
        "/jobs",
        body.to_string().as_bytes(),
        &[],
    );
    assert_eq!(r.status, 400);
    assert_eq!(json(&r)["error"]["code"], "origin-not-allowed");
    assert!(stub.seen().is_empty());
}

#[test]
fn a_listed_url_that_resolves_to_loopback_fails_the_job() {
    let stub = Stub::start();
    stub.file("/a.idml", lane("templates/single-record.idml"));
    let s = server(1, settings(), Auth::open(), |c| {
        c.fetch = FetchPolicy::new(&[stub.origin()], false, FetchLimits::default()).unwrap();
    });
    let id = s
        .jobs
        .submit(spec(json!({
            "operation": "info",
            "inputs": [{ "path": "a.idml", "url": stub.url("/a.idml") }],
            "params": { "document": "a.idml" },
        })))
        .unwrap()
        .id;
    let done = wait(&s.jobs, &id);
    assert_eq!(done.state, JobState::Failed);
    let e = done.error.unwrap();
    assert_eq!(e.code, "address-refused", "{e:?}");
    assert_eq!(e.path.as_deref(), Some("a.idml"));
    assert!(stub.seen().is_empty());
}

#[test]
fn inputs_past_the_size_limit_fail() {
    let s = server(1, settings(), Auth::open(), |c| c.max_input_bytes = 1000);
    let e = s.jobs.submit(template_job(
        "info",
        json!({ "document": "single-record.idml" }),
    ));
    match e {
        Err(SubmitError::Invalid(e)) => assert_eq!(e.code, "too-large"),
        other => panic!("{other:?}"),
    }
    let stub = Stub::start();
    stub.file("/big.idml", vec![0u8; 5000]);
    let s = server(1, settings(), Auth::open(), |c| {
        c.max_input_bytes = 1000;
        c.fetch = FetchPolicy::new(&[stub.origin()], true, FetchLimits::default()).unwrap();
    });
    let id = s
        .jobs
        .submit(spec(json!({
            "operation": "info",
            "inputs": [{ "path": "big.idml", "url": stub.url("/big.idml") }],
            "params": { "document": "big.idml" },
        })))
        .unwrap()
        .id;
    let done = wait(&s.jobs, &id);
    assert_eq!(done.state, JobState::Failed);
    assert_eq!(done.error.unwrap().code, "too-large");
}

#[test]
fn an_operation_past_its_time_limit_fails() {
    let s = server(
        1,
        WorkerSettings {
            budget_ms: Some(300),
            ..settings()
        },
        Auth::open(),
        |_| {},
    );
    let id = s
        .jobs
        .submit(spec(json!({
            "operation": "script",
            "inputs": [{ "path": "spin.js", "data": b64(b"while (true) {}") }],
            "params": { "script": "spin.js" },
        })))
        .unwrap()
        .id;
    let done = wait(&s.jobs, &id);
    assert_eq!(done.state, JobState::Failed);
    assert_eq!(done.error.unwrap().code, "script-error");
}

/// A job's script fetches pictures from the origins its server lists, as
/// its inputs are: the one policy (engine ADR 1361).
#[test]
fn a_job_s_data_run_is_granted_the_server_s_origins() {
    let s = server(
        1,
        WorkerSettings {
            fetch: FetchPolicy::new(&["https://img.test".into()], false, FetchLimits::default())
                .unwrap(),
            ..settings()
        },
        Auth::open(),
        |_| {},
    );
    let source = br#"
        const d = paged.create({ size: "a5" });
        for (const origin of ["https://img.test", "https://other.test"]) {
          try { d.dataApply({ allowOrigins: [origin] }); } catch (e) { console.log(String(e.message)); }
        }
    "#;
    let id = s
        .jobs
        .submit(spec(json!({
            "operation": "script",
            "inputs": [{ "path": "data.js", "data": b64(source) }],
            "params": { "script": "data.js" },
        })))
        .unwrap()
        .id;
    let done = wait(&s.jobs, &id);
    let said = serde_json::to_string(&done).unwrap();
    assert_eq!(done.state, JobState::Succeeded, "{said}");
    // Granted: the run goes on to look for bindings, which there are none of.
    assert!(said.contains("no bindings"), "{said}");
    assert!(
        said.contains("the origin https://other.test is not one this host was started with"),
        "{said}"
    );
}

#[test]
fn a_waiting_job_is_cancelled_at_once() {
    let s = server(
        1,
        WorkerSettings {
            budget_ms: Some(1500),
            ..settings()
        },
        Auth::open(),
        |_| {},
    );
    let busy = s
        .jobs
        .submit(spec(json!({
            "operation": "script",
            "inputs": [{ "path": "spin.js", "data": b64(b"while (true) {}") }],
            "params": { "script": "spin.js" },
        })))
        .unwrap()
        .id;
    let waiting = s
        .jobs
        .submit(template_job(
            "info",
            json!({ "document": "single-record.idml" }),
        ))
        .unwrap()
        .id;
    let r = call(
        &s.service,
        "POST",
        &format!("/jobs/{waiting}/cancel"),
        b"",
        &[],
    );
    assert_eq!(r.status, 200, "{}", String::from_utf8_lossy(&r.body));
    assert_eq!(json(&r)["state"], "cancelled");
    // Cancelling it again: it has ended.
    let r = call(&s.service, "DELETE", &format!("/jobs/{waiting}"), b"", &[]);
    assert_eq!(r.status, 409);
    assert_eq!(wait(&s.jobs, &busy).state, JobState::Failed);
    assert_eq!(s.jobs.status(&waiting).unwrap().state, JobState::Cancelled);
}

#[test]
fn ended_jobs_go_when_their_retention_is_over() {
    let s = server(1, settings(), Auth::open(), |c| {
        c.retention = Duration::from_millis(300);
    });
    let id = s
        .jobs
        .submit(template_job(
            "info",
            json!({ "document": "single-record.idml" }),
        ))
        .unwrap()
        .id;
    succeeded(&wait(&s.jobs, &id));
    let folder = s.store().join("jobs").join(&id);
    // The janitor drops the record, then removes the folder outside the
    // store's lock: wait for both (ADR 228: no race on which is seen).
    for _ in 0..100 {
        if s.jobs.status(&id).is_none() && !folder.exists() {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    assert!(s.jobs.status(&id).is_none(), "the job is removed");
    assert!(!folder.exists(), "with its folder");
    let r = call(&s.service, "GET", &format!("/jobs/{id}"), b"", &[]);
    assert_eq!(r.status, 404);
}

#[test]
fn a_full_queue_answers_429_and_a_full_store_evicts_the_oldest_ended_job() {
    let s = server(1, settings(), Auth::open(), |c| c.max_queued = 0);
    let body = json!({ "operation": "info", "params": { "document": "a.idml" } });
    let r = call(
        &s.service,
        "POST",
        "/jobs",
        body.to_string().as_bytes(),
        &[],
    );
    assert_eq!(r.status, 429);
    assert_eq!(json(&r)["error"]["code"], "queue-full");

    let s = server(1, settings(), Auth::open(), |c| c.max_jobs = 1);
    let first = s
        .jobs
        .submit(template_job(
            "info",
            json!({ "document": "single-record.idml" }),
        ))
        .unwrap()
        .id;
    wait(&s.jobs, &first);
    let second = s
        .jobs
        .submit(template_job(
            "info",
            json!({ "document": "single-record.idml" }),
        ))
        .unwrap()
        .id;
    assert!(s.jobs.status(&first).is_none(), "the ended job made room");
    succeeded(&wait(&s.jobs, &second));
}

#[test]
fn keys_are_asked_for_except_on_a_signed_url() {
    const KEY: &str = "test-key-not-a-secret-0123456789";
    let s = server(
        1,
        settings(),
        Auth::with_keys([KEY.to_string()]).unwrap(),
        |_| {},
    );
    let body = template_job(
        "export",
        json!({ "document": "single-record.idml", "format": "pdf" }),
    );
    let body = serde_json::to_vec(&body).unwrap();
    let r = call(&s.service, "POST", "/jobs", &body, &[]);
    assert_eq!(r.status, 401);
    assert_eq!(json(&r)["error"]["code"], "unauthenticated");
    let r = call(
        &s.service,
        "POST",
        "/jobs",
        &body,
        &[("authorization", "Bearer wrong-key-0123456789")],
    );
    assert_eq!(r.status, 401);
    assert_eq!(json(&r)["error"]["code"], "unauthorized");
    let r = call(&s.service, "POST", "/jobs", &body, &[("x-api-key", KEY)]);
    assert_eq!(r.status, 202, "{}", String::from_utf8_lossy(&r.body));
    let id = json(&r)["id"].as_str().unwrap().to_string();
    let done = wait(&s.jobs, &id);
    succeeded(&done);
    let url = local(done.outputs[0].url.as_deref().unwrap());
    assert_eq!(call(&s.service, "GET", &url, b"", &[]).status, 200);
    let bearer = format!("Bearer {KEY}");
    let r = call(
        &s.service,
        "GET",
        "/jobs",
        b"",
        &[("authorization", &bearer)],
    );
    assert_eq!(r.status, 200);
    assert_eq!(json(&r)["jobs"][0]["id"], id.as_str());
    assert!(paged_jobs::auth::check_exposure(&Auth::open(), "0.0.0.0").is_err());
    assert!(paged_jobs::auth::check_exposure(&Auth::open(), "127.0.0.1").is_ok());
}

#[test]
fn a_bad_spec_is_the_clients_error() {
    let s = server(1, settings(), Auth::open(), |_| {});
    for (body, code) in [
        (
            json!({ "operation": "explode", "params": {} }),
            "unknown-operation",
        ),
        (
            json!({ "operation": "info", "inputs": [{ "path": "../x", "data": "" }], "params": {} }),
            "invalid-spec",
        ),
        (
            json!({ "operation": "info", "inputs": [{ "path": "out/x", "data": "" }], "params": {} }),
            "invalid-spec",
        ),
        (
            json!({ "operation": "info", "outputs": [{ "path": "x.pdf" }], "params": {} }),
            "invalid-spec",
        ),
    ] {
        let r = call(
            &s.service,
            "POST",
            "/jobs",
            body.to_string().as_bytes(),
            &[],
        );
        assert_eq!(r.status, 400, "{body}");
        assert_eq!(json(&r)["error"]["code"], code, "{body}");
    }
    let r = call(
        &s.service,
        "POST",
        "/jobs",
        b"{\"operation\":\"info\",\"surprise\":1}",
        &[],
    );
    assert_eq!(r.status, 400);
    assert_eq!(json(&r)["error"]["code"], "invalid-spec");
    // A parameter the operation does not take fails the job, named.
    let id = s
        .jobs
        .submit(template_job(
            "export",
            json!({ "document": "single-record.idml", "format": "pdf", "colour": "blue" }),
        ))
        .unwrap()
        .id;
    let done = wait(&s.jobs, &id);
    assert_eq!(done.state, JobState::Failed);
    let e = done.error.unwrap();
    assert_eq!(e.code, "invalid-params");
    assert!(e.message.contains("colour"), "{e:?}");
}

#[test]
fn every_operation_runs() {
    let s = server(2, settings(), Auth::open(), |_| {});
    let doc = "single-record.idml";
    let cases = [
        (
            "export",
            json!({ "document": doc, "format": "idml", "to": "copy.idml" }),
        ),
        (
            "export",
            json!({ "document": doc, "format": "pdf", "separate": true, "to": "p.pdf" }),
        ),
        (
            "export",
            json!({ "document": doc, "format": "png", "dpi": 18, "pages": "1" }),
        ),
        (
            "export",
            json!({ "document": doc, "format": "svg", "pages": "1", "render": { "minify": true } }),
        ),
        (
            "dataMerge",
            json!({ "document": doc, "source": "single-record.csv", "format": "pdf" }),
        ),
        (
            "info",
            json!({ "document": doc, "links": true, "fonts": true, "fields": true, "preflight": true }),
        ),
        ("package", json!({ "document": doc })),
    ];
    let ids: Vec<(String, String)> = cases
        .iter()
        .map(|(op, params)| {
            let id = s.jobs.submit(template_job(op, params.clone())).unwrap().id;
            (op.to_string(), id)
        })
        .collect();
    for (op, id) in ids {
        let done = wait(&s.jobs, &id);
        succeeded(&done);
        match op.as_str() {
            "dataMerge" => {
                assert!(done.result["merge"].is_object(), "{}", done.result);
                assert!(done.outputs.iter().any(|o| o.path == "single-record.pdf"));
            }
            "info" => {
                assert!(done.result["pages"].is_array(), "{}", done.result);
                assert!(done.result["fonts"].is_array());
                assert!(done.result["preflight"].is_object());
                let fields = done.result["fields"]["fields"].as_array().unwrap();
                assert!(
                    !fields.is_empty(),
                    "the template's merge fields: {}",
                    done.result
                );
            }
            "package" => assert!(done.outputs.iter().any(|o| o.path.starts_with("package/"))),
            _ => assert!(!done.outputs.is_empty()),
        }
    }
}

/// A spread an image (engine ADR 1356): the facing template's pages 2 and
/// 3 share a spread, so its three pages give two images, each named by its
/// spread's first page, the second twice as wide.
#[test]
fn a_spreads_export_writes_one_image_a_spread() {
    let s = server(1, settings(), Auth::open(), |_| {});
    let template = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../corpus/ids-scripts/templates/rulers.idml");
    let job = spec(json!({
        "operation": "export",
        "inputs": [{ "path": "rulers.idml", "data": b64(&std::fs::read(template).unwrap()) }],
        "params": {
            "document": "rulers.idml",
            "format": "png",
            "dpi": 9,
            "to": "s.png",
            "render": { "spreads": true },
        },
    }));
    let done = wait(&s.jobs, &s.jobs.submit(job).unwrap().id);
    succeeded(&done);
    assert_eq!(
        done.result["files"],
        json!([
            { "spread": 1, "page": 1, "path": "s.png" },
            { "spread": 2, "page": 2, "path": "s-2.png" },
        ]),
        "{}",
        done.result
    );
    let work = s.store().join("jobs").join(&done.id).join("work");
    let width = |name: &str| {
        let png = std::fs::read(work.join("out").join(name)).unwrap();
        u32::from_be_bytes(png[16..20].try_into().unwrap())
    };
    let (page, spread) = (width("s.png"), width("s-2.png"));
    assert!(
        spread > page * 3 / 2,
        "the spread is {spread} px wide, a page {page} px"
    );
    // The scratch folder is gone.
    for entry in std::fs::read_dir(&work).unwrap() {
        let name = entry.unwrap().file_name();
        assert!(!name.to_string_lossy().starts_with(".spreads"), "{name:?}");
    }
}

/// Engine ADR 1386: `dataPublish` runs `paged data publish` as a job. A
/// document that carries no data bindings fails with the reason; an option
/// the run does not know is refused before anything runs.
#[test]
fn a_publish_job_says_why_it_cannot_run() {
    let s = server(1, settings(), Auth::open(), |_| {});
    let id = s
        .jobs
        .submit(template_job(
            "dataPublish",
            json!({ "document": "single-record.idml", "options": { "record": 0 } }),
        ))
        .unwrap()
        .id;
    let done = wait(&s.jobs, &id);
    assert_eq!(done.state, JobState::Failed);
    let e = done.error.unwrap();
    assert!(e.message.contains("no bindings"), "{e:?}");
    assert!(done.outputs.is_empty());

    let id = s
        .jobs
        .submit(template_job(
            "dataPublish",
            json!({ "document": "single-record.idml", "options": { "proff": "p.json" } }),
        ))
        .unwrap()
        .id;
    let done = wait(&s.jobs, &id);
    assert_eq!(done.state, JobState::Failed);
    assert!(done.error.unwrap().message.contains("proff"));
}

/// A request id (engine ADR 1360, amendment of 2026-12-13): the same request
/// sent again answers the job it made, whatever the order of its keys; the
/// id with another request is refused; the status is the client's receipt.
#[test]
fn a_request_sent_again_answers_its_job_and_a_reused_id_is_refused() {
    let s = server(1, settings(), Auth::open(), |_| {});
    let post = |body: Value| {
        call(
            &s.service,
            "POST",
            "/jobs",
            body.to_string().as_bytes(),
            &[("content-type", "application/json")],
        )
    };
    let first = post(json!({
        "operation": "info",
        "params": { "document": "a.idml", "fonts": [] },
        "requestId": "publish-2026-12-13-lighting",
    }));
    assert_eq!(first.status, 202);
    let first = json(&first);
    assert_eq!(first["requestId"], "publish-2026-12-13-lighting");
    assert_eq!(first["requestDigest"].as_str().map(str::len), Some(64));
    // The same request, its keys in another order: the same job.
    let again = post(json!({
        "requestId": "publish-2026-12-13-lighting",
        "params": { "fonts": [], "document": "a.idml" },
        "operation": "info",
    }));
    assert_eq!(again.status, 202);
    assert_eq!(json(&again)["id"], first["id"]);
    assert_eq!(s.jobs.list().len(), 1, "no second job");
    // Another request under the id: refused, naming the job it made.
    let other = post(json!({
        "operation": "info",
        "params": { "document": "b.idml" },
        "requestId": "publish-2026-12-13-lighting",
    }));
    assert_eq!(other.status, 409);
    let error = json(&other)["error"].clone();
    assert_eq!(error["code"], "request-id-reused", "{error}");
    assert!(
        error["message"]
            .as_str()
            .unwrap()
            .contains(first["id"].as_str().unwrap()),
        "{error}"
    );
    // An id that is no id.
    let bad = post(json!({
        "operation": "info",
        "params": { "document": "a.idml" },
        "requestId": "two words",
    }));
    assert_eq!(bad.status, 400);
    // Without an id, every request is a job of its own.
    let plain = json!({ "operation": "info", "params": { "document": "a.idml" } });
    assert_ne!(json(&post(plain.clone()))["id"], json(&post(plain))["id"]);
}
