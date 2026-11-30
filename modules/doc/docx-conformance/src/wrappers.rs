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

//! The wrappers whose content is ordinary paragraph content: smart tags
//! (`w:smartTag`), custom XML elements (`w:customXml`) and the direction
//! wrappers (`w:dir`, `w:bdo`), alone and in every place the typed DOM has no
//! child for them.
//!
//! Word 16 takes the smart tags and the direction wrappers; it does not open
//! custom XML markup without a prompt (support for it was taken out of Word
//! in 2010). The importer's tests need the custom XML elements, so these
//! fixtures keep them, and the open-check lane writes them with their custom
//! XML elements as smart tags for the cases that gate
//! (`tests/it/word_opencheck.rs`).

use crate::{w0_package, W_NS};

/// Runs inside the wrappers whose content is ordinary paragraph content:
///
/// - p0 `Meet ` + smart tag `Ada` + ` in ` + custom XML `Paris` + `.`
/// - p1 `abc ` + `w:dir` (rtl) `def` + ` ` + `w:bdo` (rtl) `ghi` + ` jkl`
/// - p2 a hyperlink inside a `w:dir` inside a smart tag: `Nested link` + ` end`
/// - p3 `Other paragraph.`
pub fn inline_wrappers_docx() -> Vec<u8> {
    let document = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document {W_NS}>
  <w:body>
    <w:p><w:r><w:t xml:space="preserve">Meet </w:t></w:r><w:smartTag w:uri="urn:schemas-microsoft-com:office:smarttags" w:element="PersonName"><w:r><w:t>Ada</w:t></w:r></w:smartTag><w:r><w:t xml:space="preserve"> in </w:t></w:r><w:customXml w:uri="urn:example:places" w:element="city"><w:r><w:t>Paris</w:t></w:r></w:customXml><w:r><w:t>.</w:t></w:r></w:p>
    <w:p><w:r><w:t xml:space="preserve">abc </w:t></w:r><w:dir w:val="rtl"><w:r><w:t>def</w:t></w:r></w:dir><w:r><w:t xml:space="preserve"> </w:t></w:r><w:bdo w:val="rtl"><w:r><w:t>ghi</w:t></w:r></w:bdo><w:r><w:t xml:space="preserve"> jkl</w:t></w:r></w:p>
    <w:p><w:smartTag w:uri="urn:example:tags" w:element="ref"><w:dir w:val="ltr"><w:hyperlink w:anchor="top"><w:r><w:t>Nested link</w:t></w:r></w:hyperlink></w:dir></w:smartTag><w:r><w:t xml:space="preserve"> end</w:t></w:r></w:p>
    <w:p><w:r><w:t>Other paragraph.</w:t></w:r></w:p>
    <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>"#
    );
    w0_package(&document, None)
}

/// A smart tag or custom XML element in each place the typed DOM has no
/// child for it, one paragraph per nesting:
///
/// - p0 `A ` + `w:dir` (rtl) holding a smart tag `in dir` + ` z`
/// - p1 `w:bdo` (rtl) holding a smart tag `in bdo`
/// - p2 a hyperlink: `Link ` + a smart tag `in link` + ` end`
/// - p3 a `w:fldSimple` holding a smart tag `in field`
/// - p4 a run content control whose `w:sdtContent` holds a smart tag
///   `in control`
/// - p5 an insertion holding custom XML `in ins`
/// - p6 a deletion holding custom XML `in del`
/// - p7 a move away holding custom XML `from ` + `kept ` + a move to here
///   holding custom XML `to`
/// - p8 an insertion holding a smart tag (with properties) `tag in ins`
pub fn nested_wrappers_docx() -> Vec<u8> {
    let document = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document {W_NS}>
  <w:body>
    <w:p><w:r><w:t xml:space="preserve">A </w:t></w:r><w:dir w:val="rtl"><w:smartTag w:uri="urn:example:tags" w:element="a"><w:r><w:t>in dir</w:t></w:r></w:smartTag></w:dir><w:r><w:t xml:space="preserve"> z</w:t></w:r></w:p>
    <w:p><w:bdo w:val="rtl"><w:smartTag w:uri="urn:example:tags" w:element="b"><w:r><w:t>in bdo</w:t></w:r></w:smartTag></w:bdo></w:p>
    <w:p><w:hyperlink w:anchor="top"><w:r><w:t xml:space="preserve">Link </w:t></w:r><w:smartTag w:uri="urn:example:tags" w:element="c"><w:smartTagPr><w:attr w:name="k" w:val="v"/></w:smartTagPr><w:r><w:t>in link</w:t></w:r></w:smartTag><w:r><w:t xml:space="preserve"> end</w:t></w:r></w:hyperlink></w:p>
    <w:p><w:fldSimple w:instr=" AUTHOR "><w:smartTag w:uri="urn:example:tags" w:element="d"><w:r><w:t>in field</w:t></w:r></w:smartTag></w:fldSimple></w:p>
    <w:p><w:sdt><w:sdtPr><w:alias w:val="Name"/><w:text/></w:sdtPr><w:sdtContent><w:smartTag w:uri="urn:example:tags" w:element="e"><w:r><w:t>in control</w:t></w:r></w:smartTag></w:sdtContent></w:sdt></w:p>
    <w:p><w:ins w:id="1" w:author="Reviewer" w:date="2026-10-01T10:00:00Z"><w:customXml w:uri="urn:example:places" w:element="f"><w:r><w:t>in ins</w:t></w:r></w:customXml></w:ins></w:p>
    <w:p><w:del w:id="2" w:author="Reviewer" w:date="2026-10-01T10:00:00Z"><w:customXml w:uri="urn:example:places" w:element="g"><w:r><w:delText>in del</w:delText></w:r></w:customXml></w:del></w:p>
    <w:p><w:moveFromRangeStart w:id="10" w:author="Reviewer" w:name="move1"/><w:moveFrom w:id="3" w:author="Reviewer"><w:customXml w:uri="urn:example:places" w:element="h"><w:r><w:t xml:space="preserve">from </w:t></w:r></w:customXml></w:moveFrom><w:moveFromRangeEnd w:id="10"/><w:r><w:t xml:space="preserve">kept </w:t></w:r><w:moveToRangeStart w:id="11" w:author="Reviewer" w:name="move1"/><w:moveTo w:id="4" w:author="Reviewer"><w:customXml w:uri="urn:example:places" w:element="i"><w:r><w:t>to</w:t></w:r></w:customXml></w:moveTo><w:moveToRangeEnd w:id="11"/></w:p>
    <w:p><w:ins w:id="5" w:author="Reviewer" w:date="2026-10-01T10:00:00Z"><w:smartTag w:uri="urn:example:tags" w:element="j"><w:smartTagPr><w:attr w:name="k" w:val="v"/></w:smartTagPr><w:r><w:t>tag in ins</w:t></w:r></w:smartTag></w:ins></w:p>
    <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>"#
    );
    w0_package(&document, None)
}
