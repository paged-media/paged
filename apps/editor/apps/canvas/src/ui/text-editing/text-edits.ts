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

// The edits the text editor makes: text put in at the caret or over a range,
// text taken out, the caret moved. Every offset is a UTF-8 byte of the text
// the selection is in, and every step from one place to the next is the
// engine's (engine ADR 1517).

import type {
  CanvasClient,
  ContentSelection,
  Mutation,
} from "@paged-media/client";
import {
  heldTypingStyle,
  mutateReported,
  selectionEnds,
  selectionFrom,
  textEnd,
  type TypingStyle,
} from "@paged-media/shell";

import { storyRangeOf } from "../../document/story-range";
import { rawClient } from "../typing-coalescer";
import type { CaretMove, deletionOf } from "./caret-keys";
import type { TypingRuns } from "./typing-runs";

type SetSelection = (s: ContentSelection | null) => void;

const utf8 = new TextEncoder();

/** The engine's offsets are UTF-8 bytes. */
export function byteLength(text: string): number {
  return utf8.encode(text).length;
}

/** What takes the place of `sel`: its deletion, when it is a range, and
 *  `ops`, as one write (one undo step). */
function replacing(sel: ContentSelection, ops: Mutation[]): Mutation {
  const all =
    sel.start === sel.end ? ops : [deletion(sel, sel.start, sel.end), ...ops];
  return all.length === 1
    ? all[0]!
    : ({ op: "batch", args: { ops: all } } as Mutation);
}

const deletion = (
  sel: ContentSelection,
  start: number,
  end: number,
): Mutation => ({
  op: "deleteRange",
  args: { storyId: sel.storyId, start, end, cell: sel.cell ?? undefined },
});

const insertion = (sel: ContentSelection, text: string): Mutation => ({
  op: "insertText",
  args: {
    storyId: sel.storyId,
    offset: sel.start,
    text,
    cell: sel.cell ?? undefined,
  },
});

const caretAt = (sel: ContentSelection, offset: number): ContentSelection => ({
  ...sel,
  start: offset,
  end: offset,
  affinity: false,
});

/** Insert `text` at the caret, or replace the range with it, and move
 *  the caret past it. A replace is one `batch`, so it undoes as one. */
export function insertAt(
  client: CanvasClient,
  sel: ContentSelection,
  text: string,
  setSel: SetSelection,
  runs?: TypingRuns,
): void | Promise<void> {
  const caret = sel.start + byteLength(text);
  // The undo step it joins; text given whole (a paste) is a step of its own.
  const coalesce = runs?.typed(sel, text, caret);
  const moveCaret = () => setSel(caretAt(sel, caret));
  // Finding PN-152 (ADR 236): formatting chosen at this caret goes on the
  // text typed there, in the insert's one undo step; in a table cell on the
  // cell's own text (09.21).
  const held = heldTypingStyle(rawClient(client), sel);
  if (held)
    return heldFormatOn(client, sel, text, held).then((formats) => {
      void mutateReported(
        client,
        replacing(sel, [insertion(sel, text), ...formats]),
        { coalesce },
      );
      moveCaret();
    });
  void mutateReported(client, replacing(sel, [insertion(sel, text)]), {
    coalesce,
  });
  moveCaret();
}

/** The writes that put the caret's held formatting on `text`, just inserted
 *  at `sel`. A property's range counts story characters (a content offset
 *  counts bytes and breaks): from the caret's character, one per character
 *  typed, none for a typed break. None without the story's text, or with no
 *  character typed. */
async function heldFormatOn(
  client: CanvasClient,
  sel: ContentSelection,
  text: string,
  held: TypingStyle,
): Promise<Mutation[]> {
  // Read after the inserts already sent (a key typed before this one may
  // not have its reply yet).
  const at = await storyRangeOf(client, caretAt(sel, sel.start), {
    fresh: true,
  });
  const typed = [...text].filter((c) => c !== "\n").length;
  if (!at || typed === 0) return [];
  const { story_id, start, cell } = at.id;
  const elementId = {
    kind: "storyRange" as const,
    id: { story_id, start, end: start + typed, ...(cell ? { cell } : {}) },
  };
  const formats = [...(held.formats ?? [])];
  if (held.characterStyle)
    formats.unshift({
      path: "appliedCharacterStyle",
      value: { type: "text", value: held.characterStyle },
    });
  return formats.map(({ path, value }) => ({
    op: "setElementProperty",
    args: { elementId, path, value },
  }));
}

/** Insert copied `text` with its `formatting` (engine ADR 1517), as one undo
 *  step. A document that does not let its text be formatted takes the plain
 *  text. */
export async function pasteAt(
  client: CanvasClient,
  sel: ContentSelection,
  { text, formatting }: { text: string; formatting: string | null },
  setSel: SetSelection,
  name: string,
): Promise<void> {
  const step = { coalesce: `paged.paste.${++pastes}`, label: name };
  const plain = insertion(sel, text);
  if (formatting) {
    const reply = await client.mutate(
      replacing(sel, [
        plain,
        {
          op: "formatInsertedText",
          args: {
            storyId: sel.storyId,
            offset: sel.start,
            formatting,
            cell: sel.cell ?? undefined,
          },
        },
      ]),
      step,
    );
    if (reply.kind === "mutationApplied") {
      setSel(caretAt(sel, sel.start + byteLength(text)));
      return;
    }
  }
  void mutateReported(client, replacing(sel, [plain]), step);
  setSel(caretAt(sel, sel.start + byteLength(text)));
}

let pastes = 0;

/** Take the range `sel` out as one undo step called `name`. */
export function cutRange(
  client: CanvasClient,
  sel: ContentSelection,
  setSel: SetSelection,
  name: string,
): void {
  void mutateReported(client, deletion(sel, sel.start, sel.end), {
    coalesce: `paged.cut.${++pastes}`,
    label: name,
  });
  setSel(caretAt(sel, sel.start));
}

/** Take the range, or from a caret the text up to one step `to`, and leave
 *  the caret where the text was. Nothing at the text's ends. */
export async function eraseAt(
  client: CanvasClient,
  sel: ContentSelection,
  to: NonNullable<ReturnType<typeof deletionOf>>,
  runs: TypingRuns,
  setSel: SetSelection,
  stillAt: () => boolean,
): Promise<void> {
  let { start, end } = sel;
  if (start === end) {
    const step = await client.caretNav(
      sel.storyId,
      start,
      to,
      sel.cell ?? null,
    );
    if (step === null || !stillAt()) return;
    start = Math.min(start, step);
    end = Math.max(end, step);
  }
  const forward = to === "nextCharacter" || to === "nextWord";
  const erase = (): Promise<unknown> =>
    mutateReported(client, deletion(sel, start, end), {
      coalesce: runs.erased(sel, start),
    });
  const caret = (at: number) => setSel(caretAt(sel, at));
  if (!forward) {
    void erase();
    caret(start);
    return;
  }
  if (sel.start !== sel.end) caret(start);
  // Editor ADR 300 — with Track Changes on (engine ADR 1040) the deleted
  // text stays in the story, struck through: the caret then steps PAST it,
  // as Word's does, so the next Delete takes the next character instead of
  // the struck one again.
  const stayed = await textStays(client, sel, erase);
  if (stayed) caret(end);
}

/** The selection after `move`: the caret there, or with `extend` the range
 *  from the end that stays. Null when nothing moves. */
export async function movedCaret(
  client: CanvasClient,
  sel: ContentSelection,
  move: CaretMove,
  extend: boolean,
): Promise<ContentSelection | null> {
  const ends = selectionEnds(sel);
  const range = sel.start !== sel.end;
  // A range left without Shift is left at its edge on that side.
  const from = extend ? ends.focus : move.back ? sel.start : sel.end;
  const at = (offset: number) =>
    extend ? selectionFrom(sel, ends.anchor, offset) : caretAt(sel, offset);
  const oneCharacter =
    move.to === "previousCharacter" || move.to === "nextCharacter";
  if (range && !extend && oneCharacter) return at(from);
  const cell = sel.cell ?? null;
  let offset: number | null;
  if (move.to === "lineStart" || move.to === "lineEnd") {
    const line = await client.lineBounds(sel.storyId, from, cell);
    offset = line && (move.to === "lineStart" ? line.lineStart : line.lineEnd);
  } else {
    offset = await client.caretNav(sel.storyId, from, move.to, cell);
  }
  if (offset !== null) return at(offset);
  return range && !extend ? at(from) : null;
}

/** Run a delete and answer whether the story kept its length: the text
 *  was marked deleted (Track Changes) instead of removed. False when the
 *  story cannot be measured. */
export async function textStays(
  client: CanvasClient,
  sel: ContentSelection,
  run: () => Promise<unknown>,
): Promise<boolean> {
  const before = await wholeStorySelection(client, sel);
  const reply = (await run()) as { kind?: string } | undefined;
  // A refused delete (past the story's end) changed nothing either.
  if (reply?.kind !== "mutationApplied") return false;
  const after = await wholeStorySelection(client, sel);
  return !!before && !!after && before.end === after.end;
}

/** The selection spanning the whole story (or cell) `sel` is in. */
export async function wholeStorySelection(
  client: CanvasClient,
  sel: ContentSelection,
): Promise<ContentSelection | null> {
  const end = await textEnd(client, sel);
  if (!end) return null;
  return { ...sel, start: 0, end, affinity: false };
}
