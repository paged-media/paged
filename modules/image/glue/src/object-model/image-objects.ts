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

// paged.image's OBJECT MODEL (ADR 323): every image frame's layer stack
// as addressable, typed objects that a data binding, a script or a panel
// field reads and writes through `host.objects`. The kinds are in kinds.ts.
//
// What a path reads and writes is the ENGINE's (image-engine/src/object,
// image ADR 497), the same code the native application answers with: this
// file finds the frames, hands over their pictures and stored revisions,
// and writes back what a plan leaves.
//
// HEADLESS by construction: a frame is read from what the document holds of
// it, never through the engine's one layer slot (which the interactive
// session owns).
//
// WRITES use the image session store's own label-hash pattern
// (session-store.ts): content-addressed parts, then ONE engine batch that
// places the new composite and moves the frame's
// `x-paged:media.paged.image` marker to the new revision. Undo reverts both
// in one step; the previous revision's parts are still there.

import type {
  Address,
  BundleHost,
  ElementId,
  ObjectKindContribution,
  ObjectOp,
  ObjectValue,
  ObjectWrite,
  PartChange,
  SceneTreeNode,
} from "@paged-media/plugin-api";

import {
  escapeLabelValue,
  fromElementId,
  parseAddress,
} from "@paged-media/plugin-sdk";
import { documentStays, hostHere, sha256Hex } from "@paged-media/helpers";

import type {
  Coverage,
  FrameOp,
  FramePlan,
  ImageFrame,
  ObjectEngine,
} from "../object-engine";
import { MARKER_KEY, parseMarker, readSession } from "../session-store";
import {
  activeDocument,
  forget,
  nothingHeld,
  remember,
  type Read,
} from "./held";
import {
  imageAddress,
  KIND_CONTENT,
  KIND_PREFIX,
  KIND_ROWS,
  KIND_TITLES,
  layerAddress,
  parseImageAddress,
  PLUGIN_ID,
  type ImageKind,
} from "./kinds";

/** The editor session's selection for a frame, as `filterRegion`'s
 *  `selection: true` reads it: the coverage bytes at the size of the
 *  image it was made on (the open image's live selection, or the one the
 *  session kept when that frame's image closed), or why there is none
 *  to use. Absent headless. */
export type SelectionSource = (
  frameId: string,
  /** The stored revision the frame shows now (its marker's record; null
   *  when it carries none): a selection the session kept is used only on
   *  the revision it was made on, or one a canvas operation it followed
   *  made from it. */
  record: string | null,
) => Coverage | { refused: string };

/** Canvas operations (by name) committed on a frame through the object
 *  model, from stored revision `from` to `to`: the session carries the
 *  selection it kept for the frame along. Absent headless. */
export type SelectionFollow = (
  frameId: string,
  from: string | null,
  to: string,
  ops: readonly string[],
) => void;

class Refused extends Error {}

const why = (err: unknown) => (err instanceof Error ? err.message : `${err}`);

const refused = (reason: string): ObjectValue => ({
  kind: "refused",
  code: "unknownAddress",
  reason,
});

/** Counts the store's own work, so the perf spec can hold it to budgets. */
export interface ImageObjectCounters {
  treeReads: number;
  placedReads: number;
  sessionReads: number;
  /** Planner calls (one per `host.objects` batch, whatever its kinds). */
  plans: number;
}

export interface ImageObjects {
  kinds: ObjectKindContribution[];
  /** The PLUGIN-level planner (`ObjectModelContribution.batch`): every op
   *  of a batch on any of the five kinds, in one plan per frame — layers,
   *  masks, adjustments and smart objects share one stack. */
  batch(ops: readonly ObjectOp[]): Promise<ObjectWrite>;
  counters: ImageObjectCounters;
  /** Forget what was validated (the document changed). */
  invalidate(): void;
  dispose(): void;
}

const ITEM_KINDS = new Set(["rectangle", "oval", "polygon"]);

/** A page item that could hold an image. */
interface Candidate {
  id: string;
  element: ElementId;
  marker: string | null;
  /** The groups it lies in. */
  within: string[];
}

/** Build the five kinds over `host`. `engine` starts lazily; no GPU is
 *  requested here unless a picture cannot be composed without one. */
export function createImageObjects(
  host: BundleHost,
  engine: () => Promise<ObjectEngine>,
  selection?: SelectionSource,
  selectionFollow?: SelectionFollow,
): ImageObjects {
  const counters: ImageObjectCounters = {
    treeReads: 0,
    placedReads: 0,
    sessionReads: 0,
    plans: 0,
  };
  let held = nothingHeld(host);
  const start = () => {
    forget(held);
    held = nothingHeld(host);
  };
  const read = (): Read => {
    if (held.of !== activeDocument(host)) start();
    return { host: hostHere(host), held };
  };
  const invalidate = () => {
    held.validated.clear();
    held.notImages.clear();
    held.tree = null;
  };
  const subs = [
    host.document.onDidChange(() => invalidate()),
    host.document.onDidOpen(start),
  ];

  const tree = ({ host, held }: Read) => {
    if (!held.tree) {
      counters.treeReads++;
      held.tree = host.document.tree();
      // A tree is good for one turn of work; the next read sees edits.
      void held.tree.finally(() => setTimeout(() => (held.tree = null), 0));
    }
    return held.tree;
  };

  async function frames(from: Read): Promise<Candidate[]> {
    const out: Candidate[] = [];
    const walk = (nodes: readonly SceneTreeNode[], within: string[]) => {
      for (const n of nodes) {
        const element = n.id as ElementId | null | undefined;
        const id = typeof element?.id === "string" ? element.id : null;
        if (element && id && ITEM_KINDS.has(element.kind)) {
          const label = n.pluginMetadata?.find((e) => e.key === MARKER_KEY);
          out.push({ id, element, marker: label?.value ?? null, within });
        }
        // Groups scope their members. Page / spread scopes never reach
        // `list`: the registry resolves them through `hostOf`.
        if (n.children) walk(n.children, id ? [...within, id] : within);
      }
    };
    walk(await tree(from), []);
    return out;
  }

  const findFrame = async (from: Read, id: string) =>
    (await frames(from)).find((f) => f.id === id) ?? null;

  async function candidate(from: Read, frameId: string): Promise<Candidate> {
    const found = await findFrame(from, frameId);
    if (!found)
      throw new Refused(`no page item ${frameId} that can hold an image`);
    return found;
  }

  const load = async (from: Read, frameId: string) =>
    open(from, await candidate(from, frameId));

  async function open(
    { host, held }: Read,
    { id, marker }: Candidate,
  ): Promise<ImageFrame> {
    const key = frameKey(id, marker);
    const valid = held.validated.has(key) && held.cache.get(key);
    if (valid) return valid;
    if (held.notImages.has(id))
      throw new Refused(`page item ${id} has no placed image`);
    counters.placedReads++;
    const picture = await host.assets.getPlacedImage(id);
    if (!picture) {
      held.notImages.add(id);
      throw new Refused(`page item ${id} has no placed image`);
    }
    const placed = await sha256Hex(picture.bytes);
    const hit = () => {
      const frame = held.cache.get(key);
      if (frame?.placed !== placed) return null;
      held.validated.add(key);
      return frame;
    };
    const known = hit();
    if (known) return known;
    // The stored layers are restored only when the frame shows exactly what
    // that revision baked: otherwise the image was changed outside
    // paged.image and opens flat.
    const at = marker ? parseMarker(marker) : null;
    let stored: { record: Uint8Array; parts: Uint8Array[] } | null = null;
    if (at?.record && at.baked === placed) {
      counters.sessionReads++;
      const s = await readSession(host.parts, at.record);
      if (s.ok) stored = { record: s.raw, parts: [s.manifest, ...s.buffers] };
    }
    const e = await engine();
    const opened = hit();
    if (opened) return opened;
    const frame = e.openFrame(id, picture.bytes, placed, marker ?? "", stored);
    remember(held, key, frame);
    held.validated.add(key);
    return frame;
  }

  async function get(address: Address, path: string): Promise<ObjectValue> {
    const a = parseImageAddress(address);
    if (!a) return refused(`${address} is not a paged.image address`);
    try {
      return (await load(read(), a.frameId)).read(a.kind, a.layerId, path);
    } catch (err) {
      return refused(why(err));
    }
  }

  async function list(
    kind: ImageKind,
    within: string | undefined,
  ): Promise<Address[]> {
    const from = read();
    let all = await frames(from);
    if (within !== undefined && within !== "doc") {
      const id = frameOf(within);
      if (id === undefined) return [];
      all = all.filter((f) => f.id === id || f.within.includes(id));
    }
    const out: Address[] = [];
    for (const f of all) {
      let frame: ImageFrame;
      try {
        frame = await open(from, f);
      } catch {
        continue; // not an image frame
      }
      if (kind === "image") out.push(imageAddress(f.id));
      else
        for (const layer of frame.list(kind))
          out.push(layerAddress(kind, f.id, layer));
    }
    return out;
  }

  /** Plan every op (on ANY of this plugin's kinds) into ONE write: one
   *  plan per frame, its ops in batch order. */
  async function plan(ops: readonly ObjectOp[]): Promise<ObjectWrite> {
    counters.plans++;
    const from = read();
    const stays = documentStays(host);
    try {
      const targets = ops.map(targetOf);
      const planned: Planned[] = [];
      for (const frameId of new Set(targets.map((t) => t.frameId))) {
        const item = await candidate(from, frameId);
        const base = await open(from, item);
        const record = base.record;
        const plan = await base.plan(
          targets.filter((t) => t.frameId === frameId).map((t) => t.op),
          selection && (() => selection(frameId, record)),
        );
        planned.push({
          frameId,
          element: item.element,
          record,
          placed: base.placed,
          plan,
        });
      }
      const created: Address[] = [];
      const ids = new Map(planned.map((p) => [p.frameId, [...p.plan.created]]));
      for (const { frameId, op } of targets)
        if (op.op === "create")
          created.push(
            layerAddress(
              op.kind as Exclude<ImageKind, "image">,
              frameId,
              ids.get(frameId)!.shift()!,
            ),
          );
      const write = await commit(from, stays, planned, created);
      // The caller commits a plan to the document on screen: one made from
      // another document's layers must not reach it.
      if (!stays()) throw new Refused("another document has come on screen");
      return write;
    } catch (err) {
      return { kind: "rejected", reason: why(err) };
    }
  }

  async function commit(
    from: Read,
    stays: () => boolean,
    planned: readonly Planned[],
    created: Address[],
  ): Promise<ObjectWrite> {
    const parts: PartChange[] = [];
    const mutations: Array<{ op: string; args: Record<string, unknown> }> = [];
    const labels: Array<{ element: ElementId; value: string }> = [];
    const have = new Set(await from.host.parts.list("px/"));
    for (const { frameId, element, placed, plan } of planned) {
      for (const part of plan.parts)
        if (!have.has(part.path)) {
          have.add(part.path);
          parts.push(part);
        }
      if (plan.frame.placed !== placed)
        mutations.push({
          op: "replaceImageBytes",
          args: { elementId: frameId, bytes: Array.from(plan.picture) },
        });
      labels.push({ element, value: plan.label });
      // The frame this write leaves, under the marker it will carry: not
      // used if the commit never lands (its marker never appears).
      const key = frameKey(frameId, escapeLabelValue(plan.label));
      remember(from.held, key, plan.frame);
    }
    const [first, ...rest] = labels;
    if (!first) throw new Refused("nothing to write");
    // What listens to the write reads the labels it leaves.
    from.held.tree = null;
    // The registry sets the FIRST frame's marker; any further frame's
    // goes in the same batch (one undo step for all of them).
    for (const l of rest)
      mutations.push({
        op: "setPluginMetadata",
        args: {
          elementId: l.element,
          key: MARKER_KEY,
          value: escapeLabelValue(l.value),
          caller: PLUGIN_ID,
        },
      });
    // Once the write committed, the session's kept selections follow its
    // canvas operations (it writes nothing, so the step stays as it is).
    const turned = planned.filter((p) => p.plan.canvas.length > 0);
    const followUp =
      selectionFollow && turned.length > 0
        ? async () => {
            if (!stays()) return;
            for (const { frameId, record, plan } of turned)
              selectionFollow(frameId, record, plan.frame.record!, plan.canvas);
          }
        : undefined;
    const state = {
      parts,
      // The canonical item address (`rectangle:<id>`), never the `frame:`
      // alias: the frame's element id carries its kind.
      host: fromElementId(first.element),
      labelKey: MARKER_KEY,
      labelValue: first.value,
      created,
      ...(followUp ? { followUp } : {}),
    };
    return mutations.length > 0
      ? { kind: "both", mutations: mutations as never, ...state }
      : { kind: "state", ...state };
  }

  const kinds: ObjectKindContribution[] = (
    Object.keys(KIND_ROWS) as ImageKind[]
  ).map((kind) => ({
    kind,
    title: KIND_TITLES[kind],
    schema: KIND_ROWS[kind],
    ...(KIND_CONTENT[kind] ? { content: KIND_CONTENT[kind] } : {}),
    // Async: the canonical address needs the frame's item kind, which
    // only the scene tree knows. Also how the registry scopes
    // `page:#n > plugin:media.paged.image/layer`.
    async hostOf(address: Address) {
      const a = parseImageAddress(address);
      const found = a ? await findFrame(read(), a.frameId) : null;
      return found ? fromElementId(found.element) : null;
    },
    list: (q) => list(kind, q.within),
    get,
    // The fallback for a registry without the plugin-level `batch`
    // (pre-0.2.43): one kind per plan.
    set: (address, path, v) => plan([{ op: "set", address, path, value: v }]),
    batch: (ops) => plan(ops),
  }));

  return {
    kinds,
    batch: plan,
    counters,
    invalidate,
    dispose() {
      for (const s of subs) s.dispose();
      invalidate();
      forget(held);
    },
  };
}

/** One frame's part of a write: what it showed, and the plan. */
interface Planned {
  frameId: string;
  element: ElementId;
  record: string | null;
  placed: string;
  plan: FramePlan;
}

const frameKey = (frameId: string, marker: string | null) =>
  `${frameId}|${marker ?? ""}`;

/** The page item an address names, or one of this plugin's lies on. */
function frameOf(address: Address): string | undefined {
  const a = parseAddress(address);
  return a?.kind === "item" || a?.kind === "frame"
    ? a.id
    : parseImageAddress(address)?.frameId;
}

/** The frame an op is on, and the op as the engine takes it. */
function targetOf(op: ObjectOp): { frameId: string; op: FrameOp } {
  if (op.op === "create") {
    const kind = op.kind.startsWith(KIND_PREFIX)
      ? op.kind.slice(KIND_PREFIX.length)
      : "";
    if (!(kind in KIND_ROWS))
      throw new Refused("create names no paged.image kind");
    const frameId = op.within ? frameOf(op.within) : undefined;
    if (!frameId)
      throw new Refused(`create ${kind} needs within: an image or its frame`);
    // A mask or a smart object names the LAYER it goes on.
    const layer = parseImageAddress(op.within!)?.layerId ?? null;
    return {
      frameId,
      op: { op: "create", kind, layer, props: op.props ?? {} },
    };
  }
  if (op.op !== "set" && op.op !== "delete")
    throw new Refused(`${op.op} is not a write`);
  const a = parseImageAddress(op.address);
  if (!a) throw new Refused(`${op.address} is not a paged.image address`);
  const at = { kind: a.kind, layer: a.layerId };
  return {
    frameId: a.frameId,
    op:
      op.op === "set"
        ? { op: "set", ...at, path: op.path, value: op.value }
        : { op: "delete", ...at },
  };
}
