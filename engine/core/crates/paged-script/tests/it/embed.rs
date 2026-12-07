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

//! Engine ADR 1327 — paged's object model inside another runtime's
//! context: armed on a host, installed without globals, concluded as a
//! paged run is (one undo step per document written).

use boa_engine::{js_string, Source};
use paged_action::js::{sandbox_context, JsBudget, Sandbox};
use paged_canvas::CanvasOptions;
use paged_host_api::{DocumentHost, TestHost};
use paged_script::{embed_on_host, ScriptBudget};

fn text(v: boa_engine::JsValue) -> String {
    v.as_string().expect("a string").to_std_string_escaped()
}

#[test]
fn another_runtime_holds_the_object_model_without_its_globals() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::copy(
        concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../corpus/ids-scripts/templates/basic.idml"
        ),
        dir.path().join("basic.idml"),
    )
    .expect("the template");
    // The template's face, so its text is set and its frames hold lines.
    let font = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../corpus/fonts/OpenSans.ttf"
    ))
    .expect("the template's face");
    let options = CanvasOptions {
        fonts: vec![font],
        ..CanvasOptions::default()
    };
    let mut host = TestHost::with_options(dir.path(), options);
    let mut ctx = sandbox_context(Sandbox {
        budget: JsBudget {
            loop_iterations: 10_000_000,
            recursion_depth: 512,
        },
        stack_size: None,
        fixed_clock: false,
    })
    .unwrap();
    let clock = || 0.0;
    let embedded = embed_on_host(&mut host, &ScriptBudget::default(), &clock);
    let paged = embedded.install(&mut ctx).expect("installs");
    let globals = ctx
        .eval(Source::from_bytes(
            "[typeof paged, typeof console].join(' ')",
        ))
        .unwrap();
    assert_eq!(
        text(globals),
        "undefined undefined",
        "the other runtime's scripts see only their own globals"
    );
    ctx.global_object()
        .set(js_string!("bridge"), paged, false, &mut ctx)
        .unwrap();
    let read = ctx
        .eval(Source::from_bytes(
            r#"const d = bridge.open("/basic.idml");
               const f = d.frames.toArray().find((x) => x.label === "body");
               f.label = "main";
               [d.pages.length, f.frameText.length, f.label, f.story.content.split("\n").length].join(" ")"#,
        ))
        .unwrap();
    assert_eq!(text(read), "2 58 main 2");
    drop(ctx);
    let outcome = embedded.finish();
    assert!(outcome.writes > 0, "the label was written");
    let doc = host.documents()[0];
    let model = host.model(doc).unwrap();
    model.undo().expect("the run's one step");
    assert_eq!(model.undo().map(|_| ()), None, "nothing before the run");
}
