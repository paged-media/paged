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

//! Engine ADR 1329 — `#targetengine "name"` runs in the host's persistent
//! engine of that name (paged's named engines, ADR 1328), `main` and no
//! directive in a fresh one; UXP's entry points: `require("indesign")` is
//! the same object model, `require("uxp").script` gives `args` and
//! `setResult`.

use paged_compat_ids_dom::{run, IdsValue, Language, Origin, RunBudget, RunOutcome, RunRequest};
use paged_host_api::TestHost;

fn host() -> (tempfile::TempDir, TestHost) {
    let dir = tempfile::tempdir().unwrap();
    let host = TestHost::new(dir.path());
    (dir, host)
}

fn request(language: Language, source: &str) -> RunRequest {
    RunRequest {
        language,
        source: source.to_string(),
        origin: Origin::Text,
        args: Vec::new(),
        budget: RunBudget::default(),
    }
}

fn jsx(host: &mut TestHost, source: &str) -> RunOutcome {
    run(host, request(Language::ExtendScript, source))
}

fn value(out: RunOutcome) -> IdsValue {
    assert!(out.error.is_none(), "{:?}", out.error);
    out.result
}

#[test]
fn a_named_engine_keeps_its_globals_and_main_does_not() {
    let (_dir, mut host) = host();
    value(jsx(
        &mut host,
        "#targetengine \"session\"\nvar calls = 0; function count() { return ++calls; }\n$.engineName",
    ));
    assert_eq!(
        value(jsx(
            &mut host,
            "#targetengine \"session\"\ncount(); count()"
        )),
        IdsValue::Int(2)
    );
    assert_eq!(
        value(jsx(
            &mut host,
            "#targetengine session\n$.engineName + ' ' + count()"
        )),
        IdsValue::String("session 3".into())
    );
    // `main` and no directive: a fresh engine each run.
    assert_eq!(
        value(jsx(&mut host, "#targetengine \"main\"\ntypeof count")),
        IdsValue::String("undefined".into())
    );
    assert_eq!(
        value(jsx(&mut host, "var main1 = 1; $.engineName")),
        IdsValue::String("main".into())
    );
    assert_eq!(
        value(jsx(&mut host, "typeof main1")),
        IdsValue::String("undefined".into())
    );
    // Another name is another engine.
    assert_eq!(
        value(jsx(&mut host, "#targetengine other\ntypeof count")),
        IdsValue::String("undefined".into())
    );
    assert_eq!(
        paged_compat_ids_dom::engine::names(&mut host),
        ["other", "session"]
    );
}

/// An error in a kept engine maps to the file and line of the run that
/// raised it, also for a function an earlier run defined.
#[test]
fn errors_in_a_kept_engine_name_their_run() {
    let (_dir, mut host) = host();
    value(jsx(
        &mut host,
        "#targetengine e\nfunction boom() {\n  return missing.x;\n}\n1",
    ));
    let out = jsx(&mut host, "#targetengine e\n\n\nboom()");
    let e = out.error.expect("boom throws");
    assert_eq!((e.number, e.line), (2, Some(3)), "{e:?}");
    // A caught error is shaped as before.
    assert_eq!(
        value(jsx(
            &mut host,
            "#targetengine e\ntry { boom() } catch (x) { x.number }"
        )),
        IdsValue::Int(2)
    );
}

#[test]
fn an_engine_a_budget_stopped_starts_fresh() {
    let (_dir, mut host) = host();
    value(jsx(&mut host, "#targetengine e\nvar kept = 1"));
    let mut req = request(Language::ExtendScript, "#targetengine e\nwhile (true) {}");
    req.budget.loop_iterations = 1000;
    let out = run(&mut host, req);
    assert_eq!(out.error.unwrap().paged_code, "overBudget");
    assert_eq!(
        value(jsx(&mut host, "#targetengine e\ntypeof kept")),
        IdsValue::String("undefined".into())
    );
}

#[test]
fn uxp_scripts_reach_the_same_object_model_and_their_arguments() {
    let (_dir, mut host) = host();
    let mut req = request(
        Language::Uxp,
        r#"
            const { app } = require("indesign");
            const { script } = require("uxp");
            app.scriptPreferences.measurementUnit = require("indesign").MeasurementUnits.MILLIMETERS;
            script.setResult([script.args.length, script.args[0], script.args[1], app.scriptArgs.getValue("b")]);
        "#,
    );
    req.args = vec![("a".into(), "1".into()), ("b".into(), "x=y".into())];
    assert_eq!(
        value(run(&mut host, req)),
        IdsValue::List(vec![
            IdsValue::Int(2),
            IdsValue::String("a=1".into()),
            IdsValue::String("b=x=y".into()),
            IdsValue::String("x=y".into()),
        ])
    );
    // The preference a UXP script set is the one ExtendScript reads: one
    // model, one session.
    let out = jsx(
        &mut host,
        "app.scriptPreferences.measurementUnit == MeasurementUnits.MILLIMETERS",
    );
    assert_eq!(value(out), IdsValue::Bool(true));
}
