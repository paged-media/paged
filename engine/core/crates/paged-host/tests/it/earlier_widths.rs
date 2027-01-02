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

//! Sheet ADR 544 — tables placed before the present rule for column widths
//! keep theirs until the workbook changes, and then follow it in place.

use std::path::Path;

use paged_host::App;
use paged_host_api::DocHandle;

use super::sheet::{bound, log, shown};
use super::workbooks::{app, open};

const CONTENTS: &str = "paged/media.paged.sheet/placements/";

/// The ids of the document's tables.
fn tables(app: &mut App, doc: DocHandle) -> Vec<Option<String>> {
    let model = app.session(doc).unwrap().model().unwrap();
    let stories = model.scene().stories.iter();
    let paragraphs = stories.flat_map(|s| &s.story.paragraphs);
    let tables = paragraphs.filter_map(|p| p.table.as_ref());
    tables.map(|t| t.self_id.clone()).collect()
}

/// The recorded width of a column of the document's placed table.
fn width(app: &mut App, doc: DocHandle, col: usize) -> f64 {
    let mut records = bound(app, doc).into_iter().filter_map(|b| b.table);
    records.next().unwrap().widths[col]
}

#[test]
fn a_table_placed_before_the_width_rule_follows_the_workbook_in_place() {
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/sheet/packages/sheet-bundle/test/fixtures");
    for (name, cell, col) in [
        ("earlier-chart.paged", "Data!B2", 1),
        ("earlier-edited.paged", "Sheet1!D2", 0),
        ("earlier-list.paged", "list!B2", 0),
    ] {
        // What a table shows is kept beside it, or only the record knows it.
        for kept in [true, false] {
            let mut app = app();
            let doc = open(&mut app, &fixtures.join(name));
            if !kept {
                let model = app.session(doc).unwrap().model_mut().unwrap();
                for part in model.list_paged_parts(CONTENTS) {
                    // A record names it, so it is not deleted: it is spoiled.
                    model.set_paged_part(part, b"{}".to_vec()).unwrap();
                }
            }
            let (ids, was) = (tables(&mut app, doc), shown(&mut app, doc));
            let read = format!("console.log(await value('cell/{cell}', 'value') !== null);");
            assert_eq!(log(&mut app, doc, &read), ["true"]);
            assert_eq!(width(&mut app, doc, col), 44.2575, "{name}");
            assert_eq!(shown(&mut app, doc), was);

            let write = format!("console.log(await set('cell/{cell}', 'value', '77'));");
            assert_eq!(log(&mut app, doc, &write), [r#"[{"ok":true}]"#]);
            assert_eq!(width(&mut app, doc, col), 48.0, "{name}");
            assert_ne!(shown(&mut app, doc), was, "{name}");
            assert_eq!(tables(&mut app, doc), ids, "{name}: the same table");
        }
    }
}
