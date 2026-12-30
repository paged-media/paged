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

// Editor ADR 1241 — the assistant's checks: Inspect and Propose without a
// model, on this device. The engine makes them (its `design` preflight
// profile, engine ADR 1533, which `paged preflight --profile design` runs);
// here its findings become the changes a person approves, in the editor's
// words. The same document gives the same proposal.
//
//   smallText      text smaller than a size (optionally only paragraphs
//                  whose style's name contains a word, "Caption"): raise it
//                  to that size — the strategy's "captions smaller than
//                  8 pt" example;
//   contrast       text too faint on its frame's fill: Black or Paper,
//                  whichever reads better;
//   altText        a placed image without alternative text: the user writes
//                  it (the item needs a value), the frame's `itemAltText`;
//   sizeOverrides  consistency: text whose size overrides its paragraph
//                  style's: clear the override, so the style governs.

import type { ShellObjectsSurface } from "../catalog/object-model-types";
import type { DesignSpec, EngineFinding } from "../lib/engine-preflight";
import type { ChangeItem } from "./change-set";

/** What the checks and Claude read through. */
export interface InspectDoors {
  objects: Pick<ShellObjectsSurface, "query" | "get">;
  /** The engine's findings on the document's design. */
  designFindings(spec: DesignSpec): Promise<EngineFinding[]>;
  /** The text frames a story flows through (their addresses). */
  framesOf(storyId: string): Promise<string[]>;
}

/** Which objects a check looks at: the whole document, or the selection's
 *  frames (and the stories that flow through them). */
export interface CheckScope {
  frames: readonly string[] | null;
}

export type CheckId = "smallText" | "contrast" | "altText" | "sizeOverrides";

/** The checks in the order they are listed, with the engine's rule. */
const RULES: Record<CheckId, string> = {
  smallText: "design.smallText",
  contrast: "design.contrast",
  altText: "design.altText",
  sizeOverrides: "design.sizeOverride",
};

export const CHECK_IDS = Object.keys(RULES) as readonly CheckId[];

export interface CheckParams {
  /** smallText: the smallest size allowed (pt). */
  minSize?: number;
  /** smallText: only paragraphs whose style name contains this. */
  styleContains?: string;
}

/** The words the checks put into their items (the caller's locale). */
export interface CheckWords {
  smaller(size: number, min: number): string;
  contrast(ratio: number, need: number): string;
  noAltText(): string;
  overrides(size: number, style: number, name: string): string;
  image(address: string): string;
}

type Read = Awaited<ReturnType<ShellObjectsSurface["get"]>>;

/** A read's plain value: a number for a length or a number, the string for
 *  a ref or a text, `mixed`, or null. */
export function plain(v: Read): unknown {
  if (v.kind === "mixed") return "mixed";
  if (v.kind !== "value") return null;
  const value = v.value as unknown;
  if (value && typeof value === "object" && "value" in (value as object))
    return (value as { value: unknown }).value;
  return value;
}

/** A story's characters as a story range counts them (engine ADR 1390): its
 *  `text` without the "\n" between paragraphs. */
export function storyCharacters(text: string): string[] {
  return [...text].filter((c) => c !== "\n");
}

/** What one finding proposes: the change its `detail` names. */
function changeOf(
  id: CheckId,
  f: EngineFinding,
  words: CheckWords,
): ChangeItem | null {
  const d = f.detail;
  const address = d?.["address"];
  const path = d?.["path"];
  if (!d || typeof address !== "string" || typeof path !== "string")
    return null;
  const n = (key: string) => Number(d[key]);
  const reason = {
    smallText: () => words.smaller(n("before"), n("min")),
    contrast: () => words.contrast(n("ratio"), n("need")),
    altText: () => words.noAltText(),
    sizeOverrides: () =>
      words.overrides(
        n("before"),
        n("styleSize"),
        String(d["style"]).replace(/^ParagraphStyle\//, ""),
      ),
  }[id]();
  const needsValue = !("after" in d);
  return {
    id: `chg_${address}|${path}|${id}`,
    address,
    path,
    subject: needsValue
      ? words.image((f.subject ?? address).split(/[\\/]/).pop()!)
      : (f.subject ?? ""),
    before: d["before"] ?? null,
    after: needsValue ? "" : d["after"],
    reason,
    rule: id,
    ...(needsValue ? { needsValue } : {}),
  };
}

/** Run the checks `ids` over `scope`: their proposals, in check order. */
export async function runChecks(
  ids: readonly CheckId[],
  doors: InspectDoors,
  scope: CheckScope,
  params: CheckParams,
  words: CheckWords,
): Promise<ChangeItem[]> {
  const found = await doors.designFindings({
    ...(params.minSize ? { minTextPt: params.minSize } : {}),
    ...(params.styleContains?.trim()
      ? { styleContains: params.styleContains }
      : {}),
  });
  const frames = scope.frames ? new Set(scope.frames) : null;
  const stories = new Map<string, boolean>();
  const inScope = async (f: EngineFinding): Promise<boolean> => {
    if (!frames) return true;
    if (!f.story) return f.item !== undefined && frames.has(f.item);
    let known = stories.get(f.story);
    if (known === undefined) {
      const through = await doors.framesOf(f.story).catch(() => []);
      known = through.some((frame) => frames.has(frame));
      stories.set(f.story, known);
    }
    return known;
  };
  const out: ChangeItem[] = [];
  for (const id of ids)
    for (const f of found) {
      if (f.rule !== RULES[id]) continue;
      const change = changeOf(id, f, words);
      if (change && (await inScope(f))) out.push(change);
    }
  return out;
}
