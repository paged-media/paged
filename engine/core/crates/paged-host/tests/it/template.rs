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

//! A template whose fields the engine and a module fill (engine ADR 1548):
//! one step, all of it or nothing, and what `check` calls a change.

use std::path::Path;

use paged_host::template::{self, Filled};
use paged_host::{App, AppOptions, ConsoleSink, NoticeSink, OpenOptions};
use paged_host_api::{DocHandle, FieldFill};
use paged_script::ScriptBudget;
use paged_template::Role;
use serde_json::{json, Value};

/// Marks a text frame as the field `title` and the placed letter's merge
/// field `Name` as `name`.
const FIELDS: &str = r#"
const page = JSON.parse(paged.pages())[0].selfId;
const [letter] = JSON.parse(paged.query("textFrame"));
const field = (on, f) => paged.setPluginMetadata(on, "x-paged:template",
  JSON.stringify({ v: 1, data: { field: f } }));
const box = String(paged.insertTextFrame(page, [20, 20, 60, 300]));
const [story] = JSON.parse(paged.stories()).slice(-1);
paged.insertText(story.selfId, 0, "Old");
field(box, { name: "title", kind: "text" });
const kind = "media.paged.doc.mergeField";
const { grants } = paged.templateFieldKinds().find((k) => k.kind === kind);
field(letter, { name: "name", kind: "module", module: { kind, grants, def: { name: "Name" } } });
"#;

struct Template {
    app: App,
    doc: DocHandle,
}

impl Template {
    fn new() -> Template {
        let mut app = App::new(AppOptions {
            notices: NoticeSink::Keep,
            console: ConsoleSink::Keep,
            assets: OpenOptions {
                no_system_fonts: true,
                ..OpenOptions::default()
            },
            ..AppOptions::default()
        });
        let letter = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../../modules/doc/packages/doc-bundle/test/fixtures")
            .join("template-letter.docx");
        let doc = app.open_file(&letter, &OpenOptions::default()).unwrap();
        app.activate(Some(doc));
        app.session(doc).unwrap().set_role(Role::Author).unwrap();
        let budget = ScriptBudget {
            wall_clock_ms: None,
            ..ScriptBudget::default()
        };
        let made = app.run_script(FIELDS, budget);
        assert_eq!(made.error, None);
        Template { app, doc }
    }

    /// What the fields hold.
    fn holds(&mut self) -> Value {
        let rows = template::fields(self.app.session(self.doc).unwrap()).unwrap();
        rows.iter()
            .map(|r| json!([r["field"]["name"], r["value"]]))
            .collect()
    }

    fn fill(&mut self, values: &Value) -> Filled {
        let values: Vec<FieldFill> = template::values_from_json(values.clone()).unwrap();
        let session = self.app.session(self.doc).unwrap();
        template::fill_as(session, values, Role::Filler).unwrap()
    }

    fn steps(&mut self) -> (usize, usize) {
        let session = self.app.session(self.doc).unwrap();
        let model = session.model().unwrap();
        (model.applied_log_len(), model.redo_log_len())
    }
}

#[test]
fn a_fill_of_both_is_one_undo_step() {
    let mut t = Template::new();
    let before = t.holds();
    let (steps, _) = t.steps();
    let filled = t.fill(&json!({ "title": "New", "name": "Ada" }));
    assert!(matches!(filled, Filled::Applied));
    assert_eq!(t.steps(), (steps + 1, 0));
    let after = t.holds();
    assert_ne!(after[0], before[0]);
    assert_ne!(after[1], before[1]);
    let session = t.app.session(t.doc).unwrap();
    session.model_mut().unwrap().undo().unwrap();
    assert_eq!(t.holds(), before);
}

#[test]
fn a_value_a_module_refuses_leaves_the_engines_fields_too() {
    let mut t = Template::new();
    let (before, steps) = (t.holds(), t.steps());
    let Filled::Refused(problems) = t.fill(&json!({ "title": "New", "name": 7 })) else {
        panic!("a number is no merge field's value");
    };
    let named: Vec<&str> = problems.iter().map(|p| p.name.as_str()).collect();
    assert_eq!(named, ["name"], "{problems:?}");
    assert_eq!(t.holds(), before);
    assert_eq!(t.steps(), steps);
}

#[test]
fn a_form_filled_again_is_a_submission_and_another_change_is_not() {
    let mut submitted = Template::new();
    for name in ["Ada", "", "Grace"] {
        let filled = submitted.fill(&json!({ "title": name, "name": name }));
        assert!(matches!(filled, Filled::Applied), "{name:?}");
    }
    let check = |submitted: &mut Template| {
        let mut blank = Template::new();
        let blank = blank.app.session(blank.doc).unwrap();
        let submission = submitted.app.session(submitted.doc).unwrap();
        template::check(blank, submission).unwrap()
    };
    let checked = check(&mut submitted);
    assert!(checked.found.is_none(), "{:?}", checked.found);
    assert_eq!(checked.values.len(), 2);

    let session = submitted.app.session(submitted.doc).unwrap();
    session.set_role(Role::Author).unwrap();
    let budget = ScriptBudget {
        wall_clock_ms: None,
        ..ScriptBudget::default()
    };
    let moved = r#"const [box] = JSON.parse(paged.query("textFrame"));
        if (!paged.set(box, "frameBounds", [30, 30, 90, 200])) throw new Error("not moved");"#;
    let moved = submitted.app.run_script(moved, budget);
    assert_eq!(moved.error, None);
    let found = check(&mut submitted).found;
    assert!(found.document && !found.pages.is_empty(), "{found:?}");
}
