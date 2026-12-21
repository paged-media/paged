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

//! `characterOtfFeatures` changes what prints (engine ADR 134, amendment
//! 2026-12-21). The `styles-cascade` fixture's OpenType page sets three
//! Inter runs with `frac`, `ordn` and `calt` on, and its control with all
//! three off. Turning them on in the control through the path prints the
//! page the features-on fixture prints.

use std::path::PathBuf;

use paged_compose::Color;
use paged_gen::samples::styles_cascade as sc;
use paged_mutate::{apply, NodeId, Operation, PropertyPath, Value};
use paged_renderer::{pipeline, BytesResolver, PipelineOptions};

fn resolver() -> BytesResolver {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts");
    let read = |f: &str| std::fs::read(dir.join(f)).expect("committed engine/core/corpus/fonts");
    let mut r = BytesResolver::new();
    r.add_font("Inter", None, read("Inter.ttf"));
    r.add_font("Open Sans", None, read("OpenSans.ttf"));
    r.add_font("OpenSans", None, read("OpenSans.ttf"));
    r
}

fn page_four(doc: &paged_scene::Document, res: &BytesResolver) -> Vec<u8> {
    let opts = PipelineOptions {
        assets: Some(res),
        ..PipelineOptions::default()
    };
    let (_, imgs) = pipeline::render_document(doc, &opts, 72.0, Color::WHITE).expect("render");
    imgs[3].as_raw().clone()
}

#[test]
fn otf_features_written_through_the_path_print_like_the_idml_attributes() {
    let res = resolver();
    let open = |idml: &paged_gen::Sample| {
        idml_import::import_idml_doc(&paged_gen::write_idml(idml).unwrap()).unwrap()
    };
    let on = open(&sc::build());
    let mut off = open(&sc::build_otf_off());
    let before = page_four(&off, &res);

    // The OpenType page's story: three runs, `frac`, `ordn`, `calt`.
    let story = off
        .stories
        .iter()
        .find(|s| {
            let runs = &s.story.paragraphs[0].runs;
            runs.len() == 3 && runs[0].otf.fraction == Some(false)
        })
        .expect("the OpenType story")
        .clone();
    let mut start = 0u32;
    for (run, tag) in story.story.paragraphs[0]
        .runs
        .iter()
        .zip(["frac", "ordn", "calt"])
    {
        let end = start + run.text.chars().count() as u32;
        apply(
            &mut off,
            &Operation::SetProperty {
                node: NodeId::StoryRange {
                    story_id: story.self_id.clone(),
                    start,
                    end,
                    cell: None,
                    paragraph: None,
                },
                path: PropertyPath::CharacterOtfFeatures,
                value: Value::Text(format!("+{tag}")),
            },
        )
        .expect("characterOtfFeatures applies");
        start = end;
    }

    let after = page_four(&off, &res);
    assert_ne!(after, before, "the features changed nothing on the page");
    assert_eq!(
        after,
        page_four(&on, &res),
        "the path's features print as the fixture's OTF attributes do"
    );
}
