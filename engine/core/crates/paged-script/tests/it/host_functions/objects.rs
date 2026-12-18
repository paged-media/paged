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

#[test]
fn read() {
    covers!("script:paged.read");
    // The reads go through a document host, which parses the request (the
    // command line's: its conformance tests compare them with `paged read`,
    // byte for byte; paged-host's tests the codes of a request that is not
    // a read).
    let mut m = blank();
    let e = err(&mut m, "paged.read({ kind: 'requestLayers' })");
    assert!(e.contains("noDocumentHost"), "{e}");
    let e = err(&mut m, "paged.read({ kind: 'nonsense' })");
    assert!(e.contains("noDocumentHost"), "{e}");
}

#[test]
fn digest() {
    covers!("script:paged.digest");
    let mut m = blank();
    let out = reads(&mut m, "paged.digest()");
    let want = serde_json::to_string(&m.digest_report()).unwrap();
    assert_eq!(out, want);
    let pid = page_id(&mut m);
    ok(
        &mut m,
        &format!("paged.insertOval({pid:?}, [10, 10, 50, 50])"),
    );
    assert_ne!(
        ok(&mut m, "paged.digest()"),
        want,
        "a write moves the digest"
    );
}

#[test]
fn template_fields() {
    covers!("script:paged.templateFields");
    let mut m = blank();
    assert_eq!(reads(&mut m, "paged.templateFields()"), "[]");
    let want = serde_json::to_string(&m.template_fields()).unwrap();
    assert_eq!(ok(&mut m, "paged.templateFields()"), want);
}

// Engine ADR 1389 — the direct editor's reads and writes. The answers
// themselves are `direct_layout_reads`'; these rows hold each function to
// its kind: a read writes nothing, a write is one undo step.

#[test]
fn provenance() {
    covers!("script:paged.provenance");
    let (mut m, _, frame, story) = with_story("Hello");
    let out = reads(
        &mut m,
        &format!(
            "paged.provenance([{{ address: 'storyRange:{story}@0..5', paths: ['characterFontSize'] }}, {frame:?}])"
        ),
    );
    let v = json_of(&out);
    assert_eq!(v["items"].as_array().map(Vec::len), Some(2), "{v}");
    assert_eq!(v["items"][0]["facts"][0]["path"], "characterFontSize");
    assert_eq!(ok(&mut m, "paged.provenance(7)"), "null");
}

#[test]
fn style_impact() {
    covers!("script:paged.styleImpact");
    let (mut m, ..) = with_story("Hello");
    let out = reads(
        &mut m,
        "paged.styleImpact('style:paragraph/ParagraphStyle/$ID/[No paragraph style]', { path: 'characterFontSize', value: 30 })",
    );
    let v = json_of(&out);
    assert_eq!(v["found"], true, "{v}");
    assert_eq!(v["overridingBasis"], "path");
    assert_eq!(ok(&mut m, "paged.styleImpact()"), "null");
}

// Engine ADR 1390 — the direct editor's lookups: reads, each answer the
// engine's own (`paged-canvas`'s `lookups` tests hold the answers).

#[test]
fn lookup() {
    covers!("script:paged.lookup");
    let (mut m, ..) = with_story("Hello");
    let v = json_of(&reads(&mut m, "paged.lookup({ kind: 'swatchUsage' })"));
    assert_eq!(v["kind"], "swatchUsage", "{v}");
    assert!(v["answer"].is_array(), "{v}");
    let v = json_of(&reads(&mut m, "paged.lookup({ kind: 'conditionUsage' })"));
    assert_eq!(v["answer"], serde_json::json!([]), "{v}");
    assert_eq!(ok(&mut m, "paged.lookup(7)"), "null");
}

#[test]
fn page_delete_consequences() {
    covers!("script:paged.pageDeleteConsequences");
    let (mut m, ..) = with_story("Hello");
    let pages = m.pages();
    let page = &pages[0].self_id;
    let v = json_of(&reads(
        &mut m,
        &format!("paged.pageDeleteConsequences([{page:?}])"),
    ));
    assert_eq!(v["pagesLeft"], pages.len() - 1, "{v}");
    assert_eq!(v["textFrames"], 1, "{v}");
    // One frame is a text frame, not a thread.
    assert_eq!(v["threads"], serde_json::json!([]), "{v}");
    assert_eq!(ok(&mut m, "paged.pageDeleteConsequences([])"), "null");
}

#[test]
fn explain() {
    covers!("script:paged.explain");
    let (mut m, _, frame, story) = with_story("Hello");
    let v = json_of(&reads(&mut m, &format!("paged.explain({frame:?})")));
    assert_eq!(v["found"], true, "{v}");
    let v = json_of(&reads(
        &mut m,
        &format!("paged.explain('story:{story}', 'overset')"),
    ));
    assert!(v["text"].is_object(), "{v}");
    assert_eq!(ok(&mut m, "paged.explain('not an address')"), "null");
}

#[test]
fn ink_at() {
    covers!("script:paged.inkAt");
    let mut m = blank();
    let pid = page_id(&mut m);
    // A blank page prints nothing: no plate, a total of 0.
    let v = json_of(&reads(&mut m, &format!("paged.inkAt({pid:?}, 100, 100)")));
    has_keys(
        &v,
        &["pageId", "point", "plates", "totalPct", "unmeasuredPct"],
    );
    assert_eq!(v["totalPct"], 0.0, "{v}");
    assert_eq!(ok(&mut m, "paged.inkAt('no-such-page', 1, 1)"), "null");
    throws(&mut m, &format!("paged.inkAt({pid:?}, 'x', 1)"), "inkAt");
}

#[test]
fn clear_property() {
    covers!("script:paged.clearProperty");
    let (mut m, _, _, story) = with_story("Hello");
    ok(
        &mut m,
        &format!("paged.set('storyRange:{story}@0..5', 'characterFontSize', 24)"),
    );
    writes(
        &mut m,
        &format!("paged.clearProperty('storyRange:{story}@0..5', 'characterFontSize')"),
        "true",
    );
    refuses(
        &mut m,
        &format!("paged.clearProperty('storyRange:{story}@0..5', 'content')"),
        "false",
    );
}

#[test]
fn set_text_defaults() {
    covers!("script:paged.setTextDefaults");
    let mut m = blank();
    writes(&mut m, "paged.setTextDefaults({ pointSize: 11 })", "true");
    refuses(
        &mut m,
        "paged.setTextDefaults({ pointSize: 'big' })",
        "false",
    );
}
