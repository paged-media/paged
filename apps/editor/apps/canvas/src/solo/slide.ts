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

// Solo Slide: a presentation program for PowerPoint files (editor ADRs 1265
// to 1267, slide ADR 730). The slide's own verbs are the deck's; text and
// objects on it are the editor's.

import type { ApplicationSpec } from "@paged-media/shell";
import { defineMessages } from "@paged-media/strings";

import {
  editMenu,
  fileMenu,
  HELP_MENU,
  menu,
  panel,
  windowMenu,
  ZOOM,
  type Rows,
} from "./menus";

/** The words of these menus, translated where they are shown. */
defineMessages("menu", {
  "New presentation": "New presentation",
  Format: "Format",
  Slide: "Slide",
  "Slide Show": "Slide Show",
  "Text box": "Text box",
  "Picture…": "Picture…",
  "Shape…": "Shape…",
  "Icon…": "Icon…",
  "Fit slide": "Fit slide",
  "Video…": "Video…",
  "Audio…": "Audio…",
  "Rotate or flip": "Rotate or flip",
  "Align…": "Align…",
  "Export slides…": "Export slides…",
  "From the beginning": "From the beginning",
  "From the current slide": "From the current slide",
  Present: "Present",
});

const SLIDE = "media.paged.slide.command";
const PANEL = "media.paged.slide.panel";
const slide = (...names: string[]) => names.map((name) => `${SLIDE}.${name}`);
const text = (...names: string[]): Rows =>
  names.map((name) => `paged.text.${name}`);
const object = (...names: string[]): Rows =>
  names.map((name) => `paged.object.${name}`);
const named = (command: string, label: string) => ({ command, label });

/** What a presentation program does without: the page designer's tools and
 *  the typesetter's controls. The rail is select, type, the shapes and the
 *  line; space and the trackpad move the view, and zoom has its control. The
 *  text bar is font, size, colour and alignment with the module's own bold,
 *  lists and line spacing (`bar/text-bar.tsx`). */
export const SLIDE_FEATURES: Readonly<Record<string, boolean>> = {
  "chrome:all-tools": false,
  "chrome:modifier-hints": false,
  // A selected shape has Fill and Line on the bar.
  "chrome:fill-stroke": false,
  // The slide's name is under its thumbnail.
  "overlay:paged.page-decorations": false,
  "tool:paged.tool.directSelect": false,
  "tool:paged.tool.hand": false,
  "tool:paged.tool.zoom": false,
  // Option and an arrow move the caret here, not letters and lines.
  "keybinding:*→paged.text.increaseLeading": false,
  "keybinding:*→paged.text.decreaseLeading": false,
  "keybinding:*→paged.text.increaseTracking": false,
  "keybinding:*→paged.text.decreaseTracking": false,
  "control:paged.layout.paragraphStyle": false,
  "control:paged.layout.nextText": false,
  "control:paged.layout.characterStyle": false,
  "control:paged.layout.fontStyle": false,
  "control:paged.layout.leading": false,
  "control:paged.layout.trackingKerning": false,
  "control:paged.layout.openType": false,
};

export const SLIDE_APPLICATION: ApplicationSpec = {
  id: "slide",
  documentKind: "media.paged.slide.documentKind.deck",
  library: true,
  recovery: true,
  caretKeys: "system",
  actions: [named(`${SLIDE}.slideShowFromCurrent`, "Present")],
  exports: slide("export", "saveAsTemplate"),
  // The slides beside the slide, its settings above its notes. Narrow
  // enough that the thumbnails stay open in a window of 1,280 px.
  docks: {
    left: [[`${PANEL}.slides`]],
    right: [
      [`${PANEL}.slide`, `${PANEL}.transition`],
      [`${PANEL}.notes`, "paged.comments"],
    ],
    width: { left: 240, right: 280 },
  },
  menus: [
    fileMenu({
      make: "New presentation",
      deliver: [
        "paged.file.print",
        named(`${SLIDE}.export`, "Export slides…"),
        ...slide("saveAsTemplate", "exportOriginal"),
      ],
    }),
    editMenu(slide("editText")),
    menu(
      "View",
      slide("slideSorter", "slideMaster"),
      ZOOM.map((row) =>
        row === "paged.view.fitPage" ? named(row, "Fit slide") : row,
      ),
      [
        "paged.view.toggleGuides",
        "paged.view.showGrid",
        "paged.view.smartGuides",
      ],
      ["paged.view.focusWorkspace"],
    ),
    menu(
      "Insert",
      [
        named("paged.insert.textFrame", "Text box"),
        named(`${SLIDE}.insertShapes`, "Shape…"),
        named(`${SLIDE}.insertPicture`, "Picture…"),
        named(`${SLIDE}.insertIcon`, "Icon…"),
        "paged.insert.tableDialog",
      ],
      [
        named(`${SLIDE}.insertVideo`, "Video…"),
        named(`${SLIDE}.insertAudio`, "Audio…"),
      ],
      slide("addComment"),
    ),
    menu(
      "Format",
      [
        ...text("bold", "italic", "underline", "strikethrough"),
        ...text("superscript", "subscript", "growFont", "shrinkFont"),
      ],
      [
        {
          menu: "Alignment",
          rows: text("alignLeft", "alignCenter", "alignRight", "justify"),
        },
        {
          menu: "Line spacing",
          rows: text("lineSpacing1", "lineSpacing15", "lineSpacing2"),
        },
        ...text("bullets", "numbering"),
        panel("paged.bullets-numbering"),
        ...text("increaseIndent", "decreaseIndent"),
      ],
      slide("formatPainter", "copyFormat", "pasteFormat"),
      slide("smartArtText"),
      slide("design", "browseThemes"),
    ),
    menu(
      "Arrange",
      object("bringToFront", "bringForward", "sendBackward", "sendToBack"),
      [
        named(panel("paged.align"), "Align…"),
        {
          menu: "Rotate or flip",
          rows: [
            "paged.transform.rotate90Clockwise",
            "paged.transform.rotate90Counterclockwise",
            "paged.transform.reflectHorizontal",
            "paged.transform.reflectVertical",
          ],
        },
      ],
      object("group", "ungroup"),
      object("delete"),
    ),
    menu(
      "Slide",
      slide("newSlide", "duplicateSlide", "deleteSlide"),
      slide("moveSlideUp", "moveSlideDown"),
      slide("previousSlide", "nextSlide"),
      slide("addSection", "resetSlide"),
      [
        panel(`${PANEL}.slide`),
        panel(`${PANEL}.transition`),
        panel(`${PANEL}.notes`),
      ],
    ),
    menu(
      "Slide Show",
      [
        named(`${SLIDE}.slideShowFromBeginning`, "From the beginning"),
        named(`${SLIDE}.slideShowFromCurrent`, "From the current slide"),
        ...slide("presenterView"),
      ],
      slide("rehearseTimings", "customShows"),
      slide("animationPane", "previewAnimations", "animationPainter"),
    ),
    windowMenu(
      [
        panel(`${PANEL}.slides`),
        panel(`${PANEL}.deck`),
        panel(`${PANEL}.placeholder`),
        panel("paged.comments"),
      ],
      [
        panel("paged.properties"),
        panel("paged.character"),
        panel("paged.paragraph"),
        panel("paged.color"),
        panel("paged.stroke"),
        panel("paged.effects"),
        panel("paged.picture-adjustments"),
        panel("paged.history"),
      ],
    ),
    HELP_MENU,
  ],
};

/** What search offers first. */
export const SLIDE_SUGGESTIONS: readonly string[] = [
  "paged.file.new",
  "paged.file.openIdml",
  `${SLIDE}.newSlide`,
  `${SLIDE}.slideShowFromBeginning`,
  `${SLIDE}.addComment`,
];
