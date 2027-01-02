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
  "Video…": "Video…",
  "Audio…": "Audio…",
  "Rotate or flip": "Rotate or flip",
  "Align…": "Align…",
  "Export slides…": "Export slides…",
  "From the beginning": "From the beginning",
  "From the current slide": "From the current slide",
});

const SLIDE = "media.paged.slide.command";
const slide = (...names: string[]): Rows =>
  names.map((name) => `${SLIDE}.${name}`);
const text = (...names: string[]): Rows =>
  names.map((name) => `paged.text.${name}`);
const object = (...names: string[]): Rows =>
  names.map((name) => `paged.object.${name}`);
const named = (command: string, label: string) => ({ command, label });

export const SLIDE_APPLICATION: ApplicationSpec = {
  id: "slide",
  documentKind: "media.paged.slide.documentKind.deck",
  library: true,
  recovery: true,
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
      ZOOM,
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
        panel("media.paged.slide.panel.slide"),
        panel("media.paged.slide.panel.transition"),
        panel("media.paged.slide.panel.notes"),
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
        panel("media.paged.slide.panel.slides"),
        panel("media.paged.slide.panel.deck"),
        panel("media.paged.slide.panel.placeholder"),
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
