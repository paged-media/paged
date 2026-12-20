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

// What a layout variant shares with main and what is its own (editor ADR
// 1235; Direct Layout 18.10): the styles and pictures main changed since
// the variant was made and the variant did not, which an explicit "apply"
// carries over, and what the variant decided itself (its crops, its
// pictures, its style properties, its frames and words), which it keeps.

import type {
  CanvasClient,
  ElementId,
  LinkSummary,
  Mutation,
  PropertyEntry,
  WorkerToMain,
} from "@paged-media/client";

import { diffStates, type StateFacts } from "../compare/diff";
import { hostElement } from "../issues/publication-issues";

/** One style as an engine reports it. */
export interface StyleFacts {
  collection: "paragraph" | "character";
  name: string;
  /** Its properties, by path, as JSON (for comparison). */
  entries: Map<string, string>;
  /** Its properties as the engine wrote them (for applying). */
  raw: PropertyEntry[];
}

/** What shared changes are read from: styles and placed pictures. */
export interface SharedFacts {
  styles: Map<string, StyleFacts>;
  /** Placed pictures by their frame: the link, and the frame's id. */
  links: Map<string, { uri: string; element: ElementId | null }>;
}

/** Read `client`'s styles and pictures. Reads only. */
export async function readSharedFacts(
  client: Pick<CanvasClient, "collection" | "send">,
): Promise<SharedFacts> {
  const facts: SharedFacts = { styles: new Map(), links: new Map() };
  for (const [name, collection] of [
    ["paragraphStyles", "paragraph"],
    ["characterStyles", "character"],
  ] as const) {
    for (const s of await client.collection<{ selfId: string; name: string }>(
      name,
    )) {
      const reply: WorkerToMain = await client.send({
        kind: "requestStyleProperties",
        payload: { collection, styleId: s.selfId },
      });
      if (reply.kind !== "styleProperties" || !reply.payload.result) continue;
      const raw = reply.payload.result.entries;
      facts.styles.set(s.selfId, {
        collection,
        name: s.name,
        entries: new Map(raw.map((e) => [e.path, JSON.stringify(e.value)])),
        raw,
      });
    }
  }
  for (const l of await client.collection<LinkSummary>("links"))
    facts.links.set(l.hostSelfId, { uri: l.uri, element: hostElement(l) });
  return facts;
}

/** A style main changed, as a plan applies it. */
export interface SharedStyle {
  styleId: string;
  name: string;
  collection: "paragraph" | "character";
  /** The changed properties, main's values. */
  entries: PropertyEntry[];
  /** What each was when the variant was made (which the variant still
   *  has), by path; no entry where the style had none. */
  was: Record<string, PropertyEntry["value"]>;
}

/** What "apply to variants" will do to one variant. */
export interface SharedPlan {
  /** Styles main changed since the variant was made, and the variant did
   *  not: their changed properties, main's values. */
  styles: SharedStyle[];
  /** Pictures main replaced since, the variant did not. */
  pictures: Array<{
    frame: string;
    element: ElementId;
    from: string;
    to: string;
  }>;
}

/** The plan for a variant from three readings: main when the variant was
 *  made (`base`), main now, the variant now. PURE. */
export function planSharedChanges(
  base: SharedFacts,
  main: SharedFacts,
  variant: SharedFacts,
): SharedPlan {
  const plan: SharedPlan = { styles: [], pictures: [] };
  for (const [id, now] of main.styles) {
    const was = base.styles.get(id);
    const theirs = variant.styles.get(id);
    if (!was || !theirs) continue;
    const changed: PropertyEntry[] = [];
    const before: SharedStyle["was"] = {};
    for (const entry of now.raw) {
      const value = now.entries.get(entry.path);
      if (value === was.entries.get(entry.path)) continue;
      // Main changed it. The variant kept the base's: take main's.
      if (theirs.entries.get(entry.path) === was.entries.get(entry.path)) {
        changed.push(entry);
        const old = was.raw.find((e) => e.path === entry.path);
        if (old) before[entry.path] = old.value;
      }
    }
    if (changed.length)
      plan.styles.push({
        styleId: id,
        name: now.name,
        collection: now.collection,
        entries: changed,
        was: before,
      });
  }
  for (const [frame, now] of main.links) {
    const was = base.links.get(frame);
    const theirs = variant.links.get(frame);
    if (!was || !theirs || now.uri === was.uri) continue;
    if (theirs.uri === was.uri && theirs.element)
      plan.pictures.push({
        frame,
        element: theirs.element,
        from: was.uri,
        to: now.uri,
      });
  }
  plan.styles.sort((a, b) => a.name.localeCompare(b.name));
  plan.pictures.sort((a, b) => a.frame.localeCompare(b.frame));
  return plan;
}

/** Nothing to apply. */
export function isEmptyPlan(p: SharedPlan): boolean {
  return p.styles.length === 0 && p.pictures.length === 0;
}

/** The shared changes chosen from a plan: the styles by id, the pictures
 *  by frame. PURE. */
export function pickShared(
  plan: SharedPlan,
  chosen: { has(key: string): boolean },
): SharedPlan {
  return {
    styles: plan.styles.filter((s) => chosen.has(s.styleId)),
    pictures: plan.pictures.filter((p) => chosen.has(p.frame)),
  };
}

/** Whether a variant is still as a plan was read from it: a style
 *  property or a picture changed on it since is its own now. PURE. */
export function stillAsReviewed(plan: SharedPlan, now: SharedFacts): boolean {
  return (
    plan.styles.every((s) =>
      s.entries.every(({ path }) => {
        const had = s.was[path];
        return (
          now.styles.get(s.styleId)?.entries.get(path) ===
          (had === undefined ? undefined : JSON.stringify(had))
        );
      }),
    ) && plan.pictures.every((p) => now.links.get(p.frame)?.uri === p.from)
  );
}

/** Something a variant decided itself since it was made. A shared change
 *  never touches it. */
export type LocalDecision =
  /** The picture of `frame`, moved or scaled inside it. */
  | { kind: "crop"; frame: string; picture: string }
  /** Another picture in `frame`. */
  | { kind: "picture"; frame: string; picture: string }
  /** Properties of a style set on the variant, by path. */
  | {
      kind: "style";
      styleId: string;
      collection: StyleFacts["collection"];
      name: string;
      paths: string[];
    }
  /** Frames moved, resized, painted, added or removed, and stories with
   *  other words or formatting: how many. */
  | { kind: "frames"; count: number }
  | { kind: "text"; count: number };

/** What the variant decided itself: where it differs from main's version
 *  it was made from and did not take main's value. PURE. */
export function localDecisions(
  base: { shared: SharedFacts; state: StateFacts },
  main: { shared: SharedFacts; state: StateFacts },
  variant: { shared: SharedFacts; state: StateFacts },
): LocalDecision[] {
  const out: LocalDecision[] = [];
  const own = diffStates(base.state, variant.state);
  for (const i of own.items)
    if (i.change === "recropped")
      out.push({
        kind: "crop",
        frame: i.id,
        picture: variant.state.links.get(i.id) ?? "",
      });
  for (const s of own.substitutions)
    if (main.state.links.get(s.frame) !== s.to)
      out.push({ kind: "picture", frame: s.frame, picture: s.to });
  for (const [styleId, theirs] of variant.shared.styles) {
    const { collection, name } = theirs;
    const was = base.shared.styles.get(styleId);
    const now = main.shared.styles.get(styleId);
    if (!was) {
      if (!now)
        out.push({ kind: "style", styleId, collection, name, paths: [] });
      continue;
    }
    const paths = [
      ...new Set([...theirs.entries.keys(), ...was.entries.keys()]),
    ].filter((path) => {
      const value = theirs.entries.get(path);
      return (
        value !== was.entries.get(path) && value !== now?.entries.get(path)
      );
    });
    if (paths.length)
      out.push({ kind: "style", styleId, collection, name, paths });
  }
  const frames = new Set(
    own.items.filter((i) => i.change !== "recropped").map((i) => i.id),
  ).size;
  if (frames) out.push({ kind: "frames", count: frames });
  if (own.stories.length) out.push({ kind: "text", count: own.stories.length });
  return out;
}

/** The mutation of a plan's style changes (one batch). */
export function styleOps(plan: SharedPlan): Mutation[] {
  return plan.styles.flatMap((s) =>
    s.entries
      .filter((e) => e.value != null)
      .map(
        (e) =>
          ({
            op: "setStyleProperty",
            args: {
              collection: s.collection,
              styleId: s.styleId,
              path: e.path,
              value: e.value!,
            },
          }) as Mutation,
      ),
  );
}
