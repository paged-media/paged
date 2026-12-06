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

//! The object model's own reads (engine ADR 1322): `paged.paragraphs`, the
//! source of a story's paragraphs.

use super::*;

#[test]
fn paragraphs() {
    covers!("script:paged.paragraphs");
    let mut m = blank();
    let pid = page_id(&mut m);
    let frame = ok(
        &mut m,
        &format!("paged.insertTextFrame({pid:?}, [72, 72, 300, 400])"),
    );
    let story = ok(
        &mut m,
        &format!(
            "const id = {:?}.slice(10); const s = paged.get('textFrame:' + id, 'story'); \
             JSON.parse(s).value",
            frame
        ),
    );
    ok(
        &mut m,
        &format!("paged.insertText({story:?}, 0, 'Héllo wörld\\n\\nThird')"),
    );
    let ranges = reads(&mut m, &format!("paged.paragraphs({story:?})"));
    let want = format!(
        "[\"storyRange:{story}@0..11\",\"storyRange:{story}@11..11\",\"storyRange:{story}@11..16\"]"
    );
    assert_eq!(ranges, want);
    // Each range reads its paragraph's text, as `content` does.
    assert_eq!(
        ok(
            &mut m,
            &format!(
                "JSON.parse(paged.paragraphs({story:?})).map(a => \
                 JSON.parse(paged.get(a, 'content')).value).join('|')"
            )
        ),
        "Héllo wörld||Third"
    );
    // The `story:` spelling is the story's too; an unknown story is null.
    assert_eq!(
        ok(&mut m, &format!("paged.paragraphs('story:{story}')")),
        want
    );
    assert_eq!(ok(&mut m, "paged.paragraphs('Story/none')"), "null");
}
