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

// Direct Layout 27.02 — a stale source draft, reconciled before it is saved.
//
// A draft in the Web source panel is begun from the frame's saved source
// (its base, draft-store.ts). While it stays unsaved the frame can change
// under it: the Properties panel writes the frame's overflow or one of its
// CSS variables, each a document edit of its own. Saving the draft as it
// stands would write the old values back over those edits. So a save
// merges three versions, field by field:
//
//   · what only the draft changed is the draft's;
//   · what only the frame changed since is the frame's (a CSS variable set
//     in Properties survives a draft that edited the rest of the CSS);
//   · what both changed, differently, is a CONFLICT: the panel asks which
//     to keep before it writes either version.
//
// Pure: the panel reads the three sources and writes the merged one.

import {
  scanCssVars,
  setCssVar,
  type WebFrameSource,
} from "../../../web-model/src";

/** What a conflict is about: one render option, or a whole lane. */
export type ConflictField =
  "overflow" | "media" | "viewportWidth" | "html" | "css" | "vars" | "flow";

export interface DraftConflict {
  field: ConflictField;
  /** The draft's value (for an option; a lane carries none). */
  draft?: string;
  /** The frame's saved value now. */
  frame?: string;
}

/** Which version wins a conflict: the draft's or the frame's. */
export type ConflictChoice = "draft" | "frame";

export interface Reconciled {
  /** The source to save: every conflict resolved by its choice (the
   *  draft's where none was given). */
  merged: WebFrameSource;
  /** What both changed differently since the draft began. */
  conflicts: DraftConflict[];
}

const json = (v: unknown) => JSON.stringify(v ?? null);
const eq = (a: unknown, b: unknown) => json(a) === json(b);

/** Three-way merge of one value: the merged value, or a conflict. */
function pick<T>(base: T, draft: T, frame: T): { value: T; conflict: boolean } {
  if (eq(draft, frame) || eq(frame, base))
    return { value: draft, conflict: false };
  if (eq(draft, base)) return { value: frame, conflict: false };
  return { value: draft, conflict: true };
}

/** The CSS with every custom property's value blanked: its structure. */
function skeleton(css: string): string {
  let out = "";
  let at = 0;
  for (const d of scanCssVars(css)) {
    out += css.slice(at, d.start) + "\u0000";
    at = d.end;
  }
  return out + css.slice(at);
}

/** Each declaration's value, keyed by where it is (its blocks, its name
 *  and its place among the same name's declarations there). */
function varValues(css: string): Map<string, string> {
  const out = new Map<string, string>();
  const seen = new Map<string, number>();
  for (const d of scanCssVars(css)) {
    const where = `${d.context.join(" > ")}|${d.name}`;
    const n = seen.get(where) ?? 0;
    seen.set(where, n + 1);
    out.set(`${where}|${n}`, d.value);
  }
  return out;
}

/** Splice `value` into the declaration `key` names (`varValues`). */
function setAt(css: string, key: string, value: string): string | null {
  const [context, name, nth] = key.split("|");
  let n = 0;
  for (const d of scanCssVars(css)) {
    if (d.context.join(" > ") !== context || d.name !== name) continue;
    if (n++ !== Number(nth)) continue;
    return css.slice(0, d.start) + value + css.slice(d.end);
  }
  // A declaration the other side never had: added the way Properties adds
  // one, when it sits at the top level.
  if (context !== ":root" || nth !== "0") return null;
  const out = setCssVar(css, name!, value);
  return "css" in out ? out.css : null;
}

/** The CSS lane merged at the level of its custom properties: one side's
 *  structure with the other side's changed values spliced in. Null when
 *  both changed the structure, or the same property differently. */
export function mergeCss(
  base: string,
  draft: string,
  frame: string,
): string | null {
  if (draft === frame || frame === base) return draft;
  if (draft === base) return frame;
  // The side whose structure is the base's contributes values only.
  let into: string;
  let from: string;
  if (skeleton(draft) === skeleton(base)) {
    into = frame;
    from = draft;
  } else if (skeleton(frame) === skeleton(base)) {
    into = draft;
    from = frame;
  } else return null;
  const was = varValues(base);
  const has = varValues(into);
  let css = into;
  for (const [key, value] of varValues(from)) {
    const before = was.get(key);
    if (before === value) continue;
    const mine = has.get(key);
    if (mine !== undefined && mine !== before && mine !== value) return null;
    const next = setAt(css, key, value);
    if (next === null) return null;
    css = next;
  }
  return css;
}

/** Merge the template variables key by key; null on a key both changed. */
function mergeVars(
  base: WebFrameSource["vars"],
  draft: WebFrameSource["vars"],
  frame: WebFrameSource["vars"],
): { value: WebFrameSource["vars"]; conflict: boolean } {
  const whole = pick(base, draft, frame);
  if (!whole.conflict) return whole;
  const b = base ?? {};
  const d = draft ?? {};
  const f = frame ?? {};
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(d), ...Object.keys(f)])) {
    const one = pick(b[k], d[k], f[k]);
    if (one.conflict) return { value: draft, conflict: true };
    if (one.value !== undefined) out[k] = one.value;
  }
  return {
    value: out as WebFrameSource["vars"],
    conflict: false,
  };
}

/** Reconcile the draft against the frame's saved source now, from the
 *  source the draft was begun from. `choices` settles conflicts. */
export function reconcileDraft(
  base: WebFrameSource,
  draft: WebFrameSource,
  frame: WebFrameSource,
  choices: Partial<Record<ConflictField, ConflictChoice>> = {},
): Reconciled {
  const conflicts: DraftConflict[] = [];
  const settle = <T>(
    field: ConflictField,
    one: { value: T; conflict: boolean },
    frameValue: T,
    shown?: (v: T) => string | undefined,
  ): T => {
    if (!one.conflict) return one.value;
    conflicts.push({
      field,
      ...(shown ? { draft: shown(one.value), frame: shown(frameValue) } : {}),
    });
    return choices[field] === "frame" ? frameValue : one.value;
  };
  const text = (v: unknown) => (v === undefined ? undefined : String(v));

  const options = { ...draft.options };
  options.overflow = settle(
    "overflow",
    pick(base.options.overflow, draft.options.overflow, frame.options.overflow),
    frame.options.overflow,
    text,
  );
  options.media = settle(
    "media",
    pick(base.options.media, draft.options.media, frame.options.media),
    frame.options.media,
    text,
  );
  const width = settle(
    "viewportWidth",
    pick(
      base.options.viewportWidth,
      draft.options.viewportWidth,
      frame.options.viewportWidth,
    ),
    frame.options.viewportWidth,
    text,
  );
  if (width === undefined) delete options.viewportWidth;
  else options.viewportWidth = width;

  const html = settle(
    "html",
    pick(base.html, draft.html, frame.html),
    frame.html,
  );
  const merged = mergeCss(base.css, draft.css, frame.css);
  const css = settle(
    "css",
    merged === null
      ? { value: draft.css, conflict: true }
      : { value: merged, conflict: false },
    frame.css,
  );
  const vars = settle(
    "vars",
    mergeVars(base.vars, draft.vars, frame.vars),
    frame.vars,
  );
  const flow = settle(
    "flow",
    pick(base.flow, draft.flow, frame.flow),
    frame.flow,
  );

  return {
    merged: {
      html,
      css,
      options,
      ...(vars !== undefined ? { vars } : {}),
      ...(flow !== undefined ? { flow } : {}),
    },
    conflicts,
  };
}
