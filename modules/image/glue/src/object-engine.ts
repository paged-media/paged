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

// The OBJECT MODEL's half of the engine facade: what an address reads and
// writes in a frame's image, the revision a document stores of it and the
// typed commands are the engine's (image-engine/src/object, image ADR 497),
// so the editor, a headless host and the native application answer the same.
// The doors live in image-js/src/wasm/object_doors.rs.

import type { ObjectValue } from "@paged-media/plugin-api";

interface Owned {
  free(): void;
}

/** A frame held in the engine; only its doors look inside. */
type FrameWasm = Owned;

interface ReadWasm extends Owned {
  readonly state: string;
  readonly code: string;
  readonly json: string;
  readonly bytes: Uint8Array;
}

interface PlanWasm extends Owned {
  frame(): FrameWasm;
  readonly paths: string[];
  part(index: number): Uint8Array;
  readonly picture: Uint8Array;
  readonly placed: string;
  readonly record: string | undefined;
  readonly label: string;
  readonly canvas: string[];
  readonly created: Uint32Array;
}

interface CoverageWasm extends Owned {
  readonly width: number;
  readonly height: number;
  readonly coverage: Uint8Array;
}

interface StoredWasm extends Owned {
  readonly path: string;
  readonly record: Uint8Array;
  readonly label: string;
}

export interface ObjectWasm {
  object_frame_open(
    id: string,
    picture: Uint8Array,
    placed: string,
    label: string,
    record: Uint8Array,
    parts: Uint8Array[],
  ): FrameWasm;
  object_frame_record(frame: FrameWasm): string | undefined;
  object_frame_weight(frame: FrameWasm): number;
  object_frame_list(frame: FrameWasm, kind: string): Uint32Array;
  object_frame_read(
    frame: FrameWasm,
    kind: string,
    layer: number | undefined,
    path: string,
  ): ReadWasm;
  object_frame_plan(
    frame: FrameWasm,
    ops: string,
    blobs: Uint8Array[],
    selection: Uint8Array | undefined,
    width: number,
    height: number,
    refused: string | undefined,
  ): Promise<unknown>;
  object_needs_a_device(why: string): boolean;
  selection_after(
    op: string,
    width: number,
    height: number,
    coverage: Uint8Array,
  ): CoverageWasm | undefined;
  selection_at(
    width: number,
    height: number,
    coverage: Uint8Array,
    w: number,
    h: number,
  ): Uint8Array;
  layers_rerender_smart(ids: Uint32Array): number;
  session_store(
    frame: string,
    rev: number,
    width: number,
    height: number,
    hashes: string[],
    sizes: Uint32Array,
    baked: string,
  ): StoredWasm;
  command_asks(command: string, args: string): string | undefined;
  command_ops(
    command: string,
    args: string,
    width: number,
    height: number,
    next_layer: number,
  ): string | undefined;
}

/** A selection as data: one coverage byte per pixel. */
export interface Coverage {
  width: number;
  height: number;
  coverage: Uint8Array;
}

/** One operation on a frame's image; `layer` is the one its address names,
 *  or the one a mask or a smart object is created on. */
export type FrameOp =
  | {
      op: "create";
      kind: string;
      layer: number | null;
      props: Readonly<Record<string, unknown>>;
    }
  | {
      op: "set";
      kind: string;
      layer: number | null;
      path: string;
      value: unknown;
    }
  | { op: "delete"; kind: string; layer: number | null };

/** What a write leaves: the next frame, and what the document stores. */
export interface FramePlan {
  frame: ImageFrame;
  /** The new parts, the revision's record last. */
  parts: { path: string; bytes: Uint8Array }[];
  /** The picture the frame shows now. */
  picture: Uint8Array;
  /** The value of the frame's marker. */
  label: string;
  /** The canvas operations in it, by name. */
  canvas: string[];
  /** The layer each creation made, or was made on. */
  created: number[];
}

/** A frame's image as the object model holds it. It never changes; a write
 *  gives the next one. */
export interface ImageFrame {
  /** SHA-256 of the picture it shows. */
  readonly placed: string;
  /** The part its revision is stored in, or null. */
  readonly record: string | null;
  /** The bytes of layer data it keeps in the engine. */
  readonly weight: number;
  /** The ids of the layers `kind` names, the top one first. */
  list(kind: string): number[];
  read(kind: string, layer: number | null, path: string): ObjectValue;
  /** Carry `ops` out on a copy and compose its picture. `selection` is
   *  asked for where a filter takes the editor's; absent, there is no
   *  editor session. Rejects with the reason, and nothing was written. */
  plan(
    ops: readonly FrameOp[],
    selection?: () => Coverage | { refused: string },
  ): Promise<FramePlan>;
  /** Let go of it, once a plan that runs on it is done. */
  release(): void;
}

export interface ObjectEngine {
  /** Open frame `id`, which shows `picture`. `label` is its marker's value
   *  and `stored` the revision that names, checked: its record's bytes,
   *  the manifest and the buffers. Throws when it is no picture. */
  openFrame(
    id: string,
    picture: Uint8Array,
    placed: string,
    label: string,
    stored: { record: Uint8Array; parts: Uint8Array[] } | null,
  ): ImageFrame;
  /** `sel` after a canvas operation, or null when that drops it. */
  selectionAfter(op: string, sel: Coverage): Coverage | null;
  /** `sel` on the same image at another size. Throws for another crop. */
  selectionAt(sel: Coverage, width: number, height: number): Uint8Array;
  /** Draw the open stack's smart objects `ids` again; how many were. */
  layersRerenderSmart(ids: readonly number[]): number;
  /** Name a revision: `hashes` and `sizes` are those of `layersExport()`. */
  storeSession(revision: {
    frameId: string;
    rev: number;
    width: number;
    height: number;
    hashes: string[];
    sizes: number[];
    baked: string;
  }): { path: string; record: Uint8Array; label: string };
  /** The image whose facts `commandOps` needs for `command`, or null. */
  commandAsks(command: string, args: unknown): string | null;
  /** The object operations a typed command is, or null for one that acts on
   *  the image open in the editor. Throws when its arguments do not fit. */
  commandOps(
    command: string,
    args: unknown,
    facts: { width: number; height: number; nextLayerId: number },
  ): Record<string, unknown>[] | null;
}

/** `value` as JSON; its byte arrays are left out and named by number. */
function lift(value: unknown): { json: string; blobs: Uint8Array[] } {
  const blobs: Uint8Array[] = [];
  const json = JSON.stringify(value ?? {}, (_key, v: unknown) =>
    v instanceof Uint8Array ? { $bytes: blobs.push(v) - 1 } : v,
  );
  return { json, blobs };
}

/** `json` with the byte arrays put back. */
const lower = (json: string, blobs: readonly Uint8Array[]): unknown =>
  JSON.parse(json, (_key, v: unknown) =>
    v && typeof v === "object" && "$bytes" in v
      ? blobs[(v as { $bytes: number }).$bytes]
      : v,
  );

const USES_THE_SELECTION = /"selection":true/;

export function objectEngine(
  wasm: ObjectWasm,
  /** Ask for a device: false when there is none, or it is in use already. */
  device: () => Promise<boolean>,
): ObjectEngine {
  const read = (r: ReadWasm): ObjectValue => {
    const { state, code, json } = r;
    const bytes = state === "bytes" ? r.bytes : null;
    r.free();
    if (bytes) return { kind: "value", value: bytes };
    if (state === "value") return { kind: "value", value: JSON.parse(json) };
    if (state === "absent") return { kind: "absent" };
    return { kind: "refused", code: code as "failed", reason: json };
  };

  const frame = (held: FrameWasm, placed: string): ImageFrame => {
    let plans = 0;
    let released = false;
    const free = () => {
      if (released && plans === 0) held.free();
    };
    const run = async (
      ops: string,
      blobs: Uint8Array[],
      sel: Coverage | { refused: string } | undefined,
    ): Promise<FramePlan> => {
      const at = sel && "coverage" in sel ? sel : null;
      const plan = (await wasm.object_frame_plan(
        held,
        ops,
        blobs,
        at?.coverage,
        at?.width ?? 0,
        at?.height ?? 0,
        sel && "refused" in sel ? sel.refused : undefined,
      )) as PlanWasm;
      try {
        return {
          frame: frame(plan.frame(), plan.placed),
          parts: plan.paths.map((path, i) => ({ path, bytes: plan.part(i) })),
          picture: plan.picture,
          label: plan.label,
          canvas: plan.canvas,
          created: [...plan.created],
        };
      } finally {
        plan.free();
      }
    };
    return {
      placed,
      record: wasm.object_frame_record(held) ?? null,
      weight: wasm.object_frame_weight(held),
      list: (kind) => [...wasm.object_frame_list(held, kind)],
      read: (kind, layer, path) =>
        read(wasm.object_frame_read(held, kind, layer ?? undefined, path)),
      async plan(ops, selection) {
        const { json, blobs } = lift(ops);
        const sel = USES_THE_SELECTION.test(json) ? selection?.() : undefined;
        plans++;
        try {
          try {
            return await run(json, blobs, sel);
          } catch (err) {
            // Every other step runs on the processor too.
            const why = err instanceof Error ? err.message : String(err);
            if (!wasm.object_needs_a_device(why) || !(await device()))
              throw err;
            return await run(json, blobs, sel);
          }
        } finally {
          plans--;
          free();
        }
      },
      release() {
        released = true;
        free();
      },
    };
  };

  return {
    openFrame: (id, picture, placed, label, stored) =>
      frame(
        wasm.object_frame_open(
          id,
          picture,
          placed,
          label,
          stored?.record ?? new Uint8Array(0),
          stored?.parts ?? [],
        ),
        placed,
      ),
    selectionAfter(op, { width, height, coverage }) {
      const out = wasm.selection_after(op, width, height, coverage);
      if (!out) return null;
      const next = {
        width: out.width,
        height: out.height,
        coverage: out.coverage,
      };
      out.free();
      return next;
    },
    selectionAt: (sel, width, height) =>
      wasm.selection_at(sel.width, sel.height, sel.coverage, width, height),
    layersRerenderSmart: (ids) =>
      wasm.layers_rerender_smart(Uint32Array.from(ids)),
    storeSession(r) {
      const s = wasm.session_store(
        r.frameId,
        r.rev,
        r.width,
        r.height,
        r.hashes,
        Uint32Array.from(r.sizes),
        r.baked,
      );
      const { path, record, label } = s;
      s.free();
      return { path, record, label };
    },
    commandAsks: (command, args) =>
      wasm.command_asks(command, lift(args).json) ?? null,
    commandOps(command, args, { width, height, nextLayerId }) {
      const { json, blobs } = lift(args);
      const ops = wasm.command_ops(command, json, width, height, nextLayerId);
      return ops === undefined
        ? null
        : (lower(ops, blobs) as Record<string, unknown>[]);
    },
  };
}
