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

//! How many pages a source takes as a document of its own (ADR 421): more
//! content, more pages; none at the end that would show nothing.

use web_render::flow::{pages_needed, render_web_flow_variable_rooted};

/// The shaping stack shares process state; the tests take turns.
static SERIAL: std::sync::Mutex<()> = std::sync::Mutex::new(());

const PAGE: (u32, u32) = (300, 200);

fn doc(css: &str, body: &str) -> String {
    format!(
        "<html><head><style>html{{font-family:Inter;line-height:1.25}}body{{margin:0}}\
         p{{margin:0 0 8px}}{css}</style></head><body>{body}</body></html>"
    )
}

/// The pages of `html`, which are exactly as many as show it.
fn pages(html: &str) -> usize {
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let n = pages_needed(html, PAGE, None);
    let drawn = render_web_flow_variable_rooted(html, &vec![PAGE; n], None);
    assert!(!drawn.overset, "{n} pages leave something out");
    if n > 1 {
        let less = render_web_flow_variable_rooted(html, &vec![PAGE; n - 1], None);
        assert!(less.overset, "{} pages are enough", n - 1);
    }
    n
}

#[test]
fn content_takes_the_pages_it_needs() {
    assert_eq!(pages(&doc("", "")), 1);
    assert_eq!(pages(&doc("", "<p>One line</p>")), 1);
    assert_eq!(pages(&doc("", &"<p>One line</p>".repeat(20))), 3);
    let long = format!("<p>{}</p>", "word ".repeat(400));
    assert!(pages(&doc("", &long)) > 2);
}

#[test]
fn a_break_makes_a_page_and_what_shows_nothing_makes_none() {
    let css = "h1 { break-before: page; font-size: 20px }";
    assert_eq!(pages(&doc(css, "<h1>A</h1><h1>B</h1><h1>C</h1>")), 3);
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let tail = doc(
        "main { padding-bottom: 180px }",
        "<main><p>One</p><p>Two</p></main>",
    );
    assert_eq!(pages_needed(&tail, PAGE, None), 1);
    let canvas = doc(
        "body { background: #eee } main { padding-bottom: 180px }",
        "<main><p>One</p><p>Two</p></main>",
    );
    assert_eq!(pages_needed(&canvas, PAGE, None), 1);
}

#[test]
fn the_margins_of_the_page_take_their_room() {
    let lines = "<p>One line</p>".repeat(12);
    assert_eq!(pages(&doc("", &lines)), 2);
    assert!(pages(&doc("@page { margin: 50px }", &lines)) > 2);
}

#[test]
fn what_fits_no_page_ends_the_count_where_it_stands() {
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let css = ".tall { height: 900px; background: red }";
    let html = doc(css, "<p>One</p><div class=tall></div><p>After</p>");
    assert_eq!(pages_needed(&html, PAGE, None), 2);
}

#[test]
fn text_without_an_element_is_threaded_too() {
    let words = "word ".repeat(400);
    assert!(pages(&doc("", &words)) > 2);
    let mixed = format!("Before <b>it</b> all<p>{words}</p>After");
    let html = doc("", &mixed);
    let n = pages(&html);
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let drawn = render_web_flow_variable_rooted(&html, &vec![PAGE; n], None);
    let said = |word: &str| {
        let on = |dl: &web_render::WebDisplayList| format!("{dl:?}").contains(word);
        drawn.frames.iter().map(on).collect::<Vec<_>>()
    };
    let (before, after) = (said("Before"), said("After"));
    assert!(before[0] && !before[1..].contains(&true), "{before:?}");
    assert!(after[n - 1] && !after[..n - 1].contains(&true), "{after:?}");
}

#[test]
fn text_beside_a_block_inside_another_comes_once() {
    let lines = "<p>One line</p>".repeat(20);
    let html = doc("", &format!("<section>Before{lines}After</section>"));
    let n = pages(&html);
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let drawn = render_web_flow_variable_rooted(&html, &vec![PAGE; n], None);
    let all = format!("{:?}", drawn.frames);
    assert_eq!(all.matches("\"Before\"").count(), 1);
    assert_eq!(all.matches("\"After\"").count(), 1);
}

#[test]
fn a_source_with_the_first_rules_keeps_its_text_where_it_was() {
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let body = format!("<p>One</p>{}", "word ".repeat(200));
    let first = |html: &str| {
        let drawn = render_web_flow_variable_rooted(html, &[PAGE; 2], None);
        drawn
            .frames
            .iter()
            .map(|f| f.commands.len())
            .collect::<Vec<_>>()
    };
    let now = first(&doc("", &body));
    let before = format!("{}{}", web_render::source::FIRST_LAYOUT, doc("", &body));
    let before = first(&before);
    // The first rules begin such text on the page after the block beside it.
    assert!(now[0] > before[0], "{now:?} {before:?}");
}
