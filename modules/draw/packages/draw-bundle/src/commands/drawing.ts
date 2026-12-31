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

// One drawing operation of the engine (engine ADR 1550), run for a command or
// a tool: what it changed and made, or the engine's sentence for why not.

import type {
  BundleHost,
  ElementId,
  Mutation,
  PlannedOutline,
  SceneTreeNode,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import { refusalWords } from "@paged-media/helpers";
import { refusalText } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";

import { hostHere } from "../open-document";

/** What the operation `O` takes. */
export type ArgsOf<O extends Mutation["op"]> = Extract<
  Mutation,
  { op: O }
>["args"];

export type Drawing =
  | {
      done: true;
      /** The items it made, in the order it made them. */
      made: ElementId[];
      /** The items it divided; the pieces cut off them are in `made`. */
      cut: ElementId[];
      /** The items it only changed, when the engine names them. */
      changed: ElementId[];
      /** The undo step it is in, when the host knows its number. */
      step: number | undefined;
    }
  | { done: false; why: string };

/** What a command says of a call that names nothing while nothing is selected,
 *  and of one whose objects are all of another kind. `paged` says the same. */
export const NOTHING_NAMED =
  "invalidValue: targets: name the objects; nothing is selected here";
export const noneIsA = (what: string) =>
  `invalidValue: targets: none of them is ${what}`;

/** The code a reason starts with, when it is another than `failed`. */
const CODE = /^(?:failed|invalidValue|unknownAddress): /;

/** The engine's words for a refusal, without the operation's name. */
export const whyRefused = (error: unknown): string =>
  refusalWords(error) ?? JSON.stringify(error);

/** What became of a command while it runs for a script. */
interface Run {
  done: boolean;
  why?: string;
}
const runs = new WeakMap<BundleHost, Run>();

const note = (host: BundleHost, why?: string): void => {
  const run = runs.get(host) ?? runs.get(hostHere(host));
  if (!run) return;
  if (why === undefined) run.done = true;
  else run.why ??= why;
};

/** Run the command `work` for a script on the document `here`: when nothing
 *  was done and something was refused, it throws the refusal. */
export async function orRefused<T>(
  here: BundleHost,
  work: () => Promise<T>,
): Promise<T> {
  const run: Run = { done: false };
  runs.set(here, run);
  try {
    const result = await work();
    return run.why === undefined || run.done ? result : failed(run.why);
  } finally {
    if (runs.get(here) === run) runs.delete(here);
  }
}

/** The command `label` cannot do what it was asked to: in the log, and to a
 *  script. */
export function refused(host: BundleHost, label: string, why: string): void {
  note(host, why);
  host.log.warn(`${label}: ${why}`);
}

/** The command `label` has nothing to do: in the log, and to a script. */
export function idle(host: BundleHost, label: string, why: string): void {
  note(host, why);
  host.log.info(`${label}: ${why}`);
}

/** Say why the engine refused what a person asked for: in the log, and in a
 *  notice that names `action` ("repeat the artwork") and gives the `reason`. */
export function sayRefused(
  host: BundleHost,
  label: string,
  action: string,
  why: string,
  reason = refusalText(why),
): void {
  refused(host, label, why);
  if (!host.supports("notify@1")) return;
  host.notify({ action, outcome: "blocked", reason, documentChanged: false });
}

/** The selection of the command `label`, which says so when there is none. */
export function selected(host: BundleHost, label: string): ElementId[] {
  const items = host.selection.get();
  if (items.length === 0) idle(host, label, NOTHING_NAMED);
  return items;
}

/** Apply `mutation` for the command `label`, and log why not. */
export async function drawOrLog(
  host: BundleHost,
  label: string,
  mutation: Mutation,
): Promise<Drawing> {
  const drawing = await draw(host, mutation);
  if (!drawing.done) host.log.warn(`${label}: ${drawing.why}`);
  return drawing;
}

/** Apply `mutation` as one undo step. */
export async function draw(
  host: BundleHost,
  mutation: Mutation,
): Promise<Drawing> {
  const outcome = await host.document.mutate(mutation);
  if (!outcome.applied) {
    const why = whyRefused(outcome.error);
    note(host, why);
    return { done: false, why };
  }
  note(host);
  const minted = outcome.minted ?? [];
  const made = minted.map((m) => m.element);
  if (made.length === 0 && outcome.createdId) made.push(outcome.createdId);
  const cut = new Map<string, ElementId>();
  for (const { pieceOf } of minted)
    if (pieceOf) cut.set(`${pieceOf.kind}:${String(pieceOf.id)}`, pieceOf);
  const step = outcome.appliedSeq;
  const changed = outcome.changedIds ?? [];
  return { done: true, made, cut: [...cut.values()], changed, step };
}

/** The document's page items that are not groups. */
export async function leaves(host: BundleHost): Promise<ElementId[]> {
  const out: ElementId[] = [];
  const walk = (nodes: readonly SceneTreeNode[]) => {
    for (const node of nodes) {
      if (node.id && node.id.kind !== "group") out.push(node.id);
      walk(node.children ?? []);
    }
  };
  walk(await host.document.tree());
  return out;
}

/** `o` as the overlay draws it: one path per contour. */
export const outlineShapes = (
  pageId: string,
  o: PlannedOutline,
  dashed = true,
): ToolPreviewShape[] => {
  const starts = o.subpathStarts.length > 0 ? o.subpathStarts : [0];
  return starts.map((from, i) => ({
    pageId,
    anchors: o.anchors.slice(from, starts[i + 1]),
    close: !(o.subpathOpen[i] ?? false),
    ...(dashed ? { dashed } : {}),
  }));
};

/** The page the first of `items` is on. */
export async function pageOf(
  host: BundleHost,
  items: readonly ElementId[],
): Promise<string | null> {
  const [first] = await host.document.elementGeometry(items.slice(0, 1));
  return first?.pageId ?? null;
}

/** The paths `mutation` would draw on `pageId`: none when it would be refused. */
export async function plannedOutlines(
  host: BundleHost,
  mutation: Mutation,
  pageId: string,
): Promise<PlannedOutline[]> {
  const answer = await host.document.lookup({
    kind: "outlines",
    of: mutation,
    page: pageId,
  });
  return answer.kind === "outlines" ? answer.answer.outlines : [];
}

/** The same as shapes of a preview. */
export async function drawingPreview(
  host: BundleHost,
  mutation: Mutation,
  pageId: string,
): Promise<ToolPreviewShape[]> {
  const outlines = await plannedOutlines(host, mutation, pageId);
  return outlines.flatMap((o) => outlineShapes(pageId, o));
}

/** Refuse a command, as a typed call reports it. */
export const failed = (why: string): never => {
  throw new Error(CODE.test(why) ? why : `failed: ${why}`);
};

/** The selection of a command that refuses to run without one. */
export const chosen = (host: BundleHost): ElementId[] => {
  const items = host.selection.get();
  return items.length > 0 ? items : failed(NOTHING_NAMED);
};

/** The handler of a command that can be refused: a typed call (one with a
 *  payload) throws the reason, a click in a menu tells the person. `action`
 *  is a message ("bend the artwork"). */
export const fromMenu =
  <T>(
    host: BundleHost,
    id: string,
    action: string,
    run: (payload: unknown, paged: unknown) => Promise<T>,
  ) =>
  async (paged: unknown, payload: unknown): Promise<T | null> => {
    if (payload !== undefined) return run(payload, paged);
    try {
      return await run(payload, paged);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      sayRefused(host, id, t(action), why);
      return null;
    }
  };
