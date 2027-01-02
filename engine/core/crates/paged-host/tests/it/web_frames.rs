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
//! Web frames without an editor: what a threaded source shows on each page
//! (web ADR 421), and that opening a document changes none of them.

use std::path::{Path, PathBuf};

use paged_host::{App, AppOptions, NoticeSink, OpenOptions, RenderOptions};
use paged_host_api::DocHandle;
use paged_script::ScriptBudget;
use paged_wire::Mutation;
use web_file::{web_frames, WebFrame, LABEL};

const INK: &str = "#c01020";

fn app() -> App {
    App::new(AppOptions {
        notices: NoticeSink::Keep,
        assets: OpenOptions {
            no_system_fonts: true,
            ..OpenOptions::default()
        },
        ..AppOptions::default()
    })
}

/// An HTML file whose text stands in no element, longer than a page.
fn words(dir: &Path) -> PathBuf {
    let file = dir.join("words.html");
    let css = format!("@page {{ size: A6; margin: 10mm }} body {{ color: {INK} }}");
    let text = "word ".repeat(900);
    std::fs::write(&file, format!("<style>{css}</style>{text}")).unwrap();
    file
}

fn open(app: &mut App, file: &Path) -> DocHandle {
    app.open_file(file, &OpenOptions::default()).unwrap()
}

/// Which pages show the words, on the artwork a surface writes.
fn shown(app: &mut App, doc: DocHandle, dir: &Path) -> Vec<bool> {
    let pages = app.session(doc).unwrap().model().unwrap().page_count();
    let out = dir.join("page.svg");
    let page = |n: usize| {
        let options = RenderOptions {
            pages: Some(n.to_string()),
            ..RenderOptions::default()
        };
        app.render_file(doc, &out, &options, |_| {}).unwrap();
        std::fs::read_to_string(&out).unwrap().contains(INK)
    };
    (1..=pages).map(page).collect()
}

fn frame(app: &mut App, doc: DocHandle) -> WebFrame {
    let model = app.session(doc).unwrap().model().unwrap();
    web_frames(model).0.remove(0)
}

#[test]
fn text_in_no_element_goes_on_to_the_next_page() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = app();
    let doc = open(&mut app, &words(dir.path()));
    let shown = shown(&mut app, doc, dir.path());
    assert!(shown.len() > 1, "{shown:?}");
    assert!(shown.iter().all(|page| *page), "{shown:?}");
}

/// A document from before keeps its pages when it is opened and saved. Its
/// text goes on to the next page once its source is written again.
#[test]
fn an_earlier_source_is_laid_out_anew_only_once_it_is_written() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = app();
    let doc = open(&mut app, &words(dir.path()));
    let made = frame(&mut app, doc);
    let label = made.source.envelope().to_string();
    let earlier = label.replace("\"layout\":2,", "");
    assert_ne!(label, earlier);
    let set = Mutation::SetPluginMetadata {
        element_id: made.id.clone(),
        key: LABEL.into(),
        value: Some(earlier),
        caller: None,
    };
    let model = app.session(doc).unwrap().model_mut().unwrap();
    model.apply_mutation(&set).unwrap();
    let file = dir.path().join("earlier.paged");
    app.save_file(doc, Some(&file), false).unwrap();

    let doc = open(&mut app, &file);
    // The text it had on one page is on that page still, and on no other.
    let before = shown(&mut app, doc, dir.path());
    assert!(before.contains(&false), "{before:?}");
    assert!(!app.modified(doc).unwrap());
    app.save_file(doc, None, false).unwrap();
    let doc = open(&mut app, &file);
    assert!(frame(&mut app, doc).source.first_layout);

    app.activate(Some(doc));
    let address = format!("plugin:media.paged.web/webFrame/{}", made.id.raw_id());
    let write = format!(
        "await paged.batch([{{ op: \"set\", address: \"{address}\", path: \"css\",
           value: JSON.parse(await paged.get(\"{address}\", \"css\")) + \" \" }}]);"
    );
    let ran = app.run_script(&write, ScriptBudget::default());
    assert!(ran.error.is_none(), "{:?}", ran.error);
    assert!(shown(&mut app, doc, dir.path()).iter().all(|page| *page));
    let ran = app.run_script("paged.undo();", ScriptBudget::default());
    assert!(ran.error.is_none(), "{:?}", ran.error);
    assert!(frame(&mut app, doc).source.first_layout);
    assert_eq!(shown(&mut app, doc, dir.path()), before);
}
