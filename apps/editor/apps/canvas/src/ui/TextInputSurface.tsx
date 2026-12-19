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
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// The text editor's input surface (F-36, ADR 234).
//
// While a caret is in a story, keyboard focus sits on this textarea, laid
// over the canvas at the caret. It is what an operating system's input
// method talks to: an IME composition, a dead key (´ then e → é), Option
// or AltGr characters, the emoji picker, dictation — none of them is a
// plain keydown, and none had a target before, so all of them were lost.
// `useTextEditing` reads the text from the textarea's `beforeinput` and
// composition events and inserts it into the story; the textarea itself
// stays empty.
//
// It is invisible except while an input method composes: then it shows
// the marked (uncommitted) text at the caret, underlined, and because it
// sits at the caret, the IME's candidate window opens there too.

import { useState, type CSSProperties } from "react";

import { docToViewport } from "@paged-media/client";
import type { Camera, CaretGeometry, PageId } from "@paged-media/client";
import {
  CANVAS_SURFACE_ATTR,
  queryEditor,
  useContentSelection,
} from "@paged-media/shell";

import { defineMessages, useStrings } from "@paged-media/strings";
import { FieldTextarea } from "@paged-media/panel-kit";

import type { PageRect } from "./layout";

const M = defineMessages("app.uiTextInputSurface", {
  storyText: "Story text",
});

export interface TextInputSurfaceProps {
  camera: Camera;
  pageIds: ReadonlyArray<PageId>;
  pageRects: ReadonlyArray<PageRect>;
}

/** The surface's element in the editor whose root is `root` (the page's
 *  without one), while one is mounted. */
export function textInputSurface(
  root: HTMLElement | null = null,
): HTMLTextAreaElement | null {
  return queryEditor<HTMLTextAreaElement>(
    root,
    `textarea[${CANVAS_SURFACE_ATTR}="text"]`,
  );
}

/** Where the caret is on screen, in the viewport's CSS pixels: the top of
 *  the caret line through the full camera transform (scale, pan and the
 *  view's rotation, editor ADR 287), its height on screen, and the
 *  rotation the line stands at, in radians clockwise. The surface sits
 *  there, turned with the view, so an input method's marked text and its
 *  candidate window open at the caret however the view is turned
 *  (UXI-TXT-008). */
export function caretScreenBox(
  caret: CaretGeometry | null,
  camera: Camera,
  pageIds: ReadonlyArray<PageId>,
  pageRects: ReadonlyArray<PageRect>,
): { left: number; top: number; height: number; rotation: number } | null {
  if (!caret) return null;
  const index = pageIds.indexOf(caret.pageId);
  const page = index >= 0 ? pageRects[index] : undefined;
  if (!page) return null;
  const [left, top] = docToViewport(
    camera,
    page.x + caret.xPt,
    page.y + caret.topPt,
  );
  return {
    left,
    top,
    height: Math.max(caret.heightPt * camera.scale, 8),
    rotation: camera.rotation ?? 0,
  };
}

export function TextInputSurface(props: TextInputSurfaceProps) {
  const { caret, contentSelection } = useContentSelection();
  const [composing, setComposing] = useState(false);
  const strings = useStrings();
  const box = caretScreenBox(
    caret,
    props.camera,
    props.pageIds,
    props.pageRects,
  );
  const height = box?.height ?? 16;
  const fontSize = Math.min(Math.max(height * 0.75, 11), 48);

  return (
    <FieldTextarea
      {...{ [CANVAS_SURFACE_ATTR]: "text" }}
      aria-label={strings.t(M.storyText)}
      // Reached by focus from the canvas, never by Tab: the caret IS the
      // place the user is, and Tab there types a tab.
      tabIndex={-1}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      rows={1}
      data-composing={composing ? "true" : undefined}
      data-caret-active={contentSelection ? "true" : undefined}
      onCompositionStart={() => setComposing(true)}
      onCompositionEnd={() => setComposing(false)}
      onBlur={() => setComposing(false)}
      style={{
        ...surfaceStyle,
        left: box?.left ?? 0,
        top: box?.top ?? 0,
        // Turned about the caret's top, with the view (Rotate View).
        transform: box?.rotation ? `rotate(${box.rotation}rad)` : undefined,
        transformOrigin: "0 0",
        height,
        fontSize,
        lineHeight: `${height}px`,
        ...(composing ? composingStyle : hiddenStyle),
      }}
    />
  );
}

const surfaceStyle: CSSProperties = {
  position: "absolute",
  zIndex: 5,
  margin: 0,
  padding: "0 2px",
  border: "none",
  resize: "none",
  overflow: "hidden",
  whiteSpace: "pre",
  pointerEvents: "none",
  fontFamily: "var(--font-sans)",
  // Grows with the marked text (Chromium, Safari 18.2+); elsewhere the
  // minimum width shows its start.
  fieldSizing: "content",
  minWidth: 2,
  maxWidth: 480,
} as CSSProperties;

const hiddenStyle: CSSProperties = {
  opacity: 0,
  color: "transparent",
  background: "transparent",
  caretColor: "transparent",
  width: 2,
};

const composingStyle: CSSProperties = {
  opacity: 1,
  color: "var(--pg-fg, CanvasText)",
  background: "var(--pg-bg, Canvas)",
  caretColor: "var(--overlay-selection)",
  textDecoration: "underline",
  textDecorationStyle: "dotted",
  textUnderlineOffset: 3,
  boxShadow: "0 0 0 1px var(--overlay-selection)",
  borderRadius: 2,
};
