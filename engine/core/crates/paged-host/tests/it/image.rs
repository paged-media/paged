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

//! The image module without an editor: its actions from a script (engine
//! ADR 1570).

#![allow(non_snake_case)] // the `__feat__<id>` suffix links each test to its cockpit feature

use base64::{engine::general_purpose::STANDARD, Engine as _};
use paged_host::{App, AppOptions, ConsoleSink, NoticeSink};
use paged_host_api::OpenOptions;
use paged_script::ScriptBudget;
use serde_json::Value;

fn app() -> App {
    App::new(AppOptions {
        mounts: Vec::new(),
        assets: OpenOptions::default(),
        notices: NoticeSink::Keep,
        console: ConsoleSink::Keep,
        profiles: Vec::new(),
    })
}

/// What `source` logs, one entry per call; its error fails the test.
fn log(app: &mut App, source: &str) -> Vec<String> {
    let budget = ScriptBudget {
        wall_clock_ms: None,
        ..ScriptBudget::default()
    };
    let r = app.run_script(source, budget);
    assert_eq!(r.error, None, "{source}\n{:?}", r.output);
    let lines = r.output.iter();
    lines
        .map(|l| l.trim_start_matches("[log] ").to_string())
        .collect()
}

#[test]
fn a_script_runs_the_image_modules_actions__feat__plugin_platform_actions_door() {
    let mut app = app();
    let out = log(
        &mut app,
        r#"
const ids = paged.actions.list().map((a) => a.id).filter((id) => id.startsWith("media.paged.image/"));
console.log(ids.sort().map((id) => id.slice(18)).join(" "));
"#,
    );
    assert_eq!(
        out,
        ["adjust convert crop fit greyscale info remove-background resize sharpen"]
    );

    // The file the image module's own tests hold the editor to.
    let shared: Value = serde_json::from_str(include_str!(
        "../../../../../../modules/image/glue/test/fixtures/action-results.json"
    ))
    .unwrap();
    let result = &shared["results"][0];
    let input = &shared["inputs"][0];
    let bytes = STANDARD.decode(input["base64"].as_str().unwrap()).unwrap();
    let source = format!(
        "const r = paged.actions.runChain({}, {{ bytes: {}, mediaType: {} }});\n\
         console.log(JSON.stringify({{ key: r.key, mediaType: r.output.mediaType, bytes: r.output.bytes }}));",
        result["chain"],
        serde_json::to_string(&bytes).unwrap(),
        input["mediaType"],
    );
    let ran: Value = serde_json::from_str(&log(&mut app, &source)[0]).unwrap();
    assert_eq!(ran["key"], result["key"]);
    assert_eq!(ran["mediaType"], result["mediaType"]);
    let made: Vec<u8> = serde_json::from_value(ran["bytes"].clone()).unwrap();
    assert_eq!(paged_host::data::sha256_hex(&made), result["sha256"]);
}
