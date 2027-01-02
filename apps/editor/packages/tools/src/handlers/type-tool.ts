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

// The Type tool's DRAG: pull out a new text frame.
//
// Until now `paged.tool.type` carried no `gesture` at all. It set the
// hit-test filter to "text" and placed a caret, and that was the whole
// tool — so "press T, drag a box, type", the muscle memory of every
// InDesign user alive, produced nothing. `insertTextFrame` existed on
// the wire since protocol v24 and the only ways to reach it were a menu
// item with no keybinding, the script REPL, or dragging a thread out of
// an existing frame's out-port onto empty canvas.
//
// WHY THIS NEEDS NO CHANGE IN ViewportCanvas. The pointer-up dispatch
// already splits on `maxDelta <= CLICK_DRAG_THRESHOLD_PX`: below the
// threshold it routes to the worker's hit-tester (which is what places
// the caret), above it the gesture handler owns the drag. So a CLICK
// keeps doing exactly what it did, and only a DRAG reaches this file —
// which is precisely the InDesign split.
//
// A DRAG THAT STARTS OVER TEXT selects text, as in InDesign (the
// interaction specification's UXI-TXT-011; editor ADR 1210, IC4): from
// the story offset under the press to the one under the pointer, in story
// order across lines and threaded frames, and it creates nothing. (It
// used to do nothing at all: a frame pulled out on top of the one the
// user aimed at would have been worse.)
//
// Where the text is the document (editor ADR 1267) no drag pulls out a
// frame: one that starts in the margin selects from the line beside it.

import {
  pressSelection,
  sameStream,
  selectionEnds,
  selectionFrom,
  pressHit,
  textIsDocument,
  textPlaceOf,
  TEXT_TURNS,
  type CanvasPointerEvent,
  type GestureHandler,
  type PagedEditor,
  type TextPlace,
} from "@paged-media/shell";

import { createDrawPress, drawnBox, sizeOf } from "./draw-press";
import { CLICK_DRAG_THRESHOLD_PX, mutateAndSelect, pageOf } from "./shared";

/** Smaller than a shape's minimum: a one-line frame is a legitimate
 *  thing to pull out, and rounding a deliberate small drag up to a
 *  shape-sized box would fight the user. */
const MIN_TEXT_FRAME_PT = 8;

/** Pull out the frame, then put the caret in it — "drag a box, type", as
 *  in InDesign. Without the caret the frame was selected but the keys
 *  typed next went nowhere.
 *
 *  The reply names the frame but not its story (`minted` stays empty for
 *  a plain insert, and the frame has no story pointer on the wire), and a
 *  hit-test cannot find an EMPTY frame's story either — the frame under
 *  it answers. So the story is the one the stories collection gained
 *  across the insert, the same diff Insert ▸ Table relies on. */
async function createAndEnter(
  paged: PagedEditor,
  pageId: string,
  bounds: [number, number, number, number],
): Promise<void> {
  const storyIds = async () =>
    new Set(
      (await paged.client.collection<{ selfId: string }>("stories")).map(
        (s) => s.selfId,
      ),
    );
  let before: Set<string>;
  try {
    before = await storyIds();
  } catch {
    before = new Set();
  }
  const reply = await mutateAndSelect(
    paged,
    { op: "insertTextFrame", args: { pageId, bounds } },
    "insertTextFrame",
  );
  if (reply?.kind !== "mutationApplied") return;
  try {
    const minted = [...(await storyIds())].filter((id) => !before.has(id));
    if (minted.length !== 1) return;
    paged.contentSelection.setContentSelection({
      storyId: minted[0],
      start: 0,
      end: 0,
      affinity: false,
    });
  } catch {
    /* the frame stands, selected; only the caret is missing */
  }
}

export function createTypeHandler(): GestureHandler {
  let paged: PagedEditor | null = null;
  /** The frame that is pulled out: the drawing tools' own press. */
  const press = createDrawPress({
    paged: () => paged,
    shape: (sample) => ({
      pageId: sample.pageId,
      rect: drawnBox(sample, null),
    }),
    size: (sample) => sizeOf(drawnBox(sample, null)),
  });
  /** Whether the press now down landed on text; null with no press. The
   *  drag may be under way when the answer arrives; the release waits for
   *  it. Every press has its own (`turn`). */
  let onText: Promise<boolean> | null = null;
  let turn = 0;
  let overExistingText = false;
  /** The place under the press, when it landed on text: in the story's
   *  body, or in a table cell's own text. With Shift, the end of the held
   *  selection that stays. */
  let anchor: TextPlace | null = null;
  /** One hit test at a time while a text range is dragged; the latest
   *  pointer waits for it. `ranging` is there while one is under way. */
  let ranging: Promise<void> | null = null;
  let rangePending: CanvasPointerEvent | null = null;

  const followRange = async (): Promise<void> => {
    while (rangePending && paged) {
      const { pageId, pagePoint } = rangePending;
      const { client, scope, contentSelection } = paged;
      const from = anchor;
      rangePending = null;
      if (!from || !pageId || !pagePoint) continue;
      const hit = await pressHit(
        client,
        scope,
        pageId,
        pagePoint,
        "text",
      ).catch(() => null);
      const to = anchor === from && hit ? textPlaceOf(hit) : null;
      if (to && sameStream(from, to))
        contentSelection.setContentSelection(
          selectionFrom(from, from.offset, to.offset),
        );
    }
    ranging = null;
  };

  /** Extend the text range to the offset under `e` (the same story, or the
   *  same cell); resolves when it is there. */
  const extendRange = (e: CanvasPointerEvent): Promise<void> => {
    rangePending = e;
    return (ranging ??= Promise.resolve().then(followRange));
  };

  const reset = () => {
    press.cancel();
    turn++;
    onText = null;
    overExistingText = false;
    anchor = null;
    rangePending = null;
  };

  const release = async (
    editor: PagedEditor,
    asked: Promise<boolean>,
    e: CanvasPointerEvent,
  ): Promise<void> => {
    const mine = turn;
    const [over, sample] = await Promise.all([asked, press.up(e)]);
    if (over) {
      // The next press is already down, or the tool was put away.
      if (turn !== mine) return;
      // A click is the caret's (the canvas's own path); a drag over text
      // ends where it was let go.
      onText = null;
      overExistingText = false;
      if (e.maxDelta > CLICK_DRAG_THRESHOLD_PX) await extendRange(e);
      else anchor = null;
      return;
    }
    if (turn === mine) onText = null;
    // Null for a click: the caret's, never a frame.
    if (!sample || textIsDocument(editor.scope)) return;
    const bounds = drawnBox(sample, null);
    const [width, height] = sizeOf(bounds);
    if (height < MIN_TEXT_FRAME_PT || width < MIN_TEXT_FRAME_PT) return;
    await createAndEnter(editor, sample.pageId, bounds);
  };

  return {
    onActivate(p: PagedEditor) {
      paged = p;
    },
    onDeactivate(reason) {
      // Spring-load suspend keeps the in-flight drag so it resumes when
      // the override is released — same rule the shape tools follow.
      if (reason === "suspend") press.hide();
      else reset();
    },
    onPointerDown(e: CanvasPointerEvent) {
      reset();
      const at = pageOf(e);
      if (!paged || !at || !press.down(e)) return;
      // Ask whether a text frame is already here. Filter "text" because
      // dragging across a rectangle to make a text frame is legitimate —
      // only an existing TEXT frame is the case we decline.
      const { client, scope } = paged;
      const mine = turn;
      const extend = e.modifiers.shift;
      const held = paged.contentSelection.contentSelection;
      onText = (async () => {
        try {
          const hit = await pressHit(
            client,
            scope,
            at.pageId,
            at.pagePoint,
            "text",
          );
          if (!hit?.element) return false;
          if (turn !== mine) return true;
          overExistingText = true;
          press.cancel();
          const place = textPlaceOf(hit);
          if (place) {
            const from = selectionEnds(pressSelection(held, place, extend));
            anchor = { ...place, offset: from.anchor };
          }
          return true;
        } catch {
          // No answer — treat the canvas as empty. Refusing to create on
          // a failed hit-test would make the tool feel broken exactly
          // when the worker is already struggling.
          return false;
        }
      })();
    },
    onPointerMove(e: CanvasPointerEvent) {
      if (overExistingText) {
        if (onText && e.maxDelta > CLICK_DRAG_THRESHOLD_PX) void extendRange(e);
      } else if (!paged || !textIsDocument(paged.scope)) press.move(e);
    },
    onPointerUp(e: CanvasPointerEvent) {
      if (!paged || !onText) return;
      const done = release(paged, onText, e);
      // A key pressed now is for what the release selects or makes.
      void paged.scope.get(TEXT_TURNS).take(() => done);
      return done;
    },
    onKey(e: KeyboardEvent) {
      if (e.key === "Escape") reset();
      else press.key(e);
    },
  };
}
