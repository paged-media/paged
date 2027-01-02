/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// Solo Doc: a word processor for Word files (editor ADRs 1265 to 1267, doc
// ADR 633). Its menus are a word processor's; the commands are the Word
// document's own where it has one, since those write what Word reads.
//
// What its writer leaves out of the file is on no menu: a table, a picture
// or a link put in on the page, highlighting, hidden text and a double
// underline (doc ADR 633). A row comes with the writer that keeps it.

import type { ApplicationSpec } from "@paged-media/shell";
import { defineMessages } from "@paged-media/strings";

import { NO_PAGE_OBJECTS } from "./features";
import {
  fileMenu,
  HELP_MENU,
  menu,
  panel,
  textEditMenu,
  windowMenu,
  ZOOM,
  type Rows,
} from "./menus";

/** The words of these menus, translated where they are shown. */
defineMessages("menu", {
  "New document": "New document",
  Format: "Format",
  References: "References",
  Review: "Review",
  "Header and footer": "Header and footer",
  Fields: "Fields",
  Lists: "Lists",
  "Borders and shading": "Borders and shading",
  "Section break": "Section break",
  "Next page": "Next page",
  "Even page": "Even page",
  "Odd page": "Odd page",
  "On the same page": "On the same page",
  "Show changes as": "Show changes as",
  Footnote: "Footnote",
  Endnote: "Endnote",
  "Accept change": "Accept change",
  "Reject change": "Reject change",
  "Reply to comment": "Reply to comment",
  "Resolve comment": "Resolve comment",
  "Show all changes and comments": "Show all changes and comments",
});

const DOC = "media.paged.doc.command";
const word = (...names: string[]): Rows =>
  names.map((name) => `${DOC}.word.${name}`);
const review = (...names: string[]): Rows =>
  names.map((name) => `${DOC}.review.${name}`);
const named = (command: string, label: string) => ({
  command: `${DOC}.${command}`,
  label,
});

export const DOC_APPLICATION: ApplicationSpec = {
  id: "doc",
  documentKind: "media.paged.doc.documentKind.word",
  library: true,
  recovery: true,
  text: "document",
  exports: ["paged.file.exportPdf"],
  docks: {
    right: [["paged.paragraph-styles"], ["paged.paragraph", "paged.character"]],
  },
  menus: [
    fileMenu({
      make: "New document",
      deliver: [
        "paged.file.print",
        "paged.file.exportPdf",
        `${DOC}.exportOriginal`,
      ],
    }),
    textEditMenu(["paged.edit.goTo"]),
    menu(
      "View",
      ZOOM,
      [
        "paged.view.toggleHiddenCharacters",
        ...word("showHidden", "toggleFieldCodes"),
      ],
      ["paged.view.focusWorkspace"],
    ),
    menu(
      "Insert",
      word("pageBreak"),
      [
        {
          menu: "Header and footer",
          rows: [
            ...word("editHeader", "editFooter", "closeHeaderFooter"),
            { kind: "separator" },
            ...word("differentFirstPage", "differentOddEven", "linkToPrevious"),
          ],
        },
        {
          menu: "Fields",
          rows: [
            ...word("insertPageNumber", "insertPageCount", "insertDate"),
            { kind: "separator" },
            ...word("field", "updateFields"),
          ],
        },
      ],
      word("bookmark"),
    ),
    menu(
      "Format",
      [
        ...word("bold", "italic", "underline", "strikethrough"),
        ...word("superscript", "subscript", "allCaps", "smallCaps"),
      ],
      word("growFont", "shrinkFont"),
      [
        {
          menu: "Alignment",
          rows: word("alignLeft", "alignCenter", "alignRight", "justify"),
        },
        {
          menu: "Line spacing",
          rows: [
            ...word("lineSpacing1", "lineSpacing15", "lineSpacing2"),
            { kind: "separator" },
            ...word("spaceBefore"),
          ],
        },
        {
          menu: "Lists",
          rows: [
            ...word("bullets", "numbering"),
            { kind: "separator" },
            ...word("listOutline", "listLegal", "listBullets"),
            { kind: "separator" },
            ...word("listLevelDown", "listLevelUp"),
            ...word("restartNumbering", "continueNumbering"),
          ],
        },
        {
          menu: "Borders and shading",
          rows: word("borderBottom", "borderBox", "borderNone", "shading"),
        },
        ...word("increaseIndent", "decreaseIndent"),
      ],
      [
        {
          menu: "Styles",
          rows: [
            ...word("normal", "heading1", "heading2", "heading3"),
            ...word("applyStyles"),
            { kind: "separator" },
            ...word("styleNew", "styleUpdate", "styleModify"),
          ],
        },
      ],
      [
        ...word("copyFormat", "pasteFormat"),
        ...word("clearCharacter", "clearParagraph"),
      ],
    ),
    menu("Layout", word("pageSetup"), [
      {
        menu: "Section break",
        rows: [
          named("word.sectionNextPage", "Next page"),
          named("word.sectionEvenPage", "Even page"),
          named("word.sectionOddPage", "Odd page"),
          named("word.sectionContinuous", "On the same page"),
        ],
      },
    ]),
    menu(
      "References",
      word("insertToc", "updateToc"),
      [named("word.footnote", "Footnote"), named("word.endnote", "Endnote")],
      word("crossReference", "indexEntry"),
    ),
    menu(
      "Review",
      [
        ...review("toggleTrackChanges"),
        {
          menu: "Show changes as",
          rows: review(
            "markupSimple",
            "markupAll",
            "markupNone",
            "markupOriginal",
          ),
        },
      ],
      [
        named("review.acceptChange", "Accept change"),
        named("review.rejectChange", "Reject change"),
        ...review("acceptAll", "rejectAll", "nextChange", "previousChange"),
      ],
      [
        ...review("newComment"),
        named("review.replyComment", "Reply to comment"),
        named("review.resolveComment", "Resolve comment"),
        ...review("deleteComment", "nextComment", "previousComment"),
      ],
      [named("review.showReview", "Show all changes and comments")],
    ),
    windowMenu(
      [
        panel("media.paged.doc.panel.outline"),
        panel("paged.character"),
        panel("paged.paragraph"),
        panel("paged.paragraph-styles"),
        panel("paged.character-styles"),
        panel("paged.bullets-numbering"),
      ],
      [
        panel("media.paged.doc.panel.references"),
        panel("media.paged.doc.panel.contentControl"),
        panel("paged.glyphs"),
        panel("paged.fonts"),
        panel("paged.history"),
      ],
    ),
    HELP_MENU,
  ],
};

/** What is for objects on a page is not here: one types in the document, and
 *  neither it nor its margins have an outline. */
export const DOC_FEATURES: Readonly<Record<string, boolean>> = {
  ...NO_PAGE_OBJECTS,
  "command:paged.edit.*": true,
  "command:paged.edit.pasteInPlace": false,
  "command:paged.edit.duplicate": false,
  "command:paged.text.*": true,
  "command:paged.view.toggleHiddenCharacters": true,
  "tool:paged.tool.type": true,
  "command:paged.tool.activate.paged.tool.type": true,
  "command:paged.text.explainFormatting": false,
  "command:paged.text.whyThisBreak": false,
  // Option and an arrow move the caret here, not letters and lines.
  "keybinding:*→paged.text.increaseLeading": false,
  "keybinding:*→paged.text.decreaseLeading": false,
  "keybinding:*→paged.text.increaseTracking": false,
  "keybinding:*→paged.text.decreaseTracking": false,
  "command:paged.view.showGrid": false,
  "command:paged.view.pixelGrid": false,
  "command:paged.view.rotate*": false,
  "command:paged.view.resetRotation": false,
  // The header edited in place, and the comments in the margin.
  "overlay:paged.subContext": true,
  "overlay:paged.marginBand": true,
  "overlay:paged.caret": true,
  "overlay:paged.selection-chrome": true,
  "overlay:paged.table-cell-overlay": true,
  "overlay:paged.overlay.hiddenCharacters": true,
  "overlay:paged.overlay.tab-ruler": true,
};

/** What search offers first: a document to begin with, then what one
 *  reaches for in it. */
export const DOC_SUGGESTIONS: readonly string[] = [
  "paged.file.new",
  "paged.file.openIdml",
  `${DOC}.word.applyStyles`,
  `${DOC}.word.insertToc`,
  `${DOC}.review.toggleTrackChanges`,
];
