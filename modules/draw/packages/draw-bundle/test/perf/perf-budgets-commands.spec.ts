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

// PERF BUDGETS — the COMMANDS, over a busy document. The rules are in
// `perf-budgets.spec.ts` and bind here too: a budget is a COUNT, it is
// the MEASURED value, it is only ever lowered, and every scenario says
// which expensive path it exercises.
//
// THE DOCUMENT is the linked workload (`./workload.ts`): 1 403 leaves —
// 500 plain shapes, the fixture's 2, and 50 records each of blend,
// repeat, pattern, symbol instance, objects-on-path and live paint,
// every one built by the bundle's own command. A command here acts on
// ONE record of ONE feature, which owns one to five of those leaves.
//
// Two paths are measured, and both turn out to cost the DOCUMENT, not
// the record:
//
//  · LINK DISCOVERY. Live paint and symbols find their records by reading
//    the plugin metadata of every leaf in the document. AS FOUND: one
//    `getMetadata` round trip per leaf, the same loop in every feature,
//    run again by every command. NOW: one shared walk per document
//    REVISION (`src/link-index.ts`), so a command costs one walk at most
//    and the next command on an unchanged document costs none. Repeats,
//    patterns, blends and objects on a path read nothing of the document:
//    the engine answers which items belong to a recipe (`recipes` lookup,
//    engine ADR 1551).
//  · "WHAT DID THIS BATCH CREATE". A batch outcome carries one
//    `createdId`, so a flow that inserts several paths reads the whole
//    scene tree before the batch and again after it, and diffs.

import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";

import { metadataReadsPerLeaf } from "../engine-reads";

import type {
  BundleHost,
  ElementId,
  SceneTreeNode,
} from "@paged-media/plugin-api";

import {
  applyEditPattern,
  applyFillLivePaintFace,
  applyImageTracePlan,
  applyMakeBlend,
  applyMakeCompoundPath,
  applyMakePattern,
  applyMakeRepeat,
  applyRegenerateLivePaint,
  applyReleaseCompoundPath,
  applySelectBlendObjects,
  applySelectLivePaintFaces,
  applySelectObjectsOnPath,
  applySelectPatternTiles,
  applySelectRepeatInstances,
  applyUpdateBlend,
  applyUpdateObjectsOnPath,
  applyUpdateRepeat,
  bootTraceEngine,
  pixelToPageAffine,
  selectSameMatches,
  symbolInstances,
  tracePlanFor,
  TRACE_DEFAULTS,
} from "../../src";
import { treeShapeOf } from "../headless/one-batch";
import { F7_PLACED_IMAGE, ringPixels } from "../fixtures/corpus";
import {
  BUDGET_TIMEOUT_MS,
  countingHost,
  report,
  type WorkLog,
} from "./counting-host";
import {
  addPlainShapes,
  buildLinkedWorkload,
  cellOrigin,
  leafIds,
  openWorkload,
  restoreParts,
  snapshotParts,
  undoMark,
  undoStepsSince,
  type LinkedFeature,
  type Workload,
} from "./workload";

/** Which record of the fifty a budget acts on (the 25th). */
const NTH = 24;

/** Every leaf of the linked workload. Asserted, then used as a number:
 *  the budgets below that equal it are walks of the whole document. */
const LEAVES = 1403;

/** Run `command` against a counting host and report it. */
async function counted<T>(
  w: Workload,
  scenario: string,
  selection: ElementId[],
  command: (host: BundleHost) => Promise<T>,
): Promise<{ work: WorkLog; result: T }> {
  await w.h.host.selection.set(selection);
  const { host, work } = countingHost(w.h.host);
  const result = await command(host);
  const snapshot = work.snapshot();
  await w.h.host.selection.set([]);
  report(scenario, snapshot, {
    returned: Array.isArray(result) ? result.length : result,
  });
  return { work: snapshot, result };
}

/** The same for a command that WRITES: the undo steps it left are
 *  measured against the undo log, then the document and the recipe parts
 *  (which are not on the undo stack) are put back, so the next budget
 *  sees the document this file describes. `setup` runs first, uncounted,
 *  and is undone too.
 *
 *  A count is not the whole budget: a batch can apply and be the wrong
 *  edit. So the write also answers what it LEFT — the selection, and the
 *  nodes it added, as `kind` lists in tree order — and whether taking
 *  back exactly `undoSteps` steps `restored` the scene tree it started
 *  from, node for node. */
async function countedWrite<T>(
  w: Workload,
  scenario: string,
  selection: ElementId[],
  command: (host: BundleHost) => Promise<T>,
  setup?: () => Promise<void>,
): Promise<{
  work: WorkLog;
  undoSteps: number;
  result: T;
  /** What the command left selected. */
  selected: ElementId[];
  /** Node kinds the command added to the tree, in tree order. */
  added: string[];
  /** Did undoing `undoSteps` steps put the tree back exactly? */
  restored: boolean;
}> {
  const parts = await snapshotParts(w.h);
  const outer = await undoMark(w);
  if (setup) await setup();
  await w.h.host.selection.set(selection);
  const before = await w.h.host.document.tree();
  const mark = await undoMark(w);
  const { host, work } = countingHost(w.h.host);
  const result = await command(host);
  const snapshot = work.snapshot();
  const selected = [...w.h.host.selection.get()];
  const known = new Set(nodeIds(before));
  const added = nodesOf(await w.h.host.document.tree())
    .filter((id) => !known.has(String(id.id)))
    .map((id) => id.kind);
  const undoSteps = await undoStepsSince(w, mark);
  const restored =
    treeShapeOf(await w.h.host.document.tree()) === treeShapeOf(before);
  await undoStepsSince(w, outer);
  await restoreParts(w.h, parts);
  await w.h.host.selection.set([]);
  report(scenario, snapshot, {
    undoSteps,
    returned: Array.isArray(result) ? result.length : result,
  });
  return { work: snapshot, undoSteps, result, selected, added, restored };
}

/** Every node of a tree that carries an id, in tree order. */
function nodesOf(roots: readonly SceneTreeNode[]): ElementId[] {
  return roots.flatMap((node) => [
    ...(node.id ? [node.id] : []),
    ...nodesOf(node.children ?? []),
  ]);
}

const nodeIds = (roots: readonly SceneTreeNode[]): string[] =>
  nodesOf(roots).map((id) => String(id.id));

setDefaultTimeout(BUDGET_TIMEOUT_MS);

describe("perf budgets — commands over a busy document", () => {
  let w: Workload;
  /** Per-leaf `getMetadata` one link walk costs on this engine (RFI
   *  C-65): 1 before tree rows carried metadata — every "LEAVES" budget
   *  below as found — and 0 after, when the walk is its one tree read. */
  let perLeaf: 0 | 1 = 1;

  beforeAll(async () => {
    w = await buildLinkedWorkload();
    perLeaf = await metadataReadsPerLeaf(w.h.host);
  }, 180_000);
  afterAll(() => w?.h.dispose());

  const recordOf = (feature: LinkedFeature): string =>
    w.linked[feature]!.records[NTH]!;
  const handleOf = (feature: LinkedFeature): ElementId =>
    w.linked[feature]!.handles[NTH]!;

  it("the workload built everything it was asked for — nothing was refused", async () => {
    expect(w.refusals).toEqual([]);
    for (const records of Object.values(w.linked)) {
      expect(records.records, records.feature).toHaveLength(50);
    }
    expect(await leafIds(w.h)).toHaveLength(LEAVES);
    // Seven authoring batches place 951 shapes and the fixture brings 2;
    // the other 450 leaves are what the bundle's commands made of them.
    expect(w.batches).toBe(7);
  });

  // COVERS: how each feature finds a record's items — the `recipes`
  // lookup of the four the engine makes, and the two link walks,
  // `livePaintLinks` (`live-paint.ts`) and `symbolInstances`
  // (`symbols.ts`) — through the one read-only verb each feature has, so
  // nothing but the finding is counted.
  type Walked = Exclude<LinkedFeature, "symbols">;
  /** The one read-only verb each walked feature has. */
  const SELECT: Record<
    Walked,
    (host: BundleHost, id?: string) => Promise<ElementId[]>
  > = {
    blend: (host, id) =>
      applySelectBlendObjects(host, id ? { blendId: id } : {}),
    repeat: (host, id) =>
      applySelectRepeatInstances(host, id ? { repeatId: id } : {}),
    pattern: (host, id) =>
      applySelectPatternTiles(host, id ? { patternId: id } : {}),
    objectsOnPath: (host, id) =>
      applySelectObjectsOnPath(host, id ? { onPathId: id } : {}),
    livePaint: (host, id) =>
      applySelectLivePaintFaces(host, id ? { groupId: id } : {}),
  };

  /** The four the engine makes, each with a lookup for its answer. */
  const ENGINE = ["blend", "repeat", "pattern", "objectsOnPath"] as const;

  // Every scenario in this describe hands its command a FRESH view of
  // the host — a cold link index — so what it counts is what a walk
  // costs when nothing has read the document at this revision yet. What
  // a walk costs the NEXT command is in the describe after it.
  describe("which items a recipe has", () => {
    it.each<[(typeof ENGINE)[number]]>(ENGINE.map((f) => [f]))(
      "%s, named by id: one lookup, nothing else is read",
      async (feature) => {
        const { work, result } = await counted(
          w,
          `${feature} select by id`,
          [],
          (host) => SELECT[feature](host, recordOf(feature)),
        );
        expect(result).toHaveLength(2);
        expect(work.mutations).toEqual([]);
        // As found: every leaf of the document, for a record that owns 5
        // at most.
        expect(work.count("document.lookup")).toBe(1);
        expect(work.reads()).toBe(1);
      },
    );

    it.each<[(typeof ENGINE)[number]]>(ENGINE.map((f) => [f]))(
      "%s, resolved from the selection: a lookup for the selection beside it",
      async (feature) => {
        const { work, result } = await counted(
          w,
          `${feature} select from selection`,
          [handleOf(feature)],
          (host) => SELECT[feature](host),
        );
        expect(result.length).toBeGreaterThan(0);
        expect(work.count("document.lookup")).toBe(2);
        expect(work.reads()).toBe(2);
      },
    );

    it.each<[(typeof ENGINE)[number]]>(ENGINE.map((f) => [f]))(
      "%s, nothing selected: one lookup says the request is ambiguous",
      async (feature) => {
        const { work, result } = await counted(
          w,
          `${feature} select from nothing`,
          [],
          (host) => SELECT[feature](host),
        );
        expect(result).toEqual([]);
        expect(work.reads()).toBe(1);
      },
    );

    it("livePaint, named by id: 1 403 reads to find its one leaf", async () => {
      const { work, result } = await counted(
        w,
        "livePaint select by id",
        [],
        (host) => SELECT.livePaint(host, recordOf("livePaint")),
      );
      expect(result).toHaveLength(1);
      expect(work.mutations).toEqual([]);
      expect(work.count("document.tree")).toBe(1);
      // TARGET: the record's own leaves; the recipe already names them.
      expect(work.count("document.getMetadata")).toBe(LEAVES * perLeaf);
    });

    it("livePaint, resolved from the selection: the same walk, no extra read", async () => {
      const { work, result } = await counted(
        w,
        "livePaint select from selection",
        [handleOf("livePaint")],
        (host) => SELECT.livePaint(host),
      );
      expect(result.length).toBeGreaterThan(0);
      // The link index reads each leaf ONCE per revision, so the walk skips
      // the one the resolve already read. On a C-65 engine only the
      // selected leaf's own read is left.
      expect(work.count("document.getMetadata")).toBe(perLeaf ? LEAVES : 1);
    });

    it("livePaint, nothing selected: answered from its recipe alone", async () => {
      const { work, result } = await counted(
        w,
        "livePaint select from nothing",
        [],
        (host) => SELECT.livePaint(host),
      );
      expect(result).toEqual([]);
      // The same no-op, for one read, the document's label that names the
      // library's state (draw ADR 375).
      expect(work.reads()).toBe(1);
    });

    it("symbols: enumerating 50 instances reads every leaf", async () => {
      const { work, result } = await counted(
        w,
        "symbols instances",
        [],
        (host) => symbolInstances(host, w.linked.symbols!.symbolId),
      );
      expect(result).toHaveLength(50);
      expect(work.count("document.tree")).toBe(1);
      // TARGET 50 — a read per instance, not per leaf. (An instance is
      // its own index: the symbol recipe holds definitions only.)
      expect(work.count("document.getMetadata")).toBe(LEAVES * perLeaf);
    });
  });

  // COVERS: the link index (`src/link-index.ts`) ACROSS commands — the
  // half no scenario above can show, because each of them hands its
  // command a fresh view of the host, and so a cold index. In the editor
  // there is ONE host for the bundle's life: a walk is paid once per
  // document REVISION, by whichever command or panel asks first.
  describe("one host, several commands — the walk is paid once per revision", () => {
    it("symbols and live paint, ONE walk: whoever asks first pays, and the other reads nothing", async () => {
      const { host, work } = countingHost(w.h.host);

      expect(
        await symbolInstances(host, w.linked.symbols!.symbolId),
      ).toHaveLength(50);
      expect(work.count("document.tree")).toBe(1);
      expect(work.count("document.getMetadata")).toBe(LEAVES * perLeaf);

      work.reset();
      expect(await SELECT.livePaint(host, recordOf("livePaint"))).toHaveLength(
        1,
      );
      expect(work.count("document.tree")).toBe(0);
      expect(work.count("document.getMetadata")).toBe(0);
      // Its library, and the label that names the library's state.
      expect(work.reads()).toBe(1);
      expect(work.count("parts.read")).toBe(1);
      report("live paint on a warm index", work.snapshot());

      await w.h.host.selection.set([]);
    });

    it("blend: select, update, select what the update built", async () => {
      const mark = await undoMark(w);
      const { host, work } = countingHost(w.h.host);
      const blendId = recordOf("blend");
      expect(await applySelectBlendObjects(host, { blendId })).toHaveLength(2);

      // The recipe before and after, and the tree to select its group. As
      // found: 2 812 metadata reads and 6 tree reads.
      work.reset();
      const steps = await applyUpdateBlend(host, { blendId, steps: 4 });
      expect(steps).toHaveLength(4);
      expect(work.count("document.lookup")).toBe(2);
      expect(work.count("document.tree")).toBe(1);
      expect(work.reads()).toBe(3);

      const found = await applySelectBlendObjects(host, {
        blendId,
        which: "steps",
      });
      expect(found.map((e) => e.id).sort()).toEqual(
        steps.map((e) => e.id).sort(),
      );

      await undoStepsSince(w, mark);
      await w.h.host.selection.set([]);
      expect(await leafIds(w.h)).toHaveLength(LEAVES);
    });
  });

  // COVERS: `selectSameMatches` in `commands/select-same.ts` — the same
  // walk over a different door: one `elementProperties` per leaf.
  //
  // SUSPICION CONFIRMED.
  describe("Select Same — one property read per leaf of the document", () => {
    it("same fill, from one plain shape", async () => {
      const { work, result } = await counted(
        w,
        "select same fill",
        [],
        (host) => selectSameMatches(host, w.plain[0]!, "fill"),
      );
      // The workload is painted with one swatch, so most of it matches —
      // now ALL of it: a blend between two keys of one colour keeps the
      // key's swatch instead of minting one per step (fixed after the
      // InDesign round trip), so the 150 blend steps match too. Was 1253.
      expect(result).toHaveLength(1403);
      expect(work.count("document.tree")).toBe(1);
      // Every leaf once, in parallel — each reply carrying the leaf's
      // whole property table, to compare one entry of it. As found:
      // LEAVES + 1 — the reference was read on its own and then again
      // as one of the leaves. TARGET 2: the reference and one batched
      // read (`elementGeometry` takes a list; `elementProperties` does
      // not).
      expect(work.count("document.elementProperties")).toBe(LEAVES);
    });

    it("a reference with nothing to match on still costs ONE read, not a pass", async () => {
      // A group has no paint of its own. The pass over the document
      // must not be what finds that out.
      const group = (await w.h.host.document.tree())
        .flatMap(function groups(node): ElementId[] {
          const below = (node.children ?? []).flatMap(groups);
          return node.id?.kind === "group" ? [node.id, ...below] : below;
        })
        .at(0)!;
      expect(group).toBeDefined();
      const { work, result } = await counted(
        w,
        "select same, no paint",
        [],
        (host) => selectSameMatches(host, group, "fill"),
      );
      expect(result).toEqual([]);
      expect(work.count("document.elementProperties")).toBe(1);
      expect(work.count("document.tree")).toBe(0);
    });

    it("the OTHER criteria on an unchanged document read nothing: one pass answers all three", async () => {
      const { host, work } = countingHost(w.h.host);
      const fill = await selectSameMatches(host, w.plain[0]!, "fill");
      expect(fill).toHaveLength(1403);
      expect(work.count("document.elementProperties")).toBe(LEAVES);

      // Stroke, then stroke weight, then fill again from another
      // reference. As found: 1 404 reads each.
      work.reset();
      const stroke = await selectSameMatches(host, w.plain[0]!, "stroke");
      const weight = await selectSameMatches(host, w.plain[0]!, "strokeWeight");
      const again = await selectSameMatches(host, w.plain[1]!, "fill");
      expect(work.reads()).toBe(0);
      report("select same, three more on a warm pass", work.snapshot());
      // The answers are the ones a cold pass gives.
      expect(again.map((e) => e.id).sort()).toEqual(
        fill.map((e) => e.id).sort(),
      );
      const cold = countingHost(w.h.host).host;
      expect(stroke.map((e) => e.id)).toEqual(
        (await selectSameMatches(cold, w.plain[0]!, "stroke")).map((e) => e.id),
      );
      expect(weight.map((e) => e.id)).toEqual(
        (await selectSameMatches(cold, w.plain[0]!, "strokeWeight")).map(
          (e) => e.id,
        ),
      );

      // A change to the document, and the next one reads it again — and
      // sees the change.
      const mark = await undoMark(w);
      const changed = await w.h.host.document.mutate({
        op: "setElementProperty",
        args: {
          elementId: w.plain[1]!,
          path: "frameStrokeWeight",
          value: { type: "length", value: 7.5 },
        },
      });
      expect(changed.applied).toBe(true);
      work.reset();
      const heavy = await selectSameMatches(host, w.plain[1]!, "strokeWeight");
      expect(heavy.map((e) => e.id)).toEqual([w.plain[1]!.id]);
      expect(work.count("document.elementProperties")).toBe(LEAVES);
      await undoStepsSince(w, mark);
    });
  });

  // COVERS: the re-plan lanes. The four the engine makes send ONE operation
  // that names the recipe; `fillLivePaintFaces` and `applyRegenerateLivePaint`
  // are where the link walk and the tree diff meet. Each acts on ONE record.
  describe("re-plan one record of fifty", () => {
    it.each<
      [string, (host: BundleHost) => Promise<ElementId[]>, number, string[]]
    >([
      [
        "blend",
        (host) =>
          applyUpdateBlend(host, { blendId: recordOf("blend"), steps: 4 }),
        4,
        ["group", "polygon", "polygon", "polygon", "polygon"],
      ],
      [
        "repeat",
        (host) =>
          applyUpdateRepeat(host, { repeatId: recordOf("repeat"), columns: 4 }),
        3,
        ["group", "polygon", "polygon", "polygon"],
      ],
      [
        "pattern",
        (host) =>
          applyEditPattern(host, {
            patternId: recordOf("pattern"),
            columns: 4,
          }),
        3,
        ["group", "polygon", "polygon", "polygon"],
      ],
    ])(
      "%s: one operation, one undo step, no walk",
      async (feature, update, copies, nodes) => {
        const { work, undoSteps, result, added, selected, restored } =
          await countedWrite(w, `${feature} update`, [], update);
        expect(result).toHaveLength(copies);
        // As found: a batch of 20 to 39 operations, built from two walks of
        // the document.
        expect(work.mutations).toEqual([{ op: "updateRecipe", ops: 1 }]);
        expect(undoSteps).toBe(1);
        // The copies in a new group, the group selected; one undo restores
        // the document.
        expect(added.sort()).toEqual(nodes);
        expect(selected.map((s) => s.kind)).toEqual(["group"]);
        expect(restored).toBe(true);
        expect(work.count("document.getMetadata")).toBe(0);
        // To find the group that is selected.
        expect(work.count("document.tree")).toBe(1);
      },
    );

    it("objects on a path, update: nothing is created, nothing of the document is read", async () => {
      const { work, undoSteps, result } = await countedWrite(
        w,
        "objects on path update",
        [],
        (host) =>
          applyUpdateObjectsOnPath(host, {
            onPathId: recordOf("objectsOnPath"),
            reverseOrder: true,
          }),
      );
      expect(result).toHaveLength(2);
      expect(work.mutations).toEqual([{ op: "updateRecipe", ops: 1 }]);
      expect(undoSteps).toBe(1);
      expect(work.count("document.getMetadata")).toBe(0);
      expect(work.count("document.tree")).toBe(0);
    });

    it("live paint, fill a second face", async () => {
      const [x, y] = cellOrigin("livePaint", NTH);
      const { work, undoSteps, result, added, restored } = await countedWrite(
        w,
        "live paint fill",
        [],
        (host) =>
          applyFillLivePaintFace(host, {
            groupId: recordOf("livePaint"),
            x: x + 3,
            y: y + 3,
          }),
      );
      expect(result).toHaveLength(1);
      // insert, bind, fill, stroke, face link. As found: TWO batches (1,
      // then 3) and 2 undo steps. The sixth puts the fill under the
      // group's strokes (draw ADR 378).
      expect(work.mutations).toEqual([{ op: "batch", ops: 6 }]);
      expect(undoSteps).toBe(1);
      expect(added).toEqual(["polygon"]);
      expect(restored).toBe(true);
      // TARGET 0 — the recipe can name its fills.
      expect(work.count("document.getMetadata")).toBe(LEAVES * perLeaf);
      // The link walk's. As found: 3 — the walk's and the before/after
      // diff. TARGET 0.
      expect(work.count("document.tree")).toBe(1);
      // The point query, then the full arrangement for the same two
      // members. TARGET 1.
      expect(work.count("document.planarRegions")).toBe(2);
    });

    it("live paint, regenerate one group", async () => {
      const { work, undoSteps, result, added, restored } = await countedWrite(
        w,
        "live paint regenerate",
        [],
        (host) =>
          applyRegenerateLivePaint(host, { groupId: recordOf("livePaint") }),
      );
      expect(result).toEqual({ rebuilt: 1, dropped: [], asked: [] });
      // insert, put under the strokes, bind, the old fill deleted, fill,
      // stroke, face link. As found: TWO batches (1, then 4) and 2 undo
      // steps.
      expect(work.mutations).toEqual([{ op: "batch", ops: 7 }]);
      expect(undoSteps).toBe(1);
      // One fill out, one in.
      expect(added).toEqual(["polygon"]);
      expect(restored).toBe(true);
      // TARGET 0.
      expect(work.count("document.getMetadata")).toBe(LEAVES * perLeaf);
      // The link walk's. As found: 3. TARGET 0.
      expect(work.count("document.tree")).toBe(1);
    });
  });

  // COVERS: how a MAKE on plain shapes learns what it created: the engine's
  // reply lists it, and the `recipes` lookup sorts it.
  describe("what did this batch create", () => {
    it("THE TARGET IS REAL: the engine's reply already lists what a batch minted", async () => {
      // `minted`: every element the batch created, in order.
      const mark = await undoMark(w);
      const at = (x: number) => ({
        anchor: [x, 2] as [number, number],
        left: [x, 2] as [number, number],
        right: [x, 2] as [number, number],
      });
      const reply = (await w.h.host.editor.client.mutate({
        op: "batch",
        args: {
          ops: [
            {
              op: "insertPath",
              args: {
                pageId: w.pageId,
                anchors: [at(2), at(4), at(6)],
                open: true,
              },
            },
            {
              op: "insertPath",
              args: {
                pageId: w.pageId,
                anchors: [at(8), at(10), at(12)],
                open: true,
              },
            },
          ],
        },
      })) as { kind: string; payload: { minted?: { element: ElementId }[] } };
      expect(reply.kind).toBe("mutationApplied");
      expect(reply.payload.minted).toHaveLength(2);
      expect(await undoStepsSince(w, mark)).toBe(1);
    });

    it.each<[string, (host: BundleHost) => Promise<ElementId[]>, number]>([
      ["makeBlend", (host) => applyMakeBlend(host, { steps: 3 }), 3],
      [
        "makeRepeat",
        (host) =>
          applyMakeRepeat(host, "grid", {
            columns: 3,
            rows: 1,
            spacing: [4, 4],
          }),
        2,
      ],
      [
        "makePattern",
        (host) =>
          applyMakePattern(host, { columns: 3, rows: 1, spacing: [4, 4] }),
        2,
      ],
    ])("%s: one operation, one undo step", async (op, make, copies) => {
      const from = [w.plain[0]!, w.plain[2]!];
      const { work, undoSteps, result, added, selected, restored } =
        await countedWrite(
          w,
          op,
          op === "makeBlend" ? from : from.slice(0, 1),
          make,
        );
      expect(result).toHaveLength(copies);
      // As found: a batch of 12 to 27 operations.
      expect(work.mutations).toEqual([{ op, ops: 1 }]);
      expect(undoSteps).toBe(1);
      expect(added.sort()).toEqual([
        "group",
        ...Array.from({ length: copies }, () => "polygon"),
      ]);
      expect(selected.map((s) => s.kind)).toEqual(["group"]);
      expect(restored).toBe(true);
      expect(work.count("document.getMetadata")).toBe(0);
      // To find the group that is selected.
      expect(work.count("document.tree")).toBe(1);
    });

    it("compound path, release", async () => {
      const pair = [w.plain[0]!, w.plain[1]!];
      const { work, undoSteps, result, added, selected, restored } =
        await countedWrite(
          w,
          "compound release",
          [pair[0]!],
          (host) => applyReleaseCompoundPath(host),
          async () => {
            await w.h.host.selection.set(pair);
            expect(await applyMakeCompoundPath(w.h.host)).toBe(2);
          },
        );
      expect(result).toHaveLength(1);
      expect(work.mutations).toEqual([{ op: "releaseCompoundPath", ops: 1 }]);
      expect(undoSteps).toBe(1);
      // One new piece, selected beside the survivor; one undo restores.
      expect(added).toEqual(["polygon"]);
      expect(selected).toEqual([pair[0]!, result[0]!]);
      expect(restored).toBe(true);
      // As found: 2, the before/after diff.
      expect(work.count("document.tree")).toBe(0);
    });
  });
});

// COVERS: `applyImageTracePlan` in `commands/image-trace.ts` — the same
// tree diff, behind the one flow that needs a placed image, so it runs
// on its own document: the F7 fixture (an inline PNG ring) under the
// same 500 plain shapes. The plan is a REAL trace of the fixture's own
// pixels by the built tracer wasm.
describe("perf budgets — Image Trace over a busy document", () => {
  let w: Workload;

  beforeAll(async () => {
    w = await openWorkload(F7_PLACED_IMAGE);
    await addPlainShapes(w);
  }, 180_000);
  afterAll(() => w?.h.dispose());

  it("committing a traced ring: the reply says what the two inserts created — no tree read", async () => {
    expect(w.refusals).toEqual([]);
    expect(await leafIds(w.h)).toHaveLength(502);

    const engine = await bootTraceEngine();
    const size = F7_PLACED_IMAGE.pixels;
    const source = {
      kind: "rectangle",
      id: F7_PLACED_IMAGE.imageId,
    } as ElementId;
    const plan = tracePlanFor({
      pageId: F7_PLACED_IMAGE.pageId,
      source,
      sourceUri: F7_PLACED_IMAGE.uri,
      result: engine.trace(ringPixels(size), size, size, {
        mode: "bw",
        pathMode: "polygon",
      }),
      pixelToPage: pixelToPageAffine(F7_PLACED_IMAGE.bounds, null, size, size)!,
      scale: 1,
      sourcePixels: [size, size],
      options: TRACE_DEFAULTS,
    });

    const { work, undoSteps, result, added, restored } = await countedWrite(
      w,
      "image trace commit",
      [],
      (host) => applyImageTracePlan(host, plan),
    );
    // One region, two contours: a ring — ONE element once re-merged.
    expect(result).toHaveLength(1);
    expect(added).toEqual(["polygon"]);
    // ONE batch (DRW-6, ADR 360): the record names no region ids, each
    // region carries a marker naming its source instead.
    expect(work.mutations.map((m) => m.op)).toEqual(["batch"]);
    expect(undoSteps).toBe(1);
    expect(restored).toBe(true);
    // What the batch minted comes off the engine's reply. As found: 2 —
    // the before/after diff (3 when a group has to be found too).
    expect(work.count("document.tree")).toBe(0);
    expect(work.count("document.getMetadata")).toBe(1);
  });
});
