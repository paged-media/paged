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

//! A footnote inside text the story does not read.

use idml_export::rewrite::rewrite_story;

/// Text the parser does not read (hidden by a condition, a note's, a
/// tracked deletion's) may hold a footnote: the subtree is carried
/// whole, its footnote with it.
#[test]
fn a_footnote_in_text_that_is_not_read_is_carried_with_it() {
    let note = r#"<ParagraphStyleRange><CharacterStyleRange><Content>gone</Content><Footnote Self="n1"><ParagraphStyleRange><CharacterStyleRange><Content>The note.</Content></CharacterStyleRange></ParagraphStyleRange></Footnote></CharacterStyleRange></ParagraphStyleRange>"#;
    for (open, close) in [
        ("<HiddenText>", "</HiddenText>"),
        ("<Note>", "</Note>"),
        (r#"<Change ChangeType="DeletedText">"#, "</Change>"),
    ] {
        let src = format!(
            r#"<idPkg:Story xmlns:idPkg="x"><Story Self="s"><ParagraphStyleRange><CharacterStyleRange><Content>one</Content></CharacterStyleRange><CharacterStyleRange>{open}{note}{close}</CharacterStyleRange><CharacterStyleRange><Content>two</Content></CharacterStyleRange></ParagraphStyleRange></Story></idPkg:Story>"#
        );
        let mut story = idml_import::parse_story(src.as_bytes()).expect("parses");
        let out = rewrite_story(src.as_bytes(), &story).expect(open);
        assert_eq!(String::from_utf8(out).unwrap(), src, "{open}");
        // An edit after it still finds its run.
        let last = story.paragraphs[0].runs.last_mut().expect("a run");
        last.text = "three".into();
        let out = rewrite_story(src.as_bytes(), &story).expect(open);
        assert_eq!(
            String::from_utf8(out).unwrap(),
            src.replace("two", "three"),
            "{open}"
        );
    }
}
