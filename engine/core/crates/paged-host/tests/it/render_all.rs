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

//! Engine ADR 1356 — several images at once: each is the file its page
//! gives alone, they are told in page order, and a file that cannot be
//! written is an error.

use std::path::{Path, PathBuf};

use paged_host::render::render_pages;
use paged_host::{DocSession, NoticeSink, OpenOptions, RenderOptions};

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("paged-host-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Enough pages to keep every thread busy more than once.
const PAGES: std::ops::RangeInclusive<usize> = 1..=12;

fn options() -> RenderOptions {
    RenderOptions {
        pages: Some(format!("{}-{}", PAGES.start(), PAGES.end())),
        dpi: 36.0,
        ..RenderOptions::default()
    }
}

fn open(session: &mut DocSession) -> paged_canvas::DocumentHandle {
    let doc = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus/generated/annual-base.idml");
    session
        .open(&doc, &OpenOptions::default())
        .expect("open the document")
}

#[test]
fn several_pages_are_the_files_each_gives_alone_told_in_order() {
    let dir = scratch("render-all");
    let mut session = DocSession::with_sink(NoticeSink::Keep);
    let handle = open(&mut session);
    let mut told = Vec::new();
    render_pages(&mut session, &handle, &options(), &dir, |page| {
        assert!(page.path.is_file(), "told once written");
        told.push(page.index + 1);
    })
    .expect("render the pages");
    assert_eq!(told, PAGES.collect::<Vec<_>>());

    for n in PAGES {
        let alone = dir.join("alone.png");
        let one = RenderOptions {
            pages: Some(n.to_string()),
            ..options()
        };
        render_pages(&mut session, &handle, &one, &alone, |_| {}).expect("render one page");
        let name = format!("page-{n:03}.png");
        assert!(
            std::fs::read(dir.join(&name)).unwrap() == std::fs::read(&alone).unwrap(),
            "{name} is the page's own file"
        );
    }
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn an_image_that_cannot_be_written_is_an_error_and_the_ones_before_it_are_told() {
    let dir = scratch("render-refused");
    // A folder stands where page 3's file goes.
    std::fs::create_dir_all(dir.join("page-003.png/taken")).unwrap();
    let mut session = DocSession::with_sink(NoticeSink::Keep);
    let handle = open(&mut session);
    let mut told = Vec::new();
    let refused = render_pages(&mut session, &handle, &options(), &dir, |page| {
        told.push(page.index + 1);
    });
    assert!(refused.is_err());
    assert_eq!(told[..2], [1, 2]);
    assert!(!told.contains(&3));
    std::fs::remove_dir_all(&dir).unwrap();
}
