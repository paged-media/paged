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

use paged_host::render::{render_pages, ImageFormat};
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
    // The bundled face alone, so that every machine sets the same text.
    let options = OpenOptions {
        no_system_fonts: true,
        ..OpenOptions::default()
    };
    session.open(&doc, &options).expect("open the document")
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

/// Engine ADR 1534 — every format on the list is written, and is what its
/// name says.
#[test]
fn a_page_is_a_file_of_every_format() {
    let dir = scratch("render-formats");
    let mut session = DocSession::with_sink(NoticeSink::Keep);
    let handle = open(&mut session);
    let (w, h) = handle.page_sizes_pt[0];
    for format in ImageFormat::ALL {
        let out = dir.join(format!("p.{}", format.extension()));
        let mut size = (0, 0);
        let one = RenderOptions {
            dpi: 36.0,
            ..RenderOptions::default()
        };
        render_pages(&mut session, &handle, &one, &out, |page| {
            size = (page.width_px, page.height_px);
        })
        .unwrap_or_else(|e| panic!("{format}: {e}"));
        let bytes = std::fs::read(&out).unwrap();
        if format.is_vector() {
            assert!(bytes.starts_with(b"<svg "), "{format}");
            assert_eq!(size, (w.round() as u32, h.round() as u32), "{format}");
            continue;
        }
        let info = paged_raster::probe(&bytes).unwrap();
        let encoder = paged_raster::EncodeFormat::from_name(format.name()).unwrap();
        assert_eq!(info.format, encoder.format());
        assert_eq!((info.width, info.height), size, "{format}");
        assert_eq!(size.0, (w / 2.0).round() as u32, "{format}");
    }
    std::fs::remove_dir_all(&dir).unwrap();
}

/// An SVG is the engine's own: with the bleed around the page, or an item's
/// box, and none of what only pixels have.
#[test]
fn an_svg_is_a_page_or_an_item_and_refuses_what_pixels_have() {
    let dir = scratch("render-svg");
    let mut session = DocSession::with_sink(NoticeSink::Keep);
    let handle = open(&mut session);
    let out = dir.join("p.svg");
    let mut svg = |opts: RenderOptions| {
        render_pages(&mut session, &handle, &opts, &out, |_| {})
            .map(|()| std::fs::read_to_string(&out).unwrap())
    };
    let page = svg(RenderOptions::default()).unwrap();
    assert!(!page.contains("<text"), "the text is outlines");
    // The third page is the first with text on it.
    let text = svg(RenderOptions {
        page: Some("3".into()),
        svg_text: Some("text".into()),
        ..RenderOptions::default()
    })
    .unwrap();
    assert!(text.contains("<text"), "the text is text");
    let small = svg(RenderOptions {
        minify: true,
        ..RenderOptions::default()
    })
    .unwrap();
    assert!(small.len() < page.len() && !small.contains('\n'));
    let bleed = svg(RenderOptions {
        bleed: true,
        ..RenderOptions::default()
    })
    .unwrap();
    let size = |svg: &str| paged_svg::root_size(svg).unwrap();
    assert!(size(&bleed).0 >= size(&page).0);
    let refused = [
        RenderOptions {
            quality: Some(80),
            ..RenderOptions::default()
        },
        RenderOptions {
            color_space: Some("gray".into()),
            ..RenderOptions::default()
        },
        RenderOptions {
            spreads: true,
            ..RenderOptions::default()
        },
        RenderOptions {
            plates: Some(vec!["black".into()]),
            ..RenderOptions::default()
        },
        RenderOptions {
            svg_text: Some("paths".into()),
            ..RenderOptions::default()
        },
        RenderOptions {
            precision: Some(9),
            ..RenderOptions::default()
        },
    ];
    for opts in refused {
        let e = svg(opts.clone()).unwrap_err();
        assert_eq!(e.kind(), paged_host::ErrorKind::Invalid, "{opts:?}: {e}");
    }
    let png = RenderOptions {
        minify: true,
        ..RenderOptions::default()
    };
    assert!(render_pages(&mut session, &handle, &png, &dir.join("p.png"), |_| {}).is_err());
    std::fs::remove_dir_all(&dir).unwrap();
}
