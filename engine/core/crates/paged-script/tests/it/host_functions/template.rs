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

//! A template field's approved remedy (engine ADR 1399): the author marks
//! a text frame as the field `name` and approves two lines; the filler puts
//! the remedy in force there, or takes it away.

use super::*;

const FIELD: &str = r#"'{"v":1,"data":{"field":{"name":"name","kind":"text","constraints":{"remedies":[{"kind":"lines","lines":2}]}}}}'"#;

fn session(m: &mut CanvasModel, role: paged_template::Role) {
    m.set_session_policy(paged_template::SessionPolicy {
        role,
        overrides: vec![],
    });
}

/// A text frame the author made the field `name`; the filler's session.
/// Returns the model and the frame's id.
fn field() -> (CanvasModel, String) {
    let (mut m, _, tf, _) = with_story("Alexandra Montgomery");
    session(&mut m, paged_template::Role::Author);
    ok(
        &mut m,
        &format!("paged.setPluginMetadata({tf:?}, 'x-paged:template', {FIELD})"),
    );
    session(&mut m, paged_template::Role::Filler);
    let id = tf.rsplit(':').next().expect("an id").to_string();
    (m, id)
}

#[test]
fn apply_field_remedy() {
    covers!("script:paged.applyFieldRemedy");
    let (mut m, id) = field();
    let two = "{ kind: 'lines', lines: 2 }";
    throws(
        &mut m,
        &format!("paged.applyFieldRemedy(Symbol('f'), {id:?}, {two})"),
        SYMBOL_TO_STRING,
    );
    throws(
        &mut m,
        &format!("paged.applyFieldRemedy('name', {id:?}, 'two lines')"),
        "remedy",
    );
    refuses(
        &mut m,
        &format!("paged.applyFieldRemedy('other', {id:?}, {two})"),
        "false",
    );
    refuses(
        &mut m,
        &format!("paged.applyFieldRemedy('name', {id:?}, {{ kind: 'lines', lines: 3 }})"),
        "false",
    );
    refuses(
        &mut m,
        &format!("paged.applyFieldRemedy('name', {id:?})"),
        "false",
    );
    writes(
        &mut m,
        &format!("paged.applyFieldRemedy('name', {id:?}, {two})"),
        "true",
    );
    refuses(
        &mut m,
        &format!("paged.applyFieldRemedy('name', {id:?}, {two})"),
        "false",
    );
    writes(
        &mut m,
        &format!("paged.applyFieldRemedy('name', {id:?})"),
        "true",
    );
}

#[test]
fn open_as_template() {
    covers!("script:paged.openAsTemplate");
    let (mut m, _, tf, _) = with_story("Alexandra Montgomery");
    session(&mut m, paged_template::Role::Author);
    throws(&mut m, "paged.openAsTemplate({ all: true })", "all");
    throws(&mut m, "paged.openAsTemplate()", "");
    ok(&mut m, &format!("paged.set({tf:?}, 'itemName', 'Name')"));
    let call =
        "JSON.stringify(paged.openAsTemplate({ names: true }).fields.map(f => f.field.name))";
    writes(&mut m, call, r#"["Name"]"#);
    session(&mut m, paged_template::Role::Filler);
    throws(&mut m, "paged.openAsTemplate({ names: true })", "");
}

/// The kinds are the host's: a document without one has none.
#[test]
fn template_field_kinds() {
    covers!("script:paged.templateFieldKinds");
    let (mut m, ..) = with_story("Alexandra Montgomery");
    assert_eq!(ok(&mut m, "paged.templateFieldKinds().length"), "0");
}
