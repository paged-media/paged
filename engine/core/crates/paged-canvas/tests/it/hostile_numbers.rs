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

//! Hostile numbers. Every numeric attribute of a few fixtures is written
//! as NaN, an infinity, a number past any page, zero and a negative one,
//! one attribute at a time; each file must load, lay out, save and export
//! to PDF (or be refused) without a panic and without going on for ever.
//!
//! A size past any page overflows the layout's integer units, which only a
//! debug build stops at (a release build wraps and paints nonsense); that
//! one panic is let through.
//!
//! `PAGED_HOSTILE_NUMBERS=all` sweeps every generated fixture; any other
//! value runs the cases whose name holds it (`StrokeWeight=NaN`).

use std::collections::BTreeSet;
use std::io::{Cursor, Read, Write};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use paged_canvas::channel::ExportPdfWireOptions;
use paged_canvas::export::CanvasExportSession;
use paged_canvas::{CanvasModel, CanvasOptions};

const HOSTILE: [&str; 9] = [
    "NaN",
    "inf",
    "-inf",
    "1e38",
    "-1e38",
    "0",
    "1e-38",
    "-1",
    "4294967295",
];

/// Effects, line ends, tables, sections, columns and text: one fixture
/// each.
const FIXTURES: [&str; 6] = [
    "effects-attrs.idml",
    "line-ends.idml",
    "conditions.idml",
    "tables.idml",
    "text-advanced.idml",
    "transparency.idml",
];

/// Long after which a case that has not ended never will: an unoptimised
/// build takes half a minute for a page of full-size effect masks.
const NO_END: Duration = Duration::from_secs(180);

type Parts = Vec<(String, Vec<u8>)>;

fn read(package: &[u8]) -> Parts {
    let mut zip = zip::ZipArchive::new(Cursor::new(package)).expect("zip");
    (0..zip.len())
        .map(|i| {
            let mut entry = zip.by_index(i).expect("entry");
            let name = entry.name().expect("name").into_owned();
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).expect("read");
            (name, bytes)
        })
        .collect()
}

fn write(parts: &Parts, changed: usize, body: &str) -> Vec<u8> {
    let stored =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (i, (name, bytes)) in parts.iter().enumerate() {
        zip.start_file(name.as_str(), stored).expect("start");
        let bytes = if i == changed { body.as_bytes() } else { bytes };
        zip.write_all(bytes).expect("write");
    }
    zip.finish().expect("finish").into_inner()
}

/// `(tag, attribute, value range)` of every attribute holding only numbers.
fn numeric_attributes(xml: &str) -> Vec<(&str, &str, std::ops::Range<usize>)> {
    let mut out = Vec::new();
    let mut tag = "";
    let mut at = 0;
    while let Some(next) = xml[at..].find(['<', '=']) {
        let i = at + next;
        at = i + 1;
        if xml.as_bytes()[i] == b'<' {
            let end = xml[at..].find([' ', '>', '/', '\n']).unwrap_or(0);
            tag = &xml[at..at + end];
            continue;
        }
        if !xml[at..].starts_with('"') {
            continue;
        }
        let name = xml[..i].rsplit([' ', '\n', '\t']).next().unwrap_or("");
        let value = at + 1..at + 1 + xml[at + 1..].find('"').unwrap_or(0);
        at = value.end + 1;
        if !value.is_empty()
            && xml[value.clone()]
                .split(' ')
                .all(|t| t.parse::<f32>().is_ok())
        {
            out.push((tag, name, value));
        }
    }
    out
}

fn drive(package: &[u8], font: &[u8]) {
    let options = CanvasOptions {
        fonts: vec![font.to_vec()],
        ..CanvasOptions::default()
    };
    let Ok(model) = CanvasModel::load("d", package, options) else {
        return;
    };
    let _ = model.export_paged(1);
    let Ok((mut export, pages)) =
        CanvasExportSession::begin(&model, &ExportPdfWireOptions::default())
    else {
        return;
    };
    for _ in 0..pages {
        if export.export_next_page().is_err() {
            return;
        }
    }
    let _ = export.finish();
}

#[test]
fn no_number_in_a_file_panics_or_hangs_the_engine() {
    let corpus = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus");
    let generated = corpus.join("generated");
    let font = std::fs::read(corpus.join("fonts/Inter.ttf")).expect("font");
    let asked = std::env::var("PAGED_HOSTILE_NUMBERS").unwrap_or_default();
    let all = asked == "all";
    let names: Vec<String> = if all {
        std::fs::read_dir(&generated)
            .expect("generated")
            .filter_map(|e| e.ok()?.file_name().into_string().ok())
            .filter(|n| n.ends_with(".idml"))
            .collect()
    } else {
        FIXTURES.map(String::from).to_vec()
    };

    let mut seen = BTreeSet::new();
    let mut jobs: Vec<(String, Arc<Parts>, usize, String)> = Vec::new();
    for name in names {
        let bytes = std::fs::read(generated.join(&name))
            .unwrap_or_else(|e| panic!("fixture {name} (scripts/regen-fixtures.sh): {e}"));
        let parts = Arc::new(read(&bytes));
        for (pi, (_, body)) in parts.iter().enumerate() {
            let Ok(xml) = std::str::from_utf8(body) else {
                continue;
            };
            for (tag, attribute, at) in numeric_attributes(xml) {
                if !seen.insert(format!("{tag}/{attribute}")) {
                    continue;
                }
                for hostile in HOSTILE {
                    let value = xml[at.clone()]
                        .split(' ')
                        .map(|_| hostile)
                        .collect::<Vec<_>>()
                        .join(" ");
                    let body = format!("{}{value}{}", &xml[..at.start], &xml[at.end..]);
                    let what = format!("{tag}@{attribute}={hostile} ({name})");
                    jobs.push((what, parts.clone(), pi, body));
                }
            }
        }
    }
    assert!(jobs.len() > 500, "only {} cases", jobs.len());
    if !all {
        jobs.retain(|(what, ..)| what.contains(&asked));
    }

    let jobs = Mutex::new(jobs);
    let failed = Mutex::new(Vec::new());
    std::thread::scope(|scope| {
        for _ in 0..std::thread::available_parallelism().map_or(4, |n| n.get().min(6)) {
            scope.spawn(|| loop {
                let Some((what, parts, pi, body)) = jobs.lock().unwrap().pop() else {
                    break;
                };
                let (font, (done, ended)) = (font.clone(), mpsc::channel());
                // A thread of its own, left behind when it does not end.
                std::thread::spawn(move || {
                    let package = write(&parts, pi, &body);
                    let ok = match std::panic::catch_unwind(|| drive(&package, &font)) {
                        Ok(()) => true,
                        Err(why) => why
                            .downcast_ref::<&str>()
                            .is_some_and(|w| w.ends_with("with overflow")),
                    };
                    let _ = done.send(ok);
                });
                match ended.recv_timeout(NO_END) {
                    Ok(true) => {}
                    Ok(false) => failed.lock().unwrap().push(format!("panic: {what}")),
                    Err(_) => failed.lock().unwrap().push(format!("no end: {what}")),
                }
            });
        }
    });
    let mut failed = failed.into_inner().unwrap();
    failed.sort();
    assert!(failed.is_empty(), "{:#?}", failed);
}
