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

//! The Direct Layout panels' edits (engine ADR 1394): Replace Font, a
//! bookmark re-aimed, articles, a frame anchored and released (engine ADR
//! 1500), a style's export tag; engine ADR 1397's hidden-text view and
//! spread copy; and (engine ADR 1398) an effect on one target, a frame onto
//! a page of another spread.

use super::*;

#[test]
fn replace_font() {
    covers!("script:paged.replaceFont");
    let (mut m, _, _, sid) = with_story("Hello world");
    ok(
        &mut m,
        &format!("paged.set('storyRange:{sid}@0..5', 'characterFontFamily', 'Nowhere Grotesk')"),
    );
    refuses(&mut m, "paged.replaceFont()", "false");
    refuses(
        &mut m,
        "paged.replaceFont({ family: 'Not Asked', withFamily: 'Inter' })",
        "false",
    );
    writes(
        &mut m,
        "paged.replaceFont({ family: 'Nowhere Grotesk', withFamily: 'Inter' })",
        "true",
    );
}

fn with_bookmark() -> (CanvasModel, String, String) {
    let mut m = blank();
    let pid = page_id(&mut m);
    let page2 = ok(&mut m, &format!("paged.insertPage({pid:?})"));
    let id = ok(
        &mut m,
        &format!("paged.createBookmark('Intro', {{ page: {pid:?} }})"),
    );
    (m, id, page2)
}

#[test]
fn set_bookmark_destination() {
    covers!("script:paged.setBookmarkDestination");
    let (mut m, id, page2) = with_bookmark();
    refuses(
        &mut m,
        &format!("paged.setBookmarkDestination({id:?}, {{}})"),
        "false",
    );
    refuses(
        &mut m,
        &format!("paged.setBookmarkDestination({id:?}, {{ page: 'no-such-page' }})"),
        "false",
    );
    refuses(
        &mut m,
        &format!("paged.setBookmarkDestination('no-such-bookmark', {{ page: {page2:?} }})"),
        "false",
    );
    throws(
        &mut m,
        "paged.setBookmarkDestination(Symbol('b'), {})",
        SYMBOL_TO_STRING,
    );
    writes(
        &mut m,
        &format!("paged.setBookmarkDestination({id:?}, {{ page: {page2:?} }})"),
        "true",
    );
}

/// A page with two frames and an article holding the first.
fn with_article() -> (CanvasModel, String, String, String) {
    let mut m = blank();
    let pid = page_id(&mut m);
    let a = ok(
        &mut m,
        &format!("paged.insertFrame({pid:?}, [72, 72, 144, 216])"),
    );
    let b = ok(
        &mut m,
        &format!("paged.insertFrame({pid:?}, [200, 72, 300, 216])"),
    );
    let article = ok(
        &mut m,
        &format!("paged.createArticle('Lead', {{ members: [{a:?}] }})"),
    );
    (m, article, a, b)
}

#[test]
fn create_article() {
    covers!("script:paged.createArticle");
    let mut m = blank();
    let pid = page_id(&mut m);
    let a = ok(
        &mut m,
        &format!("paged.insertFrame({pid:?}, [72, 72, 144, 216])"),
    );
    refuses(
        &mut m,
        "paged.createArticle('Lead', { members: ['no-such-item'] })",
        "null",
    );
    throws(&mut m, "paged.createArticle(Symbol('n'))", SYMBOL_TO_STRING);
    let id = mints(
        &mut m,
        &format!("paged.createArticle('Lead', {{ members: [{a:?}] }})"),
        |s| s.starts_with("Article/"),
    );
    let all = json_of(&ok(&mut m, "paged.collection('articles')"));
    assert!(all.to_string().contains(&id), "{all}");
}

#[test]
fn rename_article() {
    covers!("script:paged.renameArticle");
    let (mut m, id, _, _) = with_article();
    refuses(
        &mut m,
        "paged.renameArticle('no-such-article', 'X')",
        "false",
    );
    writes(
        &mut m,
        &format!("paged.renameArticle({id:?}, 'Feature')"),
        "true",
    );
    assert!(ok(&mut m, "paged.collection('articles')").contains("Feature"));
}

#[test]
fn delete_article() {
    covers!("script:paged.deleteArticle");
    let (mut m, id, _, _) = with_article();
    refuses(&mut m, "paged.deleteArticle('no-such-article')", "false");
    writes(&mut m, &format!("paged.deleteArticle({id:?})"), "true");
    assert!(!ok(&mut m, "paged.collection('articles')").contains(&id));
}

#[test]
fn add_article_member() {
    covers!("script:paged.addArticleMember");
    let (mut m, id, a, b) = with_article();
    refuses(
        &mut m,
        &format!("paged.addArticleMember({id:?}, {a:?})"),
        "false",
    );
    refuses(
        &mut m,
        &format!("paged.addArticleMember({id:?}, 'no-such-item')"),
        "false",
    );
    writes(
        &mut m,
        &format!("paged.addArticleMember({id:?}, {b:?}, 0)"),
        "true",
    );
}

#[test]
fn remove_article_member() {
    covers!("script:paged.removeArticleMember");
    let (mut m, id, a, b) = with_article();
    refuses(
        &mut m,
        &format!("paged.removeArticleMember({id:?}, {b:?})"),
        "false",
    );
    writes(
        &mut m,
        &format!("paged.removeArticleMember({id:?}, {a:?})"),
        "true",
    );
}

#[test]
fn move_article_member() {
    covers!("script:paged.moveArticleMember");
    let (mut m, id, a, b) = with_article();
    ok(&mut m, &format!("paged.addArticleMember({id:?}, {b:?})"));
    refuses(
        &mut m,
        &format!("paged.moveArticleMember({id:?}, 'no-such-item', 0)"),
        "false",
    );
    writes(
        &mut m,
        &format!("paged.moveArticleMember({id:?}, {a:?}, 1)"),
        "true",
    );
}

#[test]
fn anchor_frame() {
    covers!("script:paged.anchorFrame");
    let (mut m, pid, _, sid) = with_story("Hello world");
    let frame = ok(
        &mut m,
        &format!("paged.insertFrame({pid:?}, [500, 72, 560, 200])"),
    );
    refuses(
        &mut m,
        &format!("paged.anchorFrame({frame:?}, {sid:?}, 5, {{ position: 'sideways' }})"),
        "false",
    );
    refuses(
        &mut m,
        &format!("paged.anchorFrame('no-such-frame', {sid:?}, 5)"),
        "false",
    );
    refuses(
        &mut m,
        &format!("paged.anchorFrame({frame:?}, {sid:?})"),
        "false",
    );
    writes(
        &mut m,
        &format!("paged.anchorFrame({frame:?}, {sid:?}, 5, {{ position: 'custom', xOffset: 12 }})"),
        "true",
    );
}

#[test]
fn release_anchored_frame() {
    covers!("script:paged.releaseAnchoredFrame");
    // Released where it was drawn: the text needs a face to be set in.
    let (mut m, pid, _, sid) = with_set_story("Hello world");
    let frame = ok(
        &mut m,
        &format!("paged.insertFrame({pid:?}, [500, 72, 560, 200])"),
    );
    refuses(
        &mut m,
        &format!("paged.releaseAnchoredFrame({frame:?})"),
        "false",
    );
    refuses(
        &mut m,
        "paged.releaseAnchoredFrame('no-such-frame')",
        "false",
    );
    ok(
        &mut m,
        &format!("paged.anchorFrame({frame:?}, {sid:?}, 5, {{ position: 'custom', xOffset: 12 }})"),
    );
    writes(
        &mut m,
        &format!("paged.releaseAnchoredFrame({frame:?})"),
        "true",
    );
}

#[test]
fn set_style_export_tag() {
    covers!("script:paged.setStyleExportTag");
    let mut m = blank();
    let c = ok(&mut m, "paged.createCharacterStyle({ name: 'Emph' })");
    let p = ok(&mut m, "paged.createParagraphStyle({ name: 'Head' })");
    refuses(
        &mut m,
        &format!("paged.setStyleExportTag({c:?}, 'DOCX', {{ tag: 'em' }})"),
        "false",
    );
    refuses(
        &mut m,
        &format!("paged.setStyleExportTag({p:?}, 'EPUB', {{ tag: 'h1' }})"),
        "false",
    );
    refuses(
        &mut m,
        "paged.setStyleExportTag('CharacterStyle/none', 'EPUB', { tag: 'em' })",
        "false",
    );
    writes(
        &mut m,
        &format!("paged.setStyleExportTag({c:?}, 'EPUB', {{ tag: 'em', class: 'stress' }})"),
        "true",
    );
    writes(
        &mut m,
        &format!("paged.setStyleExportTag({p:?}, 'PDF', {{ tag: 'H1' }})"),
        "true",
    );
    let tags = json_of(&ok(&mut m, "paged.lookup({ kind: 'exportTags' })"));
    assert!(tags.to_string().contains("stress"), "{tags}");
}

#[test]
fn set_hidden_text_view() {
    covers!("script:paged.setHiddenTextView");
    let mut m = blank();
    let shown = |m: &mut CanvasModel| {
        json_of(&ok(m, "paged.get('doc', 'hiddenTextShown')"))["value"].clone()
    };
    assert_eq!(shown(&mut m), serde_json::json!(false));
    let before = snapshot(&m);
    assert_eq!(ok(&mut m, "paged.setHiddenTextView(true)"), "true");
    assert_eq!(shown(&mut m), serde_json::json!(true));
    // The session's view: not an undo step, not the document.
    assert_eq!(ok(&mut m, "paged.undo()"), "false");
    assert!(snapshot(&m) == before, "the view wrote the document");
    assert_eq!(shown(&mut m), serde_json::json!(true));
    // No argument follows the document's preference again.
    assert_eq!(ok(&mut m, "paged.setHiddenTextView()"), "true");
    assert_eq!(shown(&mut m), serde_json::json!(false));
}

#[test]
fn duplicate_spread() {
    covers!("script:paged.duplicateSpread");
    let (mut m, pid, _, _) = with_story("Hello world");
    refuses(&mut m, "paged.duplicateSpread('nowhere')", "false");
    writes(&mut m, &format!("paged.duplicateSpread({pid:?})"), "true");
    let pages = json_of(&ok(&mut m, "paged.pages()"));
    assert_eq!(pages.as_array().map(Vec::len), Some(2), "{pages}");
}

#[test]
fn set_target_effect() {
    covers!("script:paged.setTargetEffect");
    let mut m = blank();
    let pid = page_id(&mut m);
    let frame = ok(
        &mut m,
        &format!("paged.insertFrame({pid:?}, [72, 72, 200, 200])"),
    );
    refuses(
        &mut m,
        &format!("paged.setTargetEffect({frame:?}, 'sideways', 'frameDropShadow', true)"),
        "false",
    );
    refuses(
        &mut m,
        &format!("paged.setTargetEffect({frame:?}, 'stroke', 'noSuchPath', true)"),
        "false",
    );
    refuses(
        &mut m,
        "paged.setTargetEffect('no-such-item', 'stroke', 'frameDropShadow', true)",
        "false",
    );
    writes(
        &mut m,
        &format!("paged.setTargetEffect({frame:?}, 'stroke', 'frameDropShadow', true)"),
        "true",
    );
}

#[test]
fn move_frame_to_page() {
    covers!("script:paged.moveFrameToPage");
    let (mut m, _, frame, _) = with_story("Hello world");
    let second = ok(&mut m, "paged.insertPage()");
    refuses(
        &mut m,
        &format!("paged.moveFrameToPage({frame:?}, 'no-such-page', [1, 0, 0, 1, 0, 0])"),
        "false",
    );
    refuses(
        &mut m,
        &format!("paged.moveFrameToPage({frame:?}, {second:?}, [1, 0, 0])"),
        "false",
    );
    writes(
        &mut m,
        &format!("paged.moveFrameToPage({frame:?}, {second:?}, [1, 0, 0, 1, 24, 36])"),
        "true",
    );
}
