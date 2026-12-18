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

// Editor ADR 303 — Find & Replace, the pure half: the options a user sets
// as the engine's `FindSpec` (engine ADR 1021), where Find Next goes from
// the selection, a replacement's text for ONE hit (Word's `^p` `^t` `^l`
// `^&` `^^` and the groups), and a hit's context split around the match
// for the results list. No React, no client: the dialog, the results
// panel and the commands share it, and the unit tests read it directly.

import type {
  FindHit,
  FindMode,
  FindSpec,
  Mutation,
} from "@paged-media/client";

/** What the user set in the dialog or the results panel. */
export interface FindOptions {
  find: string;
  replace: string;
  matchCase: boolean;
  wholeWord: boolean;
  /** Word's "Use wildcards", or a regular expression (InDesign's GREP). */
  mode: FindMode;
  /** Find by style: only paragraphs of this paragraph style. */
  paragraphStyle: string | null;
  /** Find by style: only runs of this character style. */
  characterStyle: string | null;
  /** Replace with style. */
  replaceParagraphStyle: string | null;
  replaceCharacterStyle: string | null;
  /** Where the search looks (the brief's 17.06): the whole publication,
   *  the caret's story (InDesign's "Story"), or the text range that was
   *  selected when Selection was chosen (`scopeRange`). */
  scope: FindScope;
  /** The range a Selection scope searches, kept from when it was chosen:
   *  going to a hit moves the selection, the scope stays. */
  scopeRange: CaretRange | null;
}

export type FindScope = "publication" | "story" | "selection";

export const DEFAULT_FIND_OPTIONS: FindOptions = {
  find: "",
  replace: "",
  matchCase: false,
  wholeWord: false,
  mode: "literal",
  paragraphStyle: null,
  characterStyle: null,
  replaceParagraphStyle: null,
  replaceCharacterStyle: null,
  scope: "publication",
  scopeRange: null,
};

/** Word's special characters, in the order the Special menu lists them.
 *  `findOnly` ones cannot be put in by a replace (a page break is a
 *  paragraph attribute, not text). */
export const SPECIALS: ReadonlyArray<{
  code: string;
  name:
    | "paragraph"
    | "tab"
    | "lineBreak"
    | "pageBreak"
    | "anyCharacter"
    | "anyDigit"
    | "anyLetter"
    | "foundText";
  findOnly?: boolean;
  replaceOnly?: boolean;
}> = [
  { code: "^p", name: "paragraph" },
  { code: "^t", name: "tab" },
  { code: "^l", name: "lineBreak" },
  { code: "^m", name: "pageBreak", findOnly: true },
  { code: "^?", name: "anyCharacter", findOnly: true },
  { code: "^#", name: "anyDigit", findOnly: true },
  { code: "^$", name: "anyLetter", findOnly: true },
  { code: "^&", name: "foundText", replaceOnly: true },
];

/** The engine's `FindSpec` for `options`: `storyId` when searching the
 *  caret's story (`storyId`, the caret's), `storyId` and `range` when
 *  searching the kept selection. Absent fields stay absent so the wire
 *  defaults apply. A scope that has nothing to search (no caret, no kept
 *  range) is null: the caller says so rather than search the publication.
 */
export function findSpecOf(
  options: FindOptions,
  storyId: string | null = null,
): FindSpec | null {
  const spec: FindSpec = { find: options.find };
  if (options.mode !== "literal") spec.mode = options.mode;
  if (options.matchCase) spec.matchCase = true;
  if (options.wholeWord) spec.wholeWord = true;
  if (options.paragraphStyle) spec.paragraphStyle = options.paragraphStyle;
  if (options.characterStyle) spec.characterStyle = options.characterStyle;
  if (options.scope === "story") {
    if (!storyId) return null;
    spec.storyId = storyId;
  } else if (options.scope === "selection") {
    const r = options.scopeRange;
    if (!r || r.end <= r.start) return null;
    spec.storyId = r.storyId;
    spec.range = [r.start, r.end];
  }
  return spec;
}

/** A selection-like range (content offsets). */
export interface CaretRange {
  storyId: string;
  start: number;
  end: number;
}

/** Whether `sel` is exactly `hit`. */
export function isHit(sel: CaretRange | null, hit: FindHit): boolean {
  return (
    !!sel &&
    sel.storyId === hit.storyId &&
    sel.start === hit.start &&
    sel.end === hit.end
  );
}

/**
 * The hit Find Next goes to from `sel`: the first in `sel`'s story that
 * starts at or after its end, else the first hit of the stories after it
 * (hits come in document story order), wrapping to the first hit. `-1`
 * without hits. `backwards` is Find Previous.
 */
export function nextHitIndex(
  hits: readonly FindHit[],
  sel: CaretRange | null,
  backwards = false,
): number {
  if (hits.length === 0) return -1;
  if (!sel) return backwards ? hits.length - 1 : 0;
  const order: string[] = [];
  for (const h of hits) if (!order.includes(h.storyId)) order.push(h.storyId);
  const storyRank = (id: string) => {
    const i = order.indexOf(id);
    return i < 0 ? -1 : i;
  };
  const own = storyRank(sel.storyId);
  if (!backwards) {
    const i = hits.findIndex((h) =>
      h.storyId === sel.storyId
        ? h.start >= sel.end && !(h.start === sel.start && h.end === sel.end)
        : own >= 0 && storyRank(h.storyId) > own,
    );
    return i < 0 ? 0 : i;
  }
  for (let i = hits.length - 1; i >= 0; i--) {
    const h = hits[i]!;
    if (
      h.storyId === sel.storyId
        ? h.end <= sel.start && !isHit(sel, h)
        : own >= 0 && storyRank(h.storyId) < own
    ) {
      return i;
    }
  }
  return hits.length - 1;
}

/**
 * The text one hit is replaced with, as the engine's replace-all spells
 * it (engine ADR 1021): `^p` paragraph, `^t` tab, `^l` line break, `^&`
 * the found text, `^^` a caret; `$1`… (regex) or `\1`… (wildcards) a
 * group of the hit. `null` for `^m`, which a replace cannot put in.
 */
export function replacementFor(
  replace: string,
  hit: Pick<FindHit, "text" | "groups">,
  mode: FindMode,
): string | null {
  let out = "";
  for (let i = 0; i < replace.length; i++) {
    const c = replace[i]!;
    const next = replace[i + 1];
    if (c === "^" && next !== undefined) {
      i++;
      if (next === "p") out += "\n";
      else if (next === "t") out += "\t";
      else if (next === "l") out += "\u2028";
      else if (next === "&") out += hit.text;
      else if (next === "^") out += "^";
      else if (next === "m") return null;
      else out += c + next;
      continue;
    }
    const groupLead =
      mode === "regex" ? "$" : mode === "wildcards" ? "\\" : null;
    if (
      groupLead &&
      c === groupLead &&
      next !== undefined &&
      /[0-9]/.test(next)
    ) {
      i++;
      const g = hit.groups?.[Number(next) - 1];
      out += g ?? "";
      continue;
    }
    out += c;
  }
  return out;
}

const utf8 = new TextEncoder();
const utf8Decode = new TextDecoder();

/** A hit's context as before / match / after, for the results list
 *  (`contextOffset` counts UTF-8 bytes). Paragraph and line breaks in the
 *  context show as spaces. */
export function contextParts(
  hit: Pick<FindHit, "context" | "contextOffset" | "text">,
): {
  before: string;
  match: string;
  after: string;
} {
  const bytes = utf8.encode(hit.context);
  const at = Math.max(0, Math.min(bytes.length, hit.contextOffset));
  const before = utf8Decode.decode(bytes.slice(0, at));
  const rest = hit.context.slice(before.length);
  const match = rest.startsWith(hit.text)
    ? hit.text
    : rest.slice(0, hit.text.length);
  const flat = (s: string) =>
    s.replace(/[\n\u2028]/g, " ").replaceAll("\f", " ");
  return {
    before: flat(before),
    match: flat(match),
    after: flat(rest.slice(match.length)),
  };
}

/** The UTF-8 length of `s` (a replacement's length in caret offsets; one
 *  `\n` is one offset, as a paragraph break is). */
export function byteLength(s: string): number {
  return utf8.encode(s).length;
}

// ------------------------------------------------- eligibility (17.06)

/** Why a change passes a hit by (engine ADR 1390): its frame or layer is
 *  locked or hidden, its frame is on a master page, or it is past the
 *  laid-out end of an overset story. */
export type SkipReason = NonNullable<FindHit["skip"]>;

export const SKIP_REASONS: readonly SkipReason[] = [
  "locked",
  "hidden",
  "parent",
  "overset",
];

/** A change takes this hit. */
export function isEligible(hit: Pick<FindHit, "skip">): boolean {
  return !hit.skip;
}

/** How many hits a change takes, and how many it passes by, per reason. */
export function eligibility(
  hits: readonly Pick<FindHit, "skip">[],
): { editable: number } & Record<SkipReason, number> {
  const out = { editable: 0, locked: 0, hidden: 0, parent: 0, overset: 0 };
  for (const h of hits) {
    if (h.skip) out[h.skip] += 1;
    else out.editable += 1;
  }
  return out;
}

/** The ops that replace ONE hit: delete it, put the replacement in, and the
 *  replace-with styles over it. `text` is the replacement as it resolves
 *  (`replacementFor`). */
export function replaceOps(
  hit: FindHit,
  text: string,
  options: Pick<FindOptions, "replaceParagraphStyle" | "replaceCharacterStyle">,
): Mutation[] {
  const ops: Mutation[] = [
    {
      op: "deleteRange",
      args: { storyId: hit.storyId, start: hit.start, end: hit.end },
    },
  ];
  if (text) {
    ops.push({
      op: "insertText",
      args: { storyId: hit.storyId, offset: hit.start, text },
    });
  }
  for (const [style, scope] of [
    [options.replaceParagraphStyle, "paragraph"],
    [options.replaceCharacterStyle, "character"],
  ] as const) {
    if (style && text) {
      ops.push({
        op: "applyStyle",
        args: {
          storyId: hit.storyId,
          start: hit.charStart,
          end: hit.charStart + [...text].length,
          style,
          scope,
        },
      });
    }
  }
  return ops;
}

/**
 * Replace every eligible hit and none other, as one batch (one undo step):
 * each story's hits from its end backwards, so a replacement never moves
 * the offsets of a hit still to come. Null when a replacement cannot be
 * put into text (`^m`) or nothing is eligible.
 */
export function replaceEligibleOps(
  hits: readonly FindHit[],
  options: Pick<
    FindOptions,
    "replace" | "mode" | "replaceParagraphStyle" | "replaceCharacterStyle"
  >,
): Mutation[] | null {
  const take = hits
    .filter(isEligible)
    .slice()
    .sort((a, b) =>
      a.storyId === b.storyId
        ? b.start - a.start
        : a.storyId.localeCompare(b.storyId),
    );
  if (take.length === 0) return null;
  const ops: Mutation[] = [];
  for (const hit of take) {
    const text = replacementFor(options.replace, hit, options.mode);
    if (text === null) return null;
    ops.push(...replaceOps(hit, text, options));
  }
  return ops;
}

/** One page's hits, for the results list. */
export interface HitGroup {
  /** The page; null for hits on no page (overset, or a story with no
   *  frame on a page). */
  pageId: string | null;
  /** 1-based position of the page in the document; null without one. */
  position: number | null;
  /** The hits' indices in the store's list (story order). */
  hits: number[];
}

/** The hits by page, in page order; hits on no page last. */
export function groupByPage(
  hits: readonly Pick<FindHit, "pageId">[],
  pageIds: readonly string[],
): HitGroup[] {
  const groups = new Map<string | null, HitGroup>();
  hits.forEach((h, i) => {
    const pageId = h.pageId ?? null;
    const at = pageId === null ? -1 : pageIds.indexOf(pageId);
    const key = at < 0 ? null : pageId;
    let g = groups.get(key);
    if (!g) {
      g = { pageId: key, position: at < 0 ? null : at + 1, hits: [] };
      groups.set(key, g);
    }
    g.hits.push(i);
  });
  return [...groups.values()].sort(
    (a, b) => (a.position ?? Infinity) - (b.position ?? Infinity),
  );
}

/**
 * The hit that stands for `anchor` after the hits were read again: the
 * same range, else the same text in the same paragraph of the same story,
 * else -1. Keeps the current match through edits elsewhere and an undo.
 */
export function anchoredIndex(
  hits: readonly FindHit[],
  anchor: (CaretRange & { paragraph?: number; text?: string }) | null,
): number {
  if (!anchor) return -1;
  const exact = hits.findIndex((h) => isHit(anchor, h));
  if (exact >= 0) return exact;
  if (anchor.paragraph === undefined) return -1;
  return hits.findIndex(
    (h) =>
      h.storyId === anchor.storyId &&
      h.paragraph === anchor.paragraph &&
      h.text === anchor.text,
  );
}

/** A page number the Go To field accepts: 1-based, within `pageCount`. */
export function pageIndexOf(input: string, pageCount: number): number | null {
  const n = Number(input.trim());
  if (!Number.isInteger(n) || n < 1 || n > pageCount) return null;
  return n - 1;
}

// --------------------------------------------------------- go to a page

/** A page as Go to page reads it (`collection("pages")`). */
export interface GoToPageRow {
  selfId: string;
  /** 1-based position in the document. */
  index: number;
  /** The printed label (folio): "iv", "A-2", "3". */
  name?: string;
}

/** A numbering section as Go to page reads it (`collection("sections")`). */
export interface GoToSectionRow {
  prefix: string;
  labelStyle: string;
  startPageIndex?: number | null;
}

/** One page Go to page can go to. */
export interface GoToMatch {
  pageId: string;
  /** 1-based position in the document. */
  position: number;
  /** The printed label; the position when the page has none. */
  label: string;
  /** The page's section and its place (1-based) among the sections, the
   *  document's start counted as the first when no named section starts
   *  there; null when the document names no sections. */
  section: { order: number; prefix: string; labelStyle: string } | null;
}

/**
 * The pages `input` names (Direct Layout 13.06). A printed label is read
 * first and may name several pages, one per section that numbers from the
 * same start; "+N" (InDesign's absolute number) and a number no page is
 * labelled with name the page at that position. Nothing when the input
 * names no page.
 */
export function goToMatches(
  input: string,
  pages: readonly GoToPageRow[],
  sections: readonly GoToSectionRow[],
): GoToMatch[] {
  const token = input.trim();
  if (token === "") return [];
  // The pages before the first section the document names are numbered
  // by the document's own start: the first section, when there are any.
  const placed = sections
    .filter((s) => typeof s.startPageIndex === "number")
    .sort((a, b) => a.startPageIndex! - b.startPageIndex!);
  const implicit =
    placed.length > 0 && placed[0]!.startPageIndex! > 0
      ? [{ prefix: "", labelStyle: "arabic", startPageIndex: 0 }]
      : [];
  const starts = [...implicit, ...placed].map((s, i) => ({
    ...s,
    order: i + 1,
  }));
  const sectionOf = (position: number): GoToMatch["section"] => {
    let found: (typeof starts)[number] | null = null;
    for (const s of starts) if (s.startPageIndex! <= position - 1) found = s;
    return found
      ? {
          order: found.order,
          prefix: found.prefix,
          labelStyle: found.labelStyle,
        }
      : null;
  };
  const match = (p: GoToPageRow): GoToMatch => ({
    pageId: p.selfId,
    position: p.index,
    label: p.name ?? String(p.index),
    section: sectionOf(p.index),
  });
  const absolute = /^\+\d+$/.test(token);
  if (!absolute) {
    const exact = pages.filter((p) => p.name === token);
    const named = exact.length
      ? exact
      : pages.filter((p) => p.name?.toLowerCase() === token.toLowerCase());
    if (named.length) return named.map(match);
  }
  const at = pageIndexOf(token.replace(/^\+/, ""), pages.length);
  const page = at === null ? undefined : pages.find((p) => p.index === at + 1);
  return page ? [match(page)] : [];
}
