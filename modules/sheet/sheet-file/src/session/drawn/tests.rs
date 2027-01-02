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

use super::*;

const FONT: &str = "Calibri";

/// The drawing of the first object of sheet 0.
fn first(s: &SheetSession, font: &str) -> Rc<ViewScene> {
    s.with_objects(0, font, |objects| (objects.drawing)(0))
}

fn charted() -> SheetSession {
    let mut s = SheetSession::new();
    for (row, v) in ["10", "20", "30"].into_iter().enumerate() {
        s.set_cell(0, row as u32, 0, v).unwrap();
    }
    s.add_chart(0, "A1:A3", "", "column", "", "").unwrap();
    s
}

#[test]
fn a_chart_is_drawn_once_until_its_data_or_its_look_change() {
    let mut s = charted();
    let before = first(&s, FONT);
    assert!(Rc::ptr_eq(&before, &first(&s, FONT)));
    assert!(Rc::ptr_eq(&s.lying_on(0), &s.lying_on(0)));
    // A cell it may show.
    s.set_cell(0, 0, 0, "15").unwrap();
    let after = first(&s, FONT);
    assert!(!Rc::ptr_eq(&before, &after) && before != after);
    // Its own look, which is no write to the engine.
    s.doc.charts[0].model.title = Some("Sales".into());
    let titled = first(&s, FONT);
    assert!(!Rc::ptr_eq(&after, &titled) && after != titled);
    assert!(!Rc::ptr_eq(&titled, &first(&s, "Arial")));
}

#[test]
fn an_edit_elsewhere_keeps_the_drawing_of_a_picture() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../corpus/xlsx-corpus/16-structure.xlsx"
    );
    let mut s = SheetSession::load_xlsx(&std::fs::read(path).unwrap()).unwrap();
    let before = first(&s, FONT);
    s.set_cell(0, 0, 0, "15").unwrap();
    assert!(Rc::ptr_eq(&before, &first(&s, FONT)));
}

#[test]
fn a_pictures_key_names_its_part_and_what_is_in_it() {
    let (mut a, media) = (vec![7u8; 100_000], "xl/media/image1.png");
    let before = picture_key(media, &a);
    assert!(before.starts_with("xl/media/image1.png@"));
    assert_eq!(before, picture_key(media, &a));
    *a.last_mut().unwrap() = 8;
    assert_ne!(before, picture_key(media, &a));
    assert_ne!(picture_key(media, &[]), picture_key(media, &[0]));
}
