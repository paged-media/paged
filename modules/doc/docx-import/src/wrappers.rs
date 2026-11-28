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

//! The view of a story part the typed DOM can read in full.
//!
//! WordprocessingML allows a smart tag or a custom XML element wherever run
//! content goes (`EG_ContentRunContent`). The pinned typed DOM knows fewer
//! places: it has no `w:smartTag` child for `w:dir`, `w:bdo`, `w:hyperlink`,
//! `w:fldSimple` and `w:sdtContent`, and neither a `w:smartTag` nor a
//! `w:customXml` child for a tracked change (`w:ins`, `w:del`, `w:moveFrom`,
//! `w:moveTo`). It skips a child it does not know, and the text inside went
//! with it.
//!
//! [`typed_view`] rewrites exactly those elements in a COPY of the part, read
//! by the typed DOM only; the package keeps the part's own bytes, and
//! save-back patches those:
//!
//! - where the typed DOM has the `w:customXml` child, a `w:smartTag` is read
//!   under that name (the two have the same shape, and the importer treats
//!   them alike). The tree keeps its form, so every run ordinal the save-back
//!   patcher locates by is the source's.
//! - in a tracked change the element is taken away and its content stays.
//!   Runs there carry no ordinal (they are locked as tracked), so nothing
//!   shifts. The caller counts those elements with the other tag wrappers.
//!
//! An element counts as WordprocessingML when it carries the root element's
//! prefix. A part that is not well-formed is handed on as it is, for the
//! typed reader to refuse.

use std::borrow::Cow;

/// A story part as the typed DOM reads it.
pub(crate) struct TypedView<'a> {
    pub bytes: Cow<'a, [u8]>,
    /// Smart tags and custom XML elements taken out of tracked changes.
    pub unwrapped: u32,
}

/// What the typed DOM reads below an element.
#[derive(Clone, Copy, PartialEq)]
enum Below {
    /// Smart tags and custom XML elements both.
    All,
    /// Custom XML elements, no smart tag.
    NoSmartTag,
    /// Neither (a tracked change).
    Neither,
}

/// What was done with an open element.
#[derive(Clone, Copy, PartialEq)]
enum Done {
    Kept,
    /// A smart tag read as custom XML.
    Renamed,
    /// Taken away, content kept.
    Unwrapped,
    /// A renamed element's `w:smartTagPr`.
    RenamedProps,
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

/// The end of the tag that starts at `at` (the index after its `>`), quotes
/// honoured.
fn tag_end(bytes: &[u8], at: usize) -> Option<usize> {
    let mut quote: Option<u8> = None;
    for (i, &b) in bytes.iter().enumerate().skip(at) {
        match quote {
            Some(q) if b == q => quote = None,
            Some(_) => {}
            None if b == b'"' || b == b'\'' => quote = Some(b),
            None if b == b'>' => return Some(i + 1),
            None => {}
        }
    }
    None
}

fn name_end(bytes: &[u8], from: usize) -> usize {
    bytes[from..]
        .iter()
        .position(|b| b.is_ascii_whitespace() || *b == b'/' || *b == b'>')
        .map_or(bytes.len(), |n| from + n)
}

/// `bytes` with the wrappers the typed DOM cannot read rewritten (module
/// docs); the part itself when it has none.
pub(crate) fn typed_view(bytes: &[u8]) -> TypedView<'_> {
    let untouched = || TypedView {
        bytes: Cow::Borrowed(bytes),
        unwrapped: 0,
    };
    if find(bytes, b"smartTag").is_none() && find(bytes, b"customXml").is_none() {
        return untouched();
    }

    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    // Each open element: what was done with it, and what the typed DOM reads
    // below it.
    let mut open: Vec<(Done, Below)> = Vec::new();
    // The root element's prefix with its colon (`w:`), once met.
    let mut prefix: Option<&[u8]> = None;
    // Depth inside a dropped properties element, 0 outside.
    let mut dropping = 0usize;
    let (mut changed, mut unwrapped) = (false, 0u32);
    let mut at = 0usize;

    while at < bytes.len() {
        let Some(lt) = bytes[at..].iter().position(|&b| b == b'<').map(|n| at + n) else {
            break;
        };
        if dropping == 0 {
            out.extend_from_slice(&bytes[at..lt]);
        }
        let rest = &bytes[lt..];
        // Comments, CDATA, processing instructions and declarations pass.
        let passed = if rest.starts_with(b"<!--") {
            find(rest, b"-->").map(|n| n + 3)
        } else if rest.starts_with(b"<![CDATA[") {
            find(rest, b"]]>").map(|n| n + 3)
        } else if rest.starts_with(b"<?") {
            find(rest, b"?>").map(|n| n + 2)
        } else if rest.starts_with(b"<!") {
            tag_end(bytes, lt).map(|e| e - lt)
        } else {
            None
        };
        if rest.starts_with(b"<!") || rest.starts_with(b"<?") {
            let Some(len) = passed else {
                return untouched();
            };
            if dropping == 0 {
                out.extend_from_slice(&rest[..len]);
            }
            at = lt + len;
            continue;
        }

        let Some(end) = tag_end(bytes, lt) else {
            return untouched();
        };
        let tag = &bytes[lt..end];
        at = end;

        if tag.starts_with(b"</") {
            let Some((done, _)) = open.pop() else {
                return untouched();
            };
            if dropping > 0 {
                dropping -= 1;
                continue;
            }
            match done {
                Done::Kept => out.extend_from_slice(tag),
                Done::Unwrapped => {}
                Done::Renamed | Done::RenamedProps => {
                    out.extend_from_slice(b"</");
                    out.extend_from_slice(prefix.unwrap_or_default());
                    out.extend_from_slice(if done == Done::Renamed {
                        b"customXml>"
                    } else {
                        b"customXmlPr>"
                    });
                }
            }
            continue;
        }

        let empty = tag.ends_with(b"/>");
        let name_stop = name_end(tag, 1);
        let name = &tag[1..name_stop];
        let prefix = *prefix.get_or_insert_with(|| {
            let colon = name.iter().position(|&b| b == b':');
            colon.map_or(&name[..0], |c| &name[..=c])
        });
        if dropping > 0 {
            if !empty {
                open.push((Done::Kept, Below::All));
                dropping += 1;
            }
            continue;
        }
        // The local name of a WordprocessingML element, else nothing.
        let local = name.strip_prefix(prefix).filter(|l| !l.contains(&b':'));
        let (parent_done, parent_below) = open.last().copied().unwrap_or((Done::Kept, Below::All));

        let (done, below) = match local {
            Some(b"smartTag") if parent_below == Below::NoSmartTag => (Done::Renamed, Below::All),
            Some(b"smartTag" | b"customXml") if parent_below == Below::Neither => {
                (Done::Unwrapped, Below::Neither)
            }
            Some(b"smartTagPr") if parent_done == Done::Renamed => (Done::RenamedProps, Below::All),
            Some(b"dir" | b"bdo" | b"hyperlink" | b"fldSimple" | b"sdtContent") => {
                (Done::Kept, Below::NoSmartTag)
            }
            Some(b"ins" | b"del" | b"moveFrom" | b"moveTo") => (Done::Kept, Below::Neither),
            _ => (Done::Kept, Below::All),
        };
        // The properties of an element taken away go with it.
        let props_of_unwrapped =
            parent_done == Done::Unwrapped && matches!(local, Some(b"smartTagPr" | b"customXmlPr"));
        if props_of_unwrapped {
            changed = true;
            if !empty {
                open.push((Done::Kept, Below::All));
                dropping = 1;
            }
            continue;
        }
        match done {
            Done::Kept => out.extend_from_slice(tag),
            Done::Unwrapped => {
                changed = true;
                unwrapped += 1;
            }
            Done::Renamed | Done::RenamedProps => {
                changed = true;
                out.push(b'<');
                out.extend_from_slice(prefix);
                out.extend_from_slice(if done == Done::Renamed {
                    b"customXml"
                } else {
                    b"customXmlPr"
                });
                out.extend_from_slice(&tag[name_stop..]);
            }
        }
        if !empty {
            open.push((done, below));
        }
    }
    if !open.is_empty() || dropping > 0 {
        return untouched();
    }
    if !changed {
        return untouched();
    }
    out.extend_from_slice(&bytes[at..]);
    TypedView {
        bytes: Cow::Owned(out),
        unwrapped,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn view(xml: &str) -> (String, u32) {
        let v = typed_view(xml.as_bytes());
        (
            String::from_utf8(v.bytes.into_owned()).unwrap(),
            v.unwrapped,
        )
    }

    #[test]
    fn a_part_without_wrappers_is_borrowed() {
        let xml = b"<w:document><w:body><w:p/></w:body></w:document>";
        assert!(matches!(typed_view(xml).bytes, Cow::Borrowed(_)));
        // A smart tag where the typed DOM reads one stays as written.
        let xml =
            b"<w:document><w:p><w:smartTag w:element=\"a\"><w:r/></w:smartTag></w:p></w:document>";
        assert!(matches!(typed_view(xml).bytes, Cow::Borrowed(_)));
    }

    #[test]
    fn a_smart_tag_the_typed_dom_cannot_read_becomes_custom_xml() {
        for parent in ["dir", "bdo", "hyperlink", "fldSimple", "sdtContent"] {
            let (xml, unwrapped) = view(&format!(
                "<w:document><w:p><w:{parent} a=\"x>y\"><w:smartTag w:uri=\"u\" w:element=\"e\">\
                 <w:smartTagPr><w:attr w:name=\"n\" w:val=\"v\"/></w:smartTagPr>\
                 <w:r><w:t>in</w:t></w:r></w:smartTag></w:{parent}></w:p></w:document>"
            ));
            assert_eq!(
                xml,
                format!(
                    "<w:document><w:p><w:{parent} a=\"x>y\"><w:customXml w:uri=\"u\" w:element=\"e\">\
                     <w:customXmlPr><w:attr w:name=\"n\" w:val=\"v\"/></w:customXmlPr>\
                     <w:r><w:t>in</w:t></w:r></w:customXml></w:{parent}></w:p></w:document>"
                )
            );
            assert_eq!(unwrapped, 0);
        }
    }

    #[test]
    fn a_wrapper_in_a_tracked_change_leaves_its_content() {
        for parent in ["ins", "del", "moveFrom", "moveTo"] {
            for wrapper in ["customXml", "smartTag"] {
                let (xml, unwrapped) = view(&format!(
                    "<w:document><w:p><w:{parent} w:id=\"1\"><w:{wrapper} w:element=\"e\">\
                     <w:{wrapper}Pr><w:attr w:name=\"n\" w:val=\"v\"/></w:{wrapper}Pr>\
                     <w:r><w:t>a</w:t></w:r><w:smartTag w:element=\"f\"><w:r><w:t>b</w:t></w:r></w:smartTag>\
                     </w:{wrapper}><w:customXml w:element=\"g\"/></w:{parent}></w:p></w:document>"
                ));
                assert_eq!(
                    xml,
                    format!(
                        "<w:document><w:p><w:{parent} w:id=\"1\">\
                         <w:r><w:t>a</w:t></w:r><w:r><w:t>b</w:t></w:r>\
                         </w:{parent}></w:p></w:document>"
                    )
                );
                assert_eq!(unwrapped, 3);
            }
        }
    }

    #[test]
    fn another_prefix_and_other_namespaces_are_told_apart() {
        // The root's prefix decides; `m:ins` is not a tracked change.
        let (xml, unwrapped) = view(
            "<?xml version=\"1.0\"?><!-- <w:ins> --><x:document><m:ins><x:customXml><x:r/></x:customXml></m:ins>\
             <x:ins><x:customXml><x:r/></x:customXml></x:ins></x:document>",
        );
        assert_eq!(
            xml,
            "<?xml version=\"1.0\"?><!-- <w:ins> --><x:document><m:ins><x:customXml><x:r/></x:customXml></m:ins>\
             <x:ins><x:r/></x:ins></x:document>"
        );
        assert_eq!(unwrapped, 1);
    }

    #[test]
    fn a_part_that_is_not_well_formed_is_handed_on() {
        for xml in [
            "<w:document><w:ins><w:customXml><w:r/></w:ins>",
            "<w:document><w:ins><w:customXml",
            "</w:ins><w:customXml/>",
        ] {
            assert!(
                matches!(typed_view(xml.as_bytes()).bytes, Cow::Borrowed(_)),
                "{xml}"
            );
        }
    }
}
