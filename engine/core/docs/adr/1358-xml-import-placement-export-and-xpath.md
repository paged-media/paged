# ADR 1358 — XML: the structure as one tree, imported, placed, exported and queried

- **Status:** Accepted 2026-12-08.
- **Scope:** `paged-model` (`xml.rs`: `XmlElement::{text, tail}`), `idml-import` and
  `idml-export` (the back story's text), `paged-mutate` (`apply::xml::structure_state`, the
  structure's permissions in `apply/permit.rs`), `paged-canvas` (`xml_view`, `xml_edit`),
  `paged-host-api` (`XmlImportOptions`, `XmlExportOptions`, `XmlSource`, `XPathHit`,
  `ExportRequest::Xml`, `DocumentHost::{import_xml, place_xml, evaluate_xpath}`), `paged-host`
  (`xml/`: read, merge, write, XPath; `app/xml.rs`), `paged-script` (`xml.rs`, the object
  model's `XmlTag` and `XmlElement`), `paged-introspect` (the catalog's rows), `paged-cli`
  (`paged xml import|place|export|xpath`, the parity table), `paged-compat-ids-dom`
  (`XMLElement`, `XMLTag`, `XMLAttribute`, the XML preferences, `exportFile(ExportFormat.XML)`).
  PM-0022 phase 4; with [ADR 1002](1002-xml-tags-carry-template-fields.md) and
  [ADR 1323](1323-scripts-open-save-and-export-documents-on-the-application-host.md).

## Context

ADR 1002 kept a document's XML structure: its tags, the element tree under the root, which
story, page item or range of a story each element tags, and the attributes a template's fields
carry. A script could make tags, tag an item or a range and set an attribute, one wire operation
each. It could not read the structure as a tree, give an element text, import a file of data
into a template, place an element in a frame, export the structure or select elements with
XPath: the work an XML-driven publishing job does, and what InDesign scripts do with
`importXML`, `placeXML`, `exportFile(ExportFormat.XML)` and `evaluateXPathExpression`.

An element that tags nothing (it stands in the back story) held no text in the model, so the text
of such elements was lost on import.

## Decision

1. **Unplaced text is kept.** `XmlElement` gains `text` (before its first child) and `tail`
   (after it, in its parent), as ElementTree keeps mixed content, for elements that stand in no
   story. IDML's back story is read into them and written back as `<Content>` runs with `<Br/>`
   for a line end; the markers (U+FEFF) around child elements are dropped on reading.
2. **One tree to read.** `paged_canvas::xml_view::xml_tree` joins the root's tree and the
   stories' copies into one `XmlNode` tree: per element its tag, attributes, what it tags
   (`Placed`: none, a story with its frame, a page item with its picture's link, a range of story
   characters) and its parts, text and child elements in order, placed text included. A model
   paragraph boundary reads as `\n`.
3. **One way to write.** `paged_canvas::xml_edit` edits that tree (`insert`, `set_text`,
   `retag`, `remove`, `untag`, `markup`, `place`) and `commit` lowers it back: new ids, missing
   tags, each story whose text changed respelled by a prefix and suffix splice that keeps its
   formatting and anchored frames, the stories no element tags any more cleared, then the whole
   structure as `RestoreXmlStructure` (its state built by `apply::xml::structure_state`). It is
   one batch: one undo step. No wire mutation is added; `PROTOCOL_VERSION` moves with the
   phase, not for this.
4. **The host does the XML.** Reading (roxmltree), merging, writing and XPath live in
   `paged-host`'s `xml/` and are reached through `DocumentHost`; nothing of them is linked into
   the canvas wasm. A file that is not well-formed is refused with its line and column.
5. **Import.** `XmlImportOptions`: `mode` (`merge`, the default, or `append`), `under` (an
   element id; the root), `ignoreWhitespace`, `textOnly`, `cloneRepeats` (default on). An empty
   target takes the file's root (its tag, attributes and content). In append mode, or when the
   root tags differ, the file's root is added as the target's last child. In merge mode the
   attributes are copied and the children matched by tag in order, recursively. A story element
   takes the file's content as its story's whole text, its children tagging the ranges. A leaf
   takes the file's text. An element the file repeats beyond the structure's count is added after
   the last of its tag (`cloneRepeats`; in a story as its own paragraph) or merged into it. A tag
   the target lacks is added at its end. An `href` on an element tagging a graphic frame places
   that file as a link (relative to the imported file's folder; on a host, inside the sandbox
   only). Everything happens in one undo step, taken back whole when a picture fails.
6. **Place, export, XPath.** `placeXml(element, frame)` puts the element's text, with its tagged
   ranges, into a text frame's story, or tags a graphic frame and places its `href`.
   `exportXml(path, {from, characterReferences})` and `doc.export("x.xml")` write the
   declaration (`standalone="yes"`), the elements with attributes and text in order, placed text
   included, and the link of a placed picture as `href` (`file:///…`). `evaluateXPath(expression,
   element?)` answers elements, attributes with their values and texts in document order. The
   subset: absolute and relative location paths, `/`, `//`, `.`, `..`, `*`, names, `@name`, `@*`,
   `text()`, predicates `[n]`, `[last()]`, `[@a]`, `[@a='v']`, `[name='v']`, `[text()='v']` with
   `=` and `!=`, `and`, `or`, and unions `|`. Anything else (other functions, axes, arithmetic)
   is refused by name.
7. **Every surface.** The catalog's rows `paged.xmlTags`, `paged.xmlElement`,
   `paged.insertXmlElement`, `paged.setXmlText`, `paged.retagXmlElement`,
   `paged.removeXmlElement`, `paged.untagXmlElement`, `paged.markupItem`, `paged.placeXml`,
   `paged.importXml`, `paged.exportXml` and `paged.evaluateXPath`. The object model's
   `doc.xmlTags`, `doc.xmlRoot`, `doc.xmlElements`, `XmlElement` (live by id) and
   `frame.markup(id)`. On the command line, `paged xml import|place|export|xpath` (the parity
   table maps their flags onto the option types). `paged serve` reaches them through a call's
   script.
8. **Who may.** Tagging an item or a range stays the template author's (ADR 1002), and so does
   an attribute that carries a field's metadata (`label`, `maxLength`, `required`,
   `allowedStyles`, `breaks`). Any other attribute, and the structure an import or an element
   edit writes whole, needs `document.metadata`, which an editor has: importing data is editing a
   document, not authoring its template. The owner confirmed this split (2026-12-09).
9. **InDesign's names in the adapter.** `paged-compat-ids-dom` maps `Document.xmlElements` (the
   root, which InDesign always has: paged makes it on the first write), `xmlTags` (by name, case
   ignored; a tag with no colour shows the `UIColors` InDesign gives the tag of its position),
   `importXML` and its preferences (`importStyle`, `repeatTextElements`, `ignoreWhitespace`; a
   link to the file, removing unmatched elements and XSLT refused), `exportFile(ExportFormat.XML)`
   and its preferences (`characterReferences`; another encoding, images copied, ruby and XSLT
   refused), `XMLElement` (`markupTag`, `xmlElements`, `xmlAttributes`, `contents`, `xmlContent`,
   `parent`, `index`, `placeXML`, `evaluateXPathExpression`, `importXML`, `untag`, `remove`),
   `XMLTag`, `XMLAttribute` and a page item's `markup`, `placeXML` and `associatedXMLElement`,
   with InDesign's error numbers (97318, 49106, 49089, 49099, 103219). An XPath result is
   elements only, as InDesign answers it: a text selects its element, an attribute nothing.

## Consequences

- What is not kept: processing instructions, comments, the DOCTYPE, namespaces (a prefixed name
  keeps its local name), and the order of text and elements inside an element that tags a page
  item. Entities are expanded and CDATA is text.
- Known differences from InDesign: a paragraph end is written as `\n`, not U+2029; `contents`
  carries no U+FEFF markers; `xmlContent` of an element that tags text (a range, or no story) is
  refused, since paged has no `Text` object for a range; an absolute XPath from an element starts
  at the document, where InDesign starts it at the element; the root cannot be removed; a tag's
  colour is fixed by position when it has none of its own.
- Conformance: `corpus/ids-scripts/xml-import` and `xml-elements`.
