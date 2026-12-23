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

// UPDATE a Live Paint group (draw ADR 378): follow every painted face and
// edge to what it is now (`live-paint-succession.ts`), and rebuild the paint
// in one batch. What only a person can decide (a region split in two, two
// colours joined into one region) is asked, never guessed: until it is
// answered, that paint stays as it is.

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";
import {
  transformAnchorTable,
  type AnchorTable,
} from "@paged-media/vector-geometry";

import { addressOf } from "../object-model/shared";
import { oneStep } from "../step-host";
import {
  emitLivePaint,
  livePaintArrangement,
  livePaintLinks,
  readLivePaintLibrary,
  REGENERATE_LIVE_PAINT_COMMAND_ID,
  resolveLivePaintGroup,
  upsertLivePaintGroup,
  withLivePaintEdges,
  writeLivePaintLibrary,
  type LivePaintArrangement,
  type LivePaintEdgeRecord,
  type LivePaintFaceRecord,
  type LivePaintRecipe,
} from "./live-paint";
import {
  edgeSuccession,
  faceSuccession,
  type LivePaintAnswers,
  type LivePaintQuestion,
  type Succession,
} from "./live-paint-succession";

const M = defineMessages("draw.livePaintUpdate", {
  update: "Update live paint",
  ask: "{count, plural, one {An edit left a question about the paint of {name}. That paint stays as it is until you answer it in the Live paint panel.} other {An edit left # questions about the paint of {name}. That paint stays as it is until you answer them in the Live paint panel.}}",
  review: "Review…",
});

const IDENTITY = [1, 0, 0, 1, 0, 0] as const;

/** What an update of a group would do. */
export interface LivePaintUpdatePlan {
  arrangement: LivePaintArrangement;
  faces: Succession<LivePaintFaceRecord>;
  edges: Succession<LivePaintEdgeRecord>;
  questions: LivePaintQuestion[];
}

/** Compare `group`'s paint with its paths as they are now. Null when the
 *  arrangement cannot be read (reported unless `quiet`). */
export async function planLivePaintUpdate(
  host: BundleHost,
  group: LivePaintRecipe,
  label: string,
  opts: { answers?: LivePaintAnswers; quiet?: boolean } = {},
): Promise<LivePaintUpdatePlan | null> {
  const arrangement = await livePaintArrangement(host, group, label, {
    quiet: opts.quiet,
  });
  if (!arrangement) return null;
  const links = await livePaintLinks(host, group.id);
  // The paint as it is on the page: what the ids meant when it was made.
  const read = async (
    of: readonly { id: ElementId; key: string }[],
  ): Promise<Map<string, AnchorTable>> => {
    const out = new Map<string, AnchorTable>();
    await Promise.all(
      of.map(async ({ id, key }) => {
        const table = await host.document.pathAnchors(id).catch(() => null);
        if (table)
          out.set(
            key,
            transformAnchorTable(table, table.itemTransform ?? IDENTITY),
          );
      }),
    );
    return out;
  };
  const shapes = new Set(arrangement.faces.map((f) => f.id));
  const parts = (id: string) => {
    const head = `${id.split("#")[0]}#`;
    return arrangement.faces.filter((f) => f.id.startsWith(head)).length;
  };
  const [fills, strokes] = await Promise.all([
    // A face alone under its paths is told by its id.
    read(
      links.fills
        .filter((f) => !shapes.has(f.ref.face) || parts(f.ref.face) > 1)
        .map((f) => ({ id: f.id, key: f.ref.face })),
    ),
    read(links.edges.map((e) => ({ id: e.id, key: e.ref.edge }))),
  ]);
  const faces = faceSuccession({
    records: group.faces,
    before: fills,
    faces: arrangement.faces,
    opened: arrangement.opened,
    answers: opts.answers,
  });
  const edges = edgeSuccession({
    records: group.edges ?? [],
    before: strokes,
    edges: arrangement.edges,
    answers: opts.answers,
  });
  return {
    arrangement,
    faces,
    edges,
    questions: [...faces.questions, ...edges.questions],
  };
}

function answersOf(raw: unknown): LivePaintAnswers {
  const out: Record<string, string> = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [id, answer] of Object.entries(raw))
      if (typeof answer === "string") out[id] = answer;
  }
  return out;
}

export interface LivePaintUpdateResult {
  /** How many faces and edges were rebuilt. */
  rebuilt: number;
  /** The face and edge ids that are gone, with their paint. */
  dropped: string[];
  /** What was left as it is until somebody answers. */
  asked: LivePaintQuestion[];
}

/** REGENERATE: rebuild every recorded face and edge from the paths as they
 *  are. ONE batch ⇒ 1 undo step for the whole group. `answers` settles the
 *  questions of an earlier look ({@link planLivePaintUpdate}). */
export async function applyRegenerateLivePaint(
  host: BundleHost,
  payload?: { groupId?: unknown; answers?: unknown },
): Promise<LivePaintUpdateResult> {
  host = oneStep(host);
  const label = REGENERATE_LIVE_PAINT_COMMAND_ID;
  const nothing: LivePaintUpdateResult = { rebuilt: 0, dropped: [], asked: [] };
  const group = await resolveLivePaintGroup(host, payload?.groupId);
  if (!group) {
    host.log.warn(`${label}: no Live Paint group resolved — no-op`);
    return nothing;
  }
  if (group.faces.length === 0 && !group.edges?.length) {
    host.log.debug(`${label}: "${group.name}" has no paint — no-op`);
    return nothing;
  }
  const plan = await planLivePaintUpdate(host, group, label, {
    answers: answersOf(payload?.answers),
  });
  if (!plan) return nothing;
  const { faces, edges, questions } = plan;
  const lost = [
    ...faces.lost.map((f) => f.face),
    ...edges.lost.map((e) => e.edge),
  ];
  if (lost.length > 0) {
    host.log.warn(
      `${label}: ${lost.length} painted region(s) of "${group.name}" are gone ` +
        `or open (${lost.join(", ")}); their paint is removed`,
    );
  }
  const links = await livePaintLinks(host, group.id);
  const keptFaces = new Set(faces.waiting.map((f) => f.face));
  const keptEdges = new Set(edges.waiting.map((e) => e.edge));
  const result = await emitLivePaint(host, {
    group,
    wanted: faces.next,
    edges: edges.next,
    stale: [
      ...links.fills.filter((f) => !keptFaces.has(f.ref.face)),
      ...links.edges.filter((e) => !keptEdges.has(e.ref.edge)),
    ].map((l) => l.id),
    arrangement: plan.arrangement,
    label,
  });
  const rebuilt = result.painted.length + result.paintedEdges.length;
  if (faces.next.length + edges.next.length > 0 && rebuilt === 0)
    return nothing; // refused, and reported
  const next = withLivePaintEdges(
    { ...group, faces: [...faces.next, ...faces.waiting] },
    [...edges.next, ...edges.waiting],
  );
  const library = await readLivePaintLibrary(host);
  await writeLivePaintLibrary(host, upsertLivePaintGroup(library, next));
  if (questions.length > 0) reportQuestions(host, group, questions, label);
  return { rebuilt, dropped: lost, asked: questions };
}

function reportQuestions(
  host: BundleHost,
  group: LivePaintRecipe,
  questions: readonly LivePaintQuestion[],
  label: string,
): void {
  const reason = t(M.ask, { count: questions.length, name: group.name });
  host.log.info(`${label}: ${reason}`);
  if (!host.supports("notify@1")) return;
  host.notify({
    action: t(M.update),
    outcome: "blocked",
    reason,
    documentChanged: true,
    remedy: {
      label: t(M.review),
      command: "media.paged.draw.command.openRecipeOptions",
      args: { recipe: addressOf("livePaint", group.id) },
    },
    key: `live-paint-questions:${group.id}`,
  });
}
