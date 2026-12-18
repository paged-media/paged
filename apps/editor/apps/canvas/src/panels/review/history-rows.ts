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

// The History panel's rows (Direct Layout 22.07): the engine's undo
// timeline as a reader scans it. Each step says what it did, the story it
// edited, the text it touched and the page it is on (the undo entries of
// engine ADR 1394); consecutive typing in one story is one burst row that
// opens into its single steps; the rows fall under the day they were
// written. Pure: the panel hands in the log and the names it read.

import type { UndoLog, UndoLogEntryWire } from "@paged-media/client";

/** Edits that make up a typing burst, by their engine key. */
const TYPING_KEYS = new Set(["insertText", "deleteRange"]);
/** Two typing steps further apart than this are two bursts. */
export const BURST_GAP_MS = 2 * 60 * 1000;
/** The longest text a burst row quotes. */
const QUOTE_CHARS = 40;

/** Where a row returns the document to. */
export type HistoryTarget =
  | { side: "origin" }
  | { side: "undo"; index: number }
  | { side: "redo"; index: number };

export interface HistoryDay {
  kind: "day";
  key: string;
  label: string;
}

export interface HistoryStep {
  kind: "step";
  key: string;
  /** The state the row stands for: right after its (last) step. */
  target: HistoryTarget;
  /** The engine sequence number of the row's (last) step. */
  seq?: number;
  text: string;
  /** Story, text and page, joined for the second line. */
  detail: string;
  state: "done" | "current" | "undone";
  pageId: string | null;
  /** How many undo steps the row folds (1, or a burst's count). */
  steps: number;
  /** A typing burst: its id and whether it is open. */
  burst?: { id: string; open: boolean };
  /** A single step shown inside an open burst. */
  inBurst?: boolean;
  origin?: boolean;
  disabled?: boolean;
}

export type HistoryRow = HistoryDay | HistoryStep;

/** What the rows say, in the panel's words. */
export interface HistoryWords {
  /** A step's translated name. */
  stepText(step: UndoLogEntryWire): string;
  /** `Type “…”`, a burst's name. */
  typed(text: string): string;
  /** A burst without typed text (only deletions). */
  deleted(): string;
  /** `4 edits`. */
  edits(count: number): string;
  /** `p. 6`. */
  page(folio: string): string;
  /** `Today`, `Yesterday` or the date. */
  day(at: number): string;
  /** The origin row: as opened, or older steps dropped. */
  origin(reachable: boolean): string;
}

/** Names the panel read for the rows. */
export interface HistoryNames {
  story(storyId: string): string | null;
  folio(pageId: string): string | null;
}

interface Placed {
  entry: UndoLogEntryWire;
  target: HistoryTarget;
  state: HistoryStep["state"];
}

/** `text` cut to `max` characters with an ellipsis. */
export function clip(text: string, max = QUOTE_CHARS): string {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : text;
}

/** The second line of one step or burst. */
function detailOf(
  last: UndoLogEntryWire,
  quote: string | null,
  count: number,
  names: HistoryNames,
  words: HistoryWords,
): string {
  const parts: string[] = [];
  if (count > 1) parts.push(words.edits(count));
  if (quote) parts.push(`“${quote}”`);
  const story = last.storyId ? names.story(last.storyId) : null;
  if (story && story !== quote) parts.push(story);
  const folio = last.pageId ? names.folio(last.pageId) : null;
  if (folio) parts.push(words.page(folio));
  return parts.join(" · ");
}

/** Bursts of typing: runs of consecutive typing steps in one story, on
 *  one side of the current step, no further apart than the gap. */
function groups(placed: readonly Placed[]): Placed[][] {
  const out: Placed[][] = [];
  for (const p of placed) {
    const prev = out.at(-1);
    const last = prev?.at(-1);
    const joins =
      last !== undefined &&
      TYPING_KEYS.has(p.entry.key ?? "") &&
      TYPING_KEYS.has(last.entry.key ?? "") &&
      p.entry.storyId !== undefined &&
      p.entry.storyId === last.entry.storyId &&
      p.target.side === last.target.side &&
      (p.entry.at === undefined ||
        last.entry.at === undefined ||
        Math.abs(p.entry.at - last.entry.at) <= BURST_GAP_MS);
    if (joins) prev!.push(p);
    else out.push([p]);
  }
  return out;
}

/** What a burst typed, from its steps' snippets. The engine trims a
 *  snippet's whitespace (a typed space has none): keys typed one by one
 *  join as they were typed, a space where a step typed only whitespace;
 *  longer inserts are words apart. */
export function typedText(entries: readonly UndoLogEntryWire[]): string {
  let typed = "";
  let prevSingle = false;
  for (const e of entries) {
    if (e.key !== "insertText") continue;
    const s = e.snippet;
    if (s === undefined) {
      typed += " ";
      prevSingle = true;
      continue;
    }
    const single = [...s].length === 1;
    if (typed && !(single && prevSingle) && !typed.endsWith(" ")) typed += " ";
    typed += s;
    prevSingle = single;
  }
  return typed.replace(/\s+/g, " ").trim();
}

const dayKey = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/**
 * The timeline's rows: the origin, then the steps oldest first under
 * their day, each burst folded unless `open` names it. With a `query` the
 * bursts are flat and only the steps whose words match are kept.
 */
export function historyRows(
  log: UndoLog,
  names: HistoryNames,
  words: HistoryWords,
  open: ReadonlySet<string>,
  query = "",
): HistoryRow[] {
  const needle = query.trim().toLowerCase();
  const placed: Placed[] = [
    ...log.undo.map((entry, index): Placed => ({
      entry,
      target: { side: "undo", index },
      state: index === log.undo.length - 1 ? "current" : "done",
    })),
    ...log.redo.map((entry, index): Placed => ({
      entry,
      target: { side: "redo", index },
      state: "undone",
    })),
  ];
  const listedAll = log.undo.length === log.undoLen;
  const originReachable = listedAll && log.evicted === 0;
  const atOrigin = log.undo.length === 0;
  const rows: HistoryRow[] = [];
  if (!needle)
    rows.push({
      kind: "step",
      key: "origin",
      origin: true,
      target: { side: "origin" },
      text: words.origin(originReachable),
      detail: "",
      state: atOrigin ? "current" : "done",
      pageId: null,
      steps: 0,
      disabled: !originReachable,
    });

  let day: string | null = null;
  const dayRow = (at: number | undefined) => {
    if (at === undefined) return;
    const key = dayKey(at);
    if (key === day) return;
    day = key;
    rows.push({ kind: "day", key: `day:${key}`, label: words.day(at) });
  };

  const single = (p: Placed, inBurst: boolean): HistoryStep => {
    const quote = p.entry.snippet ? clip(p.entry.snippet) : null;
    return {
      kind: "step",
      key: `s${p.entry.appliedSeq}`,
      seq: p.entry.appliedSeq,
      target: p.target,
      text: words.stepText(p.entry),
      detail: detailOf(p.entry, quote, 1, names, words),
      state: p.state,
      pageId: p.entry.pageId ?? null,
      steps: 1,
      inBurst: inBurst || undefined,
    };
  };

  const matches = (r: HistoryStep) =>
    `${r.text} ${r.detail}`.toLowerCase().includes(needle);

  for (const group of needle ? placed.map((p) => [p]) : groups(placed)) {
    const first = group[0]!;
    const last = group.at(-1)!;
    if (group.length === 1) {
      const row = single(first, false);
      if (needle && !matches(row)) continue;
      dayRow(first.entry.at);
      rows.push(row);
      continue;
    }
    dayRow(first.entry.at);
    const id = `b${first.entry.appliedSeq}`;
    const isOpen = open.has(id);
    const typed = typedText(group.map((p) => p.entry));
    rows.push({
      kind: "step",
      key: id,
      seq: last.entry.appliedSeq,
      target: last.target,
      text: typed ? words.typed(clip(typed)) : words.deleted(),
      detail: detailOf(last.entry, null, group.length, names, words),
      state: group.some((p) => p.state === "current") ? "current" : last.state,
      pageId: last.entry.pageId ?? null,
      steps: isOpen ? 0 : group.length,
      burst: { id, open: isOpen },
    });
    if (isOpen) for (const p of group) rows.push(single(p, true));
  }
  return rows;
}

/** How the document moves when `selected` is confirmed: the steps undone
 *  (back) or redone (forward), counted over the rows between it and the
 *  current one. */
export function laterSteps(
  rows: readonly HistoryRow[],
  selectedKey: string,
): { direction: "back" | "forward"; count: number; keys: Set<string> } | null {
  const steps = rows.filter((r): r is HistoryStep => r.kind === "step");
  const at = steps.findIndex((r) => r.key === selectedKey);
  // The current row: the last one marked current (an open burst's header
  // and its last step both are).
  let now = -1;
  steps.forEach((r, i) => {
    if (r.state === "current") now = i;
  });
  if (at < 0 || now < 0 || at === now) return null;
  const keys = new Set<string>();
  let count = 0;
  const [from, to] = at < now ? [at + 1, now] : [now + 1, at];
  for (let i = from; i <= to; i++) {
    const r = steps[i]!;
    // An open burst's header counts none: its steps are the rows below.
    keys.add(r.key);
    count += r.steps;
  }
  return { direction: at < now ? "back" : "forward", count, keys };
}
