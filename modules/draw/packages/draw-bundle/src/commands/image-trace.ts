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

// IMAGE TRACE: a placed picture becomes paths on top of it (engine ADR 1560).
// What is traced, how the paths lie on the page, what is replaced and how a
// trace is remembered are the engine's `traceImage`; the picture itself stays.
//
// The tracing takes from a third of a second to most of a minute and cannot
// be interrupted, so it does not run inside the operation here: the engine
// says what to read (the lookup `tracePlan`), a worker of this module traces
// it with the same kernel, and the operation takes what was found. It refuses
// that when the picture or its place changed meanwhile. A host without
// workers or without a decoder lets the operation trace the picture itself.

import type {
  BundleHost,
  Disposable,
  ElementId,
  ImageTrace,
  TracedPicture,
  TracePlan,
  TraceSettings,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import { registerCommand } from "../command-registry";
import { hostHere } from "../open-document";
import { TRACE_KEYS, workerSession } from "../trace-engine";
import { draw, sayRefused } from "./drawing";

/** Command titles, message keys `registerCommand` reads in the editor's locale. */
const M = defineMessages("draw.imageTrace", {
  title:
    "Image: Trace placed image to vector paths (a preset or options; Re-trace rebuilds it — the regions are ordinary artwork)",
  retrace:
    "Image: Re-trace with new options (replaces the traced regions in one undo step)",
  options: "Image: Image Trace options…",
  traceAction: "trace the image",
  replaceTrace: "replace the trace",
  keptEdited:
    "It was edited by hand. Keep it, trace a copy, or replace it in the Image trace panel.",
  keptUnknown:
    "It was traced before hand edits were tracked, so it may carry some. Keep it, trace a copy, or replace it in the Image trace panel.",
  selectOne: "Select one placed image.",
  notTraced: "The selection is not a traced image.",
  review: "Review…",
});
export const IMAGE_TRACE_COMMAND_CATEGORY = "Image";

export const IMAGE_TRACE_COMMAND_ID = "media.paged.draw.command.imageTrace";
export const RETRACE_IMAGE_COMMAND_ID = "media.paged.draw.command.retraceImage";
/** Raises the Image Trace panel (the "…" menu row). */
export const IMAGE_TRACE_OPTIONS_COMMAND_ID =
  "media.paged.draw.command.imageTraceOptions";

/** The contributed command ids, in registration order. */
export const IMAGE_TRACE_COMMAND_IDS = [
  IMAGE_TRACE_COMMAND_ID,
  RETRACE_IMAGE_COMMAND_ID,
  IMAGE_TRACE_OPTIONS_COMMAND_ID,
];

/** The Image Trace panel's id (the panel lives in `panels/`; the id is
 *  here so the options command can raise it without importing React). */
export const IMAGE_TRACE_PANEL_ID = "media.paged.draw.panel.imageTrace";

const SETTINGS = new Set<string>(["preset", ...TRACE_KEYS]);

/** The settings a payload names. */
export function traceSettingsFrom(payload: unknown): TraceSettings {
  const given = Object.entries((payload ?? {}) as Record<string, unknown>);
  return Object.fromEntries(
    given.filter(([key, value]) => SETTINGS.has(key) && value !== undefined),
  );
}

/** The traces `of` are or came from, or every one of the document. */
export async function imageTraces(
  host: BundleHost,
  of: readonly ElementId[] = [],
): Promise<ImageTrace[]> {
  const items = [...of];
  const answer = await host.document.lookup({ kind: "imageTraces", items });
  return answer.kind === "imageTraces" ? answer.answer : [];
}

/** What tracing `item` with `settings` would do; without an item what the
 *  settings come to. */
export async function tracePlan(
  host: BundleHost,
  item: ElementId | null,
  settings: TraceSettings,
): Promise<TracePlan | null> {
  const answer = await host.document.lookup({
    kind: "tracePlan",
    ...(item ? { item } : {}),
    settings,
  });
  return answer.kind === "tracePlan" ? answer.answer : null;
}

/** Whether replacing the trace would lose something done by hand, or could. */
export const editsOf = (trace: ImageTrace): "none" | "edited" | "unknown" => {
  if (trace.edited > 0 || trace.removed > 0 || trace.groupEdited)
    return "edited";
  return trace.unknown > 0 ? "unknown" : "none";
};

/** The picture of `plan` traced in a worker, or null when the engine has to
 *  do it. Throws the tracer's own sentence. */
async function tracedAway(
  host: BundleHost,
  label: string,
  { of, side, shown, item, settings }: TracePlan,
): Promise<TracedPicture | null> {
  if (!of || !side || !shown || !item) return null;
  if (!host.supports("assets.decodeImage@1")) return null;
  const session = await workerSession(host);
  if (!session) return null;
  try {
    const file = await host.assets.getPlacedImage(String(item.id));
    const smaller = side < Math.max(...shown.size);
    const raster =
      file &&
      (await host.assets.decodeImage?.(
        file.bytes,
        smaller ? { maxDimension: side } : undefined,
      ));
    if (!raster) return null;
    const { data, width, height } = raster;
    const found = await session.trace(data, width, height, shown, settings);
    host.log.debug(`${label}: traced ${found.size.join("×")} px in a worker`);
    return { of, ...found };
  } finally {
    session.close();
  }
}

interface Ask {
  item: ElementId;
  settings: TraceSettings;
  live?: boolean;
  copy?: boolean;
  replaceEdited?: boolean;
}

/** Trace, and select what was made. The refusal is told as `action`'s. */
async function trace(
  host: BundleHost,
  label: string,
  action: string,
  { settings, item, ...how }: Ask,
): Promise<ElementId[]> {
  const no = (why: string): ElementId[] => {
    sayRefused(host, label, action, why);
    return [];
  };
  const plan = await tracePlan(host, item, settings);
  if (plan?.refusal !== undefined)
    return no(plan.refusal.replace(/^[a-z][A-Za-z]*: /, ""));
  let traced: TracedPicture | null = null;
  try {
    traced = plan && (await tracedAway(host, label, plan));
  } catch (e) {
    return no(e instanceof Error ? e.message : String(e));
  }
  const args = { item, settings, ...how, ...(traced ? { traced } : {}) };
  const done = await draw(host, { op: "traceImage", args });
  if (!done.done) return no(done.why);
  const [made] = await imageTraces(host, [item]);
  if (!made) return [];
  await host.selection.set(made.group ? [made.group] : made.regions);
  if (made.truncated > 0)
    host.log.warn(
      `${label}: INCOMPLETE — ${made.truncated} region(s) past maxRegions ` +
        `(${String(made.settings.maxRegions)}) were left out`,
    );
  host.log.info(
    `${label}: ${made.regions.length} region(s) traced from ${made.uri} ` +
      `(${made.size.join("×")} px` +
      `${made.scale < 1 ? `, read at ×${made.scale.toFixed(3)}` : ""})`,
  );
  return made.regions;
}

const liveOf = (payload: unknown): { live?: boolean } => {
  const live = (payload as { live?: unknown } | null | undefined)?.live;
  return typeof live === "boolean" ? { live } : {};
};

/** Trace the selected placed image. A picture traced before keeps that trace.
 *  Answers the paths, or none when it is refused (which is told). */
export async function applyImageTrace(
  host: BundleHost,
  payload?: unknown,
): Promise<ElementId[]> {
  host = hostHere(host);
  const label = IMAGE_TRACE_COMMAND_ID;
  const action = t(M.traceAction);
  const [item, ...more] = host.selection.get();
  if (!item || more.length > 0) {
    const why = "invalidValue: targets: name one object";
    sayRefused(host, label, action, why, t(M.selectOne));
    return [];
  }
  const settings = {
    preset: "default" as const,
    ...traceSettingsFrom(payload),
  };
  const live = liveOf(payload).live === true;
  return trace(host, label, action, { item, settings, live, copy: true });
}

const isElementIdLike = (v: unknown): v is ElementId =>
  !!v &&
  typeof v === "object" &&
  typeof (v as ElementId).id === "string" &&
  typeof (v as ElementId).kind === "string";

/** The trace a payload's `sourceId` or the selection names: the picture
 *  itself, a path of the trace, or a group with one. */
export async function traceMeant(
  host: BundleHost,
  payload?: unknown,
): Promise<ImageTrace | null> {
  const { sourceId } = (payload ?? {}) as { sourceId?: unknown };
  const of = isElementIdLike(sourceId) ? [sourceId] : host.selection.get();
  if (of.length === 0) return null;
  return (await imageTraces(host, of))[0] ?? null;
}

/** Trace a picture again: the new paths take the place of the old in one
 *  undo step. Payload: `{ sourceId?, preset?, live?, …settings }`; what is not
 *  named stays as it was.
 *
 *  A trace edited by hand is not replaced (draw ADR 377): the person is told,
 *  with a way to the panel where the choice is made. `replaceEdited: true` is
 *  that choice. */
export async function applyRetraceImage(
  host: BundleHost,
  payload?: unknown,
): Promise<ElementId[]> {
  host = hostHere(host);
  const label = RETRACE_IMAGE_COMMAND_ID;
  const before = await traceMeant(host, payload);
  if (!before) {
    const why = "the target is not a traced image";
    sayRefused(host, label, t(M.replaceTrace), why, t(M.notTraced));
    return [];
  }
  const { replaceEdited } = (payload ?? {}) as { replaceEdited?: unknown };
  if (replaceEdited !== true && editsOf(before) !== "none") {
    reportEditedTrace(host, before, label);
    return [];
  }
  return trace(host, label, t(M.replaceTrace), {
    item: before.item,
    settings: traceSettingsFrom(payload),
    ...liveOf(payload),
    ...(replaceEdited === true ? { replaceEdited } : {}),
  });
}

/** Say that a trace edited by hand was left alone, and offer the choice. */
function reportEditedTrace(
  host: BundleHost,
  trace: ImageTrace,
  label: string,
): void {
  const reason = t(editsOf(trace) === "unknown" ? M.keptUnknown : M.keptEdited);
  host.log.info(`${label}: ${reason}`);
  if (!host.supports("notify@1")) return;
  host.notify({
    action: t(M.replaceTrace),
    outcome: "blocked",
    reason,
    documentChanged: false,
    remedy: {
      label: t(M.review),
      command: IMAGE_TRACE_OPTIONS_COMMAND_ID,
      args: { sourceId: trace.item },
    },
    key: `image-trace-edited:${String(trace.item.id)}`,
  });
}

/** Leave an edited trace as it is: it no longer follows its image. */
export async function applyKeepEditedTrace(
  host: BundleHost,
  item: ElementId,
): Promise<boolean> {
  const args = { item, live: false };
  const done = await draw(hostHere(host), { op: "setTraceLive", args });
  if (!done.done) host.log.warn(`${IMAGE_TRACE_PANEL_ID}: ${done.why}`);
  return done.done;
}

/** Register the image-trace commands. */
export function contributeImageTraceCommand(host: BundleHost): Disposable {
  const register = (
    id: string,
    title: (typeof M)[keyof typeof M],
    run: (payload: unknown) => Promise<unknown>,
  ) =>
    registerCommand(host, {
      id,
      title,
      category: IMAGE_TRACE_COMMAND_CATEGORY,
      handler: (_paged, payload) => run(payload).then(() => undefined),
    });
  const disposers = [
    register(IMAGE_TRACE_COMMAND_ID, M.title, (p) => applyImageTrace(host, p)),
    register(RETRACE_IMAGE_COMMAND_ID, M.retrace, (p) =>
      applyRetraceImage(host, p),
    ),
    // A host with no panels traces with the default options.
    register(IMAGE_TRACE_OPTIONS_COMMAND_ID, M.options, async (payload) => {
      if (!host.supports("shell.openPanel@1"))
        return applyImageTrace(host, payload);
      const { sourceId } = (payload ?? {}) as { sourceId?: unknown };
      if (isElementIdLike(sourceId))
        await hostHere(host).selection.set([sourceId]);
      return host.shell.openPanel(IMAGE_TRACE_PANEL_ID);
    }),
  ];
  return {
    dispose() {
      for (const d of disposers) d.dispose();
    },
  };
}
