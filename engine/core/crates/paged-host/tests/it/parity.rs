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
//! The modules without an editor (engine ADR 1539): a script gets what the
//! editor gives it, line for line. The recorded lines are the module's own;
//! its bundle runs the same script over the editor's host.

use paged_host::{App, AppOptions, ConsoleSink, NoticeSink};
use paged_host_api::OpenOptions;
use paged_script::ScriptBudget;

/// The lines `source` logs on a new document, and the error it ended with.
fn log(source: &str) -> (Vec<String>, Option<String>) {
    let mut app = App::new(AppOptions {
        mounts: Vec::new(),
        assets: OpenOptions::default(),
        notices: NoticeSink::Keep,
        console: ConsoleSink::Keep,
        profiles: Vec::new(),
    });
    let doc = app.create_document(&Default::default()).unwrap();
    app.activate(Some(doc));
    let budget = ScriptBudget {
        wall_clock_ms: None,
        ..ScriptBudget::default()
    };
    let r = app.run_script(source, budget);
    let lines = r.output.iter();
    let lines = lines.map(|l| l.trim_start_matches("[log] ").to_string());
    (lines.collect(), r.error.map(|e| e.to_string()))
}

/// The script `name`.js under `modules/` logs what `name`.log records.
fn logs_the_recorded_lines(name: &str) {
    let modules = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../../modules");
    let script = std::fs::read_to_string(format!("{modules}/{name}.js")).unwrap();
    let record = format!("{modules}/{name}.log");
    let (lines, error) = log(&script);
    let said = lines.join("\n") + "\n";
    if std::env::var_os("PAGED_UPDATE_GOLDEN").is_some() {
        std::fs::write(&record, &said).unwrap();
    }
    assert_eq!(error, None, "{said}");
    let recorded = std::fs::read_to_string(&record).unwrap_or_default();
    for (n, (said, recorded)) in said.lines().zip(recorded.lines()).enumerate() {
        assert_eq!(said, recorded, "line {}", n + 1);
    }
    assert_eq!(said.lines().count(), recorded.lines().count());
}

/// Web frames (web ADR 420); the editor's half is web-bundle's
/// `test/conformance/objects-parity.spec.ts`.
#[test]
fn web_frames() {
    logs_the_recorded_lines("web/packages/web-conformance/objects/objects");
}

/// PDF and Illustrator artwork (publish ADR 662); the editor's half is
/// pdf-bundle's `test/headless/parity.spec.ts`.
#[test]
fn artwork() {
    logs_the_recorded_lines("publish/packages/pdf-bundle/test/parity/artwork");
}

#[test]
fn what_opens_a_panel_says_so() {
    for (command, why) in [
        ("web.command.openWebSource", "Web source panel"),
        ("pdf.choosePage", "import panel"),
        ("pdf.importPdf", "by its path"),
    ] {
        let (lines, error) = log(&format!(
            r#"try {{ await paged.invoke("media.paged.{command}", {{ bytes: "AAAA" }}); }}
            catch (e) {{ console.log(e.code, e.message); }}"#
        ));
        assert_eq!(error, None);
        assert!(lines[0].starts_with("unmapped"), "{lines:?}");
        assert!(lines[0].contains(why), "{lines:?}");
    }
}
