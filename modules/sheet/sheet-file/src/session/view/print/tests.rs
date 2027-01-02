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

use super::setup::Sections;
use super::text::{join, pieces, split, Color, Values};
use super::*;

const PAGE: Values<'static> = Values {
    page: 3,
    pages: 7,
    sheet: "Q1 & Q2",
    file: "a.xlsx",
    path: "/b/",
    date: "1 May",
    time: "9:05",
};

fn said(section: &str) -> String {
    pieces(section, &PAGE)
        .iter()
        .map(|p| p.text.as_str())
        .collect()
}

#[test]
fn a_header_is_split_at_its_sections_only() {
    let s = split(r#"&L&"Lucida R,Bold"a&&L&C&P&Rc&12 1"#);
    let want = Sections {
        left: r#"&"Lucida R,Bold"a&&L"#.into(),
        center: "&P".into(),
        right: "c&12 1".into(),
    };
    assert_eq!(s, want);
    assert_eq!(split(&join(&s)), s);
    assert_eq!(split("plain").center, "plain");
    for odd in ["&", "&L&", "&\"open", "&C&K", "&R&K12"] {
        assert_eq!(split(&join(&split(odd))), split(odd), "{odd}");
        pieces(odd, &PAGE);
    }
}

#[test]
fn codes_stand_for_values_and_set_the_text() {
    assert_eq!(said("&P/&N &P+2 &P-10 &P+ x"), "3/7 5 -7 3+ x");
    assert_eq!(
        said("&A, &Z&F, &D &T && &G&O"),
        "Q1 & Q2, /b/a.xlsx, 1 May 9:05 & "
    );
    let p = pieces(r#"a&B&Ib&Bc&"Arial,Regular"d&"-,Bold Italic"e&8 f"#, &PAGE);
    let looks: Vec<_> = p
        .iter()
        .map(|p| (p.text.as_str(), p.bold, p.italic, p.font.as_deref(), p.size))
        .collect();
    assert_eq!(
        looks,
        [
            ("a", false, false, None, None),
            ("b", true, true, None, None),
            ("c", false, true, None, None),
            ("d", false, false, Some("Arial"), None),
            ("e", true, true, Some("Arial"), None),
            (" f", true, true, Some("Arial"), Some(8.0)),
        ]
    );
    let p = pieces("&K0070C0a&K04-024b&Kwrongc&Ed&E&Ue&Xf&Yg", &PAGE);
    let colors: Vec<_> = p.iter().map(|p| (p.text.as_str(), p.color)).collect();
    let theme = Some(Color::Theme(4, -0.24));
    assert_eq!(
        colors[..3],
        [
            ("a", Some(Color::Rgb(0x0070C0))),
            ("b", theme),
            ("wrongc", theme)
        ]
    );
    assert_eq!((p[3].underline, p[4].underline), (Some(true), Some(false)));
    assert_eq!((p[5].raised, p[6].raised), (Some(true), Some(false)));
}

#[test]
fn a_print_is_divided_once() {
    let mut s = SheetSession::new();
    s.set_cell(0, 0, 0, "a").unwrap();
    let scope = PrintScope::default();
    let before = s.run(&scope).unwrap();
    assert!(Rc::ptr_eq(&before, &s.run(&scope).unwrap()));
    s.set_cell(0, 99, 0, "b").unwrap();
    let after = s.run(&scope).unwrap();
    assert!(after.pages.len() > before.pages.len());
    // A fill on an empty cell prints too.
    let fill = serde_json::from_str(r##"{"fill":"#FFC000"}"##).unwrap();
    s.set_style(0, "A300", fill).unwrap();
    assert!(s.run(&scope).unwrap().pages.len() > after.pages.len());
    let patch = PageSetupPatch {
        scale: Some(50),
        ..Default::default()
    };
    s.set_page_setup(0, patch).unwrap();
    assert_eq!(s.run(&scope).unwrap().pages[0].scale, 50);
}
