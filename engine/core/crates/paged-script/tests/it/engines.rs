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

//! Persistent named engines (engine ADR 1328): a run in engine `name`
//! finds what the engine's earlier runs left; a run in no engine, or in
//! another, does not; an engine whose run a budget stopped starts fresh.

use paged_host_api::TestHost;
use paged_script::engines::{engines, PAGED};
use paged_script::{run_on_host, run_on_host_in, ScriptBudget, ScriptResult};

fn run(host: &mut TestHost, engine: Option<&str>, source: &str) -> ScriptResult {
    let clock = || 0.0;
    run_on_host_in(host, engine, source, ScriptBudget::default(), &clock)
}

fn said(result: &ScriptResult) -> String {
    assert_eq!(result.error, None, "{:?}", result.output);
    result.output.join("\n")
}

#[test]
fn a_named_engine_keeps_its_globals_between_runs() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = TestHost::new(dir.path());
    said(&run(
        &mut host,
        Some("session"),
        "var count = 1; function next() { return ++count; }",
    ));
    let r = run(&mut host, Some("session"), "console.log(next(), next())");
    assert_eq!(said(&r), "[log] 2 3");
    // paged.* still answers in a kept engine.
    let r = run(
        &mut host,
        Some("session"),
        "console.log(typeof paged.documents)",
    );
    assert_eq!(said(&r), "[log] function");
    // No engine, or another one: a fresh context.
    let r = run(&mut host, None, "console.log(typeof next)");
    assert_eq!(said(&r), "[log] undefined");
    let r = run(&mut host, Some("other"), "console.log(typeof next)");
    assert_eq!(said(&r), "[log] undefined");
    let clock = || 0.0;
    let r = run_on_host(
        &mut host,
        "console.log(typeof count)",
        ScriptBudget::default(),
        &clock,
    );
    assert_eq!(said(&r), "[log] undefined");
    assert_eq!(engines(&mut host).names(PAGED), ["other", "session"]);
}

#[test]
fn an_engine_a_budget_stopped_starts_fresh() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = TestHost::new(dir.path());
    said(&run(&mut host, Some("e"), "var kept = 'yes'"));
    let tight = ScriptBudget {
        loop_iterations: 1000,
        ..ScriptBudget::default()
    };
    let clock = || 0.0;
    let stopped = run_on_host_in(&mut host, Some("e"), "while (true) {}", tight, &clock);
    assert!(stopped.budget_kind.is_some(), "{:?}", stopped.error);
    let r = run(&mut host, Some("e"), "console.log(typeof kept)");
    assert_eq!(said(&r), "[log] undefined");
}

#[test]
fn a_script_error_keeps_the_engine() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = TestHost::new(dir.path());
    let r = run(&mut host, Some("e"), "var kept = 2; throw new Error('no')");
    assert!(r.error.is_some());
    let r = run(&mut host, Some("e"), "console.log(kept)");
    assert_eq!(said(&r), "[log] 2");
}
