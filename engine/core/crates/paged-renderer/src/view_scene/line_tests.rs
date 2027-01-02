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

//! Lines that are as wide or as high as their box, and lines text goes over.

use super::tests::{fonts, origins, painted, rows, scene};
use super::*;
use paged_view_scene::VAlign;

const TEXT: &str = "the quick brown fox jumps over";

fn set(rect: ViewRect, text: &str, with: impl Fn(&mut TextBox)) -> DisplayList {
    let (mut s, mut text) = scene(rect, text);
    with(&mut text);
    painted(&mut s, text)
}

/// The first and the last letter's place of each line.
fn ends(list: &DisplayList) -> Vec<(f32, f32)> {
    let mut out: Vec<(f32, (f32, f32))> = Vec::new();
    for (x, y) in origins(list) {
        match out.last_mut() {
            Some((line, (_, last))) if *line == y => *last = x,
            _ => out.push((y, (x, x))),
        }
    }
    out.into_iter().map(|(_, ends)| ends).collect()
}

#[test]
fn a_justified_line_is_as_wide_as_its_box() {
    let rect = ViewRect::new(10.0, 10.0, 70.0, 100.0);
    let lines = |h_align| {
        ends(&set(rect, TEXT, |t| {
            (t.h_align, t.wrap) = (h_align, true);
        }))
    };
    let (left, justified, spread) = (
        lines(HAlign::Left),
        lines(HAlign::Justified),
        lines(HAlign::Distributed),
    );
    assert_eq!(left.len(), 3, "{left:?}");
    assert!(justified.iter().all(|l| l.0 == 10.0), "{justified:?}");
    // Every line but the last one ends at the box's right edge.
    let letter = 9.0;
    assert!(justified[0].1 > left[0].1 && justified[0].1 > 80.0 - letter);
    assert!(justified[1].1 > 80.0 - letter);
    assert_eq!(justified[2], left[2]);
    assert!(spread[2].1 > 80.0 - letter, "{spread:?}");
    // One word is in the middle.
    let one = ends(&set(rect, "one", |t| t.h_align = HAlign::Distributed));
    let center = ends(&set(rect, "one", |t| t.h_align = HAlign::Center));
    assert_eq!(one, center);
}

#[test]
fn the_spaces_a_line_breaks_at_are_not_in_its_width() {
    let rect = ViewRect::new(10.0, 10.0, 70.0, 100.0);
    let wrapped = ends(&set(rect, TEXT, |t| {
        (t.h_align, t.wrap) = (HAlign::Right, true);
    }));
    let alone = ends(&set(rect, "the quick", |t| t.h_align = HAlign::Right));
    assert!(
        (wrapped[0].1 - alone[0].1).abs() < 1e-3,
        "{wrapped:?} {alone:?}"
    );
    // However many there are, no line starts with one of them.
    let many = ends(&set(rect, &TEXT.replace(' ', "      "), |t| t.wrap = true));
    assert!(many.iter().all(|l| l.0 == 10.0), "{many:?}");
}

#[test]
fn upright_lines_are_shared_out_over_a_boxs_width() {
    let rect = ViewRect::new(10.0, 10.0, 100.0, 60.0);
    let upright = |h_align| {
        let list = set(rect, TEXT, |t| {
            (t.h_align, t.wrap, t.turn) = (h_align, true, 90.0);
        });
        let mut xs: Vec<f32> = origins(&list).iter().map(|o| o.0.round()).collect();
        xs.dedup();
        xs
    };
    let (left, spread) = (upright(HAlign::Left), upright(HAlign::Distributed));
    assert_eq!(left.len(), spread.len(), "{left:?} {spread:?}");
    assert_eq!(left[0], spread[0]);
    let wide = |xs: &[f32]| xs[xs.len() - 1] - xs[0];
    assert!(wide(&spread) > wide(&left) + 20.0, "{left:?} {spread:?}");
}

#[test]
fn a_text_fills_its_box_as_often_as_it_fits() {
    let rect = ViewRect::new(10.0, 10.0, 70.0, 15.0);
    let filled = |text: &str| origins(&set(rect, text, |t| t.h_align = HAlign::Repeated)).len();
    let (mut s, text) = scene(rect, "ab-");
    let (fonts, inter) = fonts();
    let (width, _) = ViewPainter::new().measure(&s, &text, &fonts, &inter);
    assert_eq!(filled("ab-"), 3 * (70.0 / width) as usize);
    // One that does not fit is there once, cut off at the end.
    let long = origins(&painted(
        &mut s,
        TextBox {
            h_align: HAlign::Repeated,
            ..scene(rect, TEXT).1
        },
    ));
    assert_eq!(long.len(), TEXT.replace(' ', "").len());
}

#[test]
fn lines_are_shared_out_over_a_boxs_height() {
    let rect = ViewRect::new(10.0, 10.0, 70.0, 100.0);
    let ys = |v_align, text| rows(&set(rect, text, |t| (t.v_align, t.wrap) = (v_align, true)));
    let (top, bottom) = (ys(VAlign::Top, TEXT), ys(VAlign::Bottom, TEXT));
    for v_align in [VAlign::Justified, VAlign::Distributed] {
        let apart = ys(v_align, TEXT);
        assert_eq!((apart[0], apart[2]), (top[0], bottom[2]), "{v_align:?}");
        assert!(top[1] < apart[1] && apart[1] < bottom[1]);
    }
    assert_eq!(ys(VAlign::Justified, "one"), ys(VAlign::Top, "one"));
    assert_eq!(ys(VAlign::Distributed, "one"), ys(VAlign::Middle, "one"));
}

/// As Excel shows a wrapped text in a row that is too low for it.
#[test]
fn lines_that_begin_below_their_box_are_left_out() {
    let lines = |h: f32| {
        let rect = ViewRect::new(10.0, 10.0, 70.0, h);
        let list = set(rect, TEXT, |t| {
            (t.h_align, t.wrap) = (HAlign::Justified, true)
        });
        let first = ends(&list)[0];
        (rows(&list).len(), first.1 > 70.0)
    };
    // The one line that shows is the last one.
    assert_eq!(lines(15.0), (1, false));
    assert_eq!(lines(22.0), (2, true));
    assert_eq!(lines(36.0), (3, true));
}

#[test]
fn an_upright_line_makes_room_for_the_text_over_it() {
    let (mut s, text) = scene(ViewRect::new(50.0, 15.0, 40.0, 15.0), TEXT);
    let over = TextBox {
        ink: ViewRect::new(48.0, 15.0, 200.0, 15.0),
        ..text
    };
    let inside = TextBox {
        runs: scene(over.rect, "a").1.runs,
        ..over.clone()
    };
    let upright = |x: f32| [PathSeg::Move(x, 0.0), PathSeg::Line(x, 90.0)];
    let level = [PathSeg::Move(0.0, 15.0), PathSeg::Line(300.0, 15.0)];
    let path = [upright(48.0), upright(96.0), upright(280.0), level].concat();
    let style = StrokeStyle::solid(0.5, Rgba::BLACK);
    let (fonts, inter) = fonts();
    let mut drawn = |after: Vec<ViewItem>| {
        s.items = vec![ViewItem::Rules(path.clone(), style.clone())];
        s.items.extend(after);
        let (list, _) = ViewPainter::new().paint(&s, &fonts, &inter, &|_| None);
        let DisplayCommand::StrokePath { path_id, .. } = list.commands[0] else {
            panic!("the lines come first");
        };
        list.paths.get(path_id).unwrap().segments.clone()
    };
    let whole = path_data(&path).segments;
    assert_eq!(drawn(vec![ViewItem::Text(inside)]), whole);
    let cut = [
        upright(48.0),
        [PathSeg::Move(96.0, 0.0), PathSeg::Line(96.0, 15.0)],
        [PathSeg::Move(96.0, 30.0), PathSeg::Line(96.0, 90.0)],
        upright(280.0),
        level,
    ];
    assert_eq!(
        drawn(vec![ViewItem::Text(over.clone())]),
        path_data(&cut.concat()).segments
    );
    // What is drawn after the texts ends them.
    let fill = ViewItem::FillRect(over.rect, Rgba::BLACK);
    let later = vec![
        ViewItem::Text(scene(over.rect, "a").1),
        fill,
        ViewItem::Text(over),
    ];
    assert_eq!(drawn(later), whole);
}
