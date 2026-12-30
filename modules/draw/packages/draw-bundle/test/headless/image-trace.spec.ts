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

// IMAGE TRACE through the real tracer wasm and the real engine: what the
// commands of the editor add to the engine's `traceImage` (engine ADR 1560).
// The kernel has its tests in `paged-trace`, the operation in `paged-canvas`.
// Here:
//   (1) the kernel behind the module's boundary, and its caps;
//   (2) a holed region prints with its hole: the PDF is read, since an anchor
//       table cannot tell a ring from a coin;
//   (3) the picture is traced in a worker when the host has one, and by the
//       engine when not, to the same artwork in the same one undo step. The
//       worker is the real worker entry behind an in-memory stand-in for the
//       worker REALM: the headless harness takes no worker backend. The
//       stand-in clones every message WITH its transfer list, so a pixel
//       buffer that was handed over really is gone on the sender's side.

import { inflateSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, beforeAll, afterAll } from "bun:test";
import { waitFor } from "@paged-media/test-kit";
import { applyAffine } from "@paged-media/vector-geometry";

import type {
  BundleHost,
  CommandContribution,
  ElementId,
  ShownPicture,
} from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  applyImageTrace,
  applyRetraceImage,
  bootTraceEngine,
  imageTraces,
  traceBudget,
  DEFAULT_TRACE_PIXELS,
  IMAGE_TRACE_COMMAND_ID,
  type TraceEngine,
  type Traced,
} from "../../src";
import {
  answerTraceRequest,
  openTraceSession,
  TRACE_WORKER_MODULE,
  workerSession,
  type TraceWorkerReply,
  type TraceWorkerRequest,
} from "../../src/trace-engine";
import {
  serveTraceRequests,
  type TraceWorkerScope,
} from "../../src/trace-worker";
import {
  F7_PLACED_IMAGE,
  placedImageWith,
  ringPixels,
} from "../fixtures/corpus";
import { openHost } from "./host";
import { standInWorkers } from "./stand-in-workers";
import { oneDocument } from "../one-document";

const IMAGE = { kind: "rectangle", id: F7_PLACED_IMAGE.imageId } as ElementId;
const SPARE = { kind: "polygon", id: "uspare" } as ElementId;

/** A picture of 48 pixels that fills a frame of its own size. */
const WHOLE: ShownPicture = { size: [48, 48], frame: [0, 0, 48, 48] };
const INK = { mode: "bw", pathMode: "polygon" } as const;

/** Every leaf element id in the scene tree. */
async function leafIds(h: HeadlessHost): Promise<string[]> {
  const out: string[] = [];
  const walk = (nodes: { id?: { id?: unknown }; children?: unknown[] }[]) => {
    for (const node of nodes) {
      const children = (node.children ?? []) as never[];
      if (children.length > 0) walk(children);
      else if (node.id && typeof node.id.id === "string") out.push(node.id.id);
    }
  };
  walk((await h.host.document.tree()) as never);
  return out.sort();
}

// ------------------------------------------------------- export helper
// The headless host's PDF export (`exportDocument("pdf")`, the loop the
// documents door runs). Same helper shape as the compound-path spec, for
// the same reason: an anchor table cannot prove a hole, a rendered
// artifact can.

/**
 * The page CONTENT stream, inflated.
 *
 * NOT "the first stream in the file" — the compound-path spec can assume
 * that because its fixture has no images, but F7 places a real PNG, so
 * the first `/Length` stream in this PDF is the image XObject's PIXELS.
 * Every deflate stream is inflated and the ones that read as page content
 * (they open a `q` graphics block) are joined.
 */
async function pdfContentStream(h: HeadlessHost): Promise<string> {
  // The host's PDF export door (`exportPdfSession`, the one loop).
  const { bytes } = await h.exportDocument("pdf");
  const text = new TextDecoder("latin1").decode(bytes);
  const found: string[] = [];
  const re = /\/Length (\d+)[^>]*>>\s*stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const length = Number(m[1]);
    const start = m.index + m[0].length;
    let inflated: string;
    try {
      inflated = new TextDecoder("latin1").decode(
        inflateSync(bytes.subarray(start, start + length)),
      );
    } catch {
      continue; // not a deflate stream
    }
    if (/(^|\n)q\r?\n/.test(inflated)) found.push(inflated);
  }
  if (found.length === 0) throw new Error("no page content stream in the PDF");
  return found.join("\n");
}

/** The vertex rings of every subpath built inside ONE `q … Q` block. */
function subpathsOf(block: string): [number, number][][] {
  const rings: [number, number][][] = [];
  let cur: [number, number][] | null = null;
  for (const raw of block.split("\n")) {
    const m = /^((?:-?[\d.]+\s+)+)([a-zA-Z]+\*?)$/.exec(raw.trim());
    if (!m) continue;
    const n = m[1].trim().split(/\s+/).map(Number);
    switch (m[2]) {
      case "m":
        cur = [[n[0], n[1]]];
        rings.push(cur);
        break;
      case "l":
        cur?.push([n[0], n[1]]);
        break;
      case "c":
        cur?.push([n[4], n[5]]);
        break;
      default:
        break;
    }
  }
  return rings;
}

const ringArea = (ring: [number, number][]): number => {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return sum / 2;
};

/** Every FILLED (`f`) paint block of the content stream, with its
 *  subpath rings. */
function filledBlocks(stream: string): [number, number][][][] {
  return stream
    .split(/\nq\n/)
    .slice(1)
    .filter((b) => /^f$/m.test(b))
    .map(subpathsOf);
}

/** The real headless host with a worker door laid over it, and its log
 *  captured. (The harness itself cannot be given a worker backend.) */
function hostWith(
  host: BundleHost,
  workers: BundleHost["workers"] | null,
  logs: string[] = [],
): BundleHost {
  const note =
    (level: string) =>
    (...args: unknown[]): void =>
      void logs.push(`${level}: ${args.map(String).join(" ")}`);
  return oneDocument(
    new Proxy(host, {
      get(target, prop, receiver) {
        if (prop === "log") {
          return {
            debug: note("debug"),
            info: note("info"),
            warn: note("warn"),
            error: note("error"),
          };
        }
        if (workers) {
          if (prop === "workers") return workers;
          if (prop === "supports") {
            return (feature: string) =>
              feature === "workers@1" ? true : target.supports(feature);
          }
        }
        return Reflect.get(target, prop, receiver);
      },
    }),
  );
}

/** One page: the frame with the ring, and a plain polygon. */
async function opened(): Promise<HeadlessHost> {
  const h = await openHost();
  await h.load(F7_PLACED_IMAGE.bytes());
  h.loadBundle(drawBundle);
  return h;
}

/** `host` without the feature `gone`. */
const without = (host: BundleHost, gone: string): BundleHost =>
  new Proxy(host, {
    get(target, prop, receiver) {
      if (prop === "supports")
        return (f: string) => f !== gone && target.supports(f as never);
      return Reflect.get(target, prop, receiver);
    },
  });

const ringOf = (engine: TraceEngine): Traced =>
  engine.trace(ringPixels(48), 48, 48, WHOLE, INK);

describe("the tracer behind the module's boundary", () => {
  let engine: TraceEngine;
  beforeAll(async () => {
    engine = await bootTraceEngine();
  }, 60_000);

  it("a ring is one shape with its hole, in the space of the frame", () => {
    const { size, scale, truncated, shapes } = ringOf(engine);
    expect([size, scale, truncated]).toEqual([[48, 48], 1, 0]);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.color).toEqual([0, 0, 0]);
    expect(shapes[0]!.contours).toHaveLength(2);
    expect(Math.min(...shapes[0]!.contours[0]!)).toBe(8);
    expect(Math.max(...shapes[0]!.contours[0]!)).toBe(40);
  });

  it("a preset's name and the budget are for the reader, not the kernel", () => {
    const options = { ...INK, preset: "default", maxTracePixels: 1 } as const;
    const out = engine.trace(ringPixels(48), 48, 48, WHOLE, options);
    expect(out).toEqual(ringOf(engine));
  });

  it("the caps come from the wasm, and a budget is clamped to them", () => {
    const limits = engine.limits();
    expect(limits).toEqual({ maxDimension: 4096, maxPixels: 4_194_304 });
    expect(traceBudget(limits).maxPixels).toBe(DEFAULT_TRACE_PIXELS);
    expect(traceBudget(limits, 1e9).maxPixels).toBe(limits.maxPixels);
    expect(traceBudget(limits, 10.7).maxPixels).toBe(10);
  });
});

describe("Image Trace on a document", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await opened();
  }, 60_000);
  afterAll(() => h?.dispose());

  const trace = async (payload: unknown) => {
    await h.host.selection.set([IMAGE]);
    return applyImageTrace(h.host, payload);
  };

  it("a selection that is not one placed picture is refused", async () => {
    const before = await leafIds(h);
    for (const selection of [[], [IMAGE, SPARE], [SPARE]]) {
      await h.host.selection.set(selection);
      expect(await applyImageTrace(h.host)).toEqual([]);
    }
    expect(await leafIds(h)).toEqual(before);
  });

  it("the hole prints: the PDF paints one path of two opposite contours", async () => {
    const before = await leafIds(h);
    expect(
      filledBlocks(await pdfContentStream(h)).every((b) => b.length === 1),
    ).toBe(true);
    expect(await trace(INK)).toHaveLength(1);
    const after = filledBlocks(await pdfContentStream(h));
    const compound = after.filter((b) => b.length === 2);
    expect(compound).toHaveLength(1);
    const [outer, inner] = compound[0]!.map(ringArea) as [number, number];
    expect(Math.sign(outer)).toBe(-Math.sign(inner));
    expect(Math.abs(outer)).toBeCloseTo(32 * 32 * 25, -1);
    expect(Math.abs(inner)).toBeCloseTo(12 * 12 * 25, -1);
    await h.host.document.undo();
    expect(await leafIds(h)).toEqual(before);
  });

  it("several regions are a group, which is selected", async () => {
    const made = await trace({ mode: "color", ignoreWhite: false });
    expect(made.length).toBeGreaterThanOrEqual(2);
    expect(h.host.selection.get().map((id) => id.kind)).toEqual(["group"]);
    const [found] = await imageTraces(h.host, h.host.selection.get());
    expect(found).toMatchObject({ item: IMAGE, edited: 0, removed: 0 });
    expect(found!.regions).toEqual(made);
    await h.host.document.undo();
  });

  it("Image Trace keeps a trace that is there; Re-trace takes its place", async () => {
    const before = await leafIds(h);
    const [first] = await trace(INK);
    const [copy] = await trace(INK);
    expect(await leafIds(h)).toEqual(
      [...before, first!.id, copy!.id].map(String).sort(),
    );
    const again = await applyRetraceImage(h.host, { preset: "silhouettes" });
    expect(again).toHaveLength(1);
    expect(await leafIds(h)).toEqual(
      [...before, first!.id, again[0]!.id].map(String).sort(),
    );
    const [found] = await imageTraces(h.host, [IMAGE]);
    expect(found!.preset).toBe("silhouettes");
    for (let i = 0; i < 3; i++) await h.host.document.undo();
    expect(await leafIds(h)).toEqual(before);
  });

  it("a trace edited by hand is left alone until that is asked for", async () => {
    const [made] = await trace(INK);
    await h.host.document.mutate({
      op: "setElementProperty",
      args: {
        elementId: made!,
        path: "frameOpacity",
        value: { type: "length", value: 50 },
      },
    });
    expect(await applyRetraceImage(h.host, {})).toEqual([]);
    const [kept] = await imageTraces(h.host, [IMAGE]);
    expect(kept).toMatchObject({ edited: 1, regions: [made] });
    const again = await applyRetraceImage(h.host, { replaceEdited: true });
    expect(again).toHaveLength(1);
    for (let i = 0; i < 3; i++) await h.host.document.undo();
  });

  it("the command says what its result is", async () => {
    const rec = h.contributions.find(
      (c) => c.kind === "command" && c.id === IMAGE_TRACE_COMMAND_ID,
    );
    const command = rec!.value as CommandContribution;
    expect(command.title).toContain("Re-trace rebuilds it");
    expect(command.title).toContain("ordinary artwork");
    expect(command.category).toBe("Image");
    const before = await leafIds(h);
    await h.host.selection.set([]);
    await command.handler({} as never, { mode: "bw" } as never);
    expect(await leafIds(h)).toEqual(before);
  });
});

describe("Image Trace off the calling thread", () => {
  let engine: TraceEngine;
  let h: HeadlessHost;
  beforeAll(async () => {
    engine = await bootTraceEngine();
    h = await opened();
  }, 60_000);
  afterAll(() => h?.dispose());

  describe("the worker's side of the protocol", () => {
    it("answers the caps and a trace against the real wasm — the trace as the kernel's own JSON", () => {
      expect(answerTraceRequest(engine, { id: 7, kind: "limits" })).toEqual({
        id: 7,
        ok: true,
        kind: "limits",
        limits: engine.limits(),
      });
      const pixels = ringPixels(48);
      const reply = answerTraceRequest(engine, {
        id: 8,
        kind: "trace",
        pixels: pixels.buffer,
        byteOffset: pixels.byteOffset,
        byteLength: pixels.byteLength,
        width: 48,
        height: 48,
        shown: WHOLE,
        options: INK,
      });
      expect(reply.ok && reply.kind === "trace").toBe(true);
      const json = (reply as Extract<TraceWorkerReply, { kind: "trace" }>).json;
      expect(typeof json).toBe("string");
      expect(JSON.parse(json)).toEqual(ringOf(engine));
    });

    it("a kernel REFUSAL is an answer carrying the kernel's own words — never a throw the other side cannot see", () => {
      const short = new Uint8Array(16);
      let thrown = "";
      try {
        engine.trace(short, 48, 48, WHOLE);
      } catch (err) {
        // The wasm throws its refusal as a bare string.
        thrown = err instanceof Error ? err.message : String(err);
      }
      expect(thrown).toContain("expected 9216 RGBA bytes, got 16");
      expect(
        answerTraceRequest(engine, {
          id: 9,
          kind: "trace",
          pixels: short.buffer,
          byteOffset: 0,
          byteLength: short.byteLength,
          width: 48,
          height: 48,
          shown: WHOLE,
        }),
      ).toEqual({ id: 9, ok: false, error: thrown });
    });

    it("the worker ENTRY boots its own engine and answers every request once, in arrival order", async () => {
      const replies: TraceWorkerReply[] = [];
      const scope: TraceWorkerScope = {
        onmessage: null,
        postMessage: (message) =>
          void replies.push(message as TraceWorkerReply),
      };
      serveTraceRequests(scope);
      const pixels = ringPixels(48);
      scope.onmessage!({
        data: {
          id: 1,
          kind: "trace",
          pixels: pixels.buffer,
          byteOffset: 0,
          byteLength: pixels.byteLength,
          width: 48,
          height: 48,
          shown: WHOLE,
          options: INK,
        } satisfies TraceWorkerRequest,
      });
      scope.onmessage!({
        data: { id: 2, kind: "limits" } satisfies TraceWorkerRequest,
      });
      await waitFor(() => expect(replies).toHaveLength(2));
      expect(replies.map((r) => [r.id, r.ok])).toEqual([
        [1, true],
        [2, true],
      ]);
    });

    it("the worker module is not serving on THIS thread just because it was imported", () => {
      // Importing `trace-worker` for its types must wire nothing: only a
      // dedicated worker's global scope gets the message loop.
      expect(
        (globalThis as { onmessage?: unknown }).onmessage ?? null,
      ).toBeNull();
    });
  });

  describe("openTraceSession — which thread, and why", () => {
    it("Image Trace asks for a worker's or for none: the engine traces then", async () => {
      expect(await workerSession(hostWith(h.host, null))).toBeNull();
      const { workers } = standInWorkers();
      const session = await workerSession(hostWith(h.host, workers));
      expect(session?.thread).toBe("worker");
      session?.close();
    });

    it("NO worker backend (this harness): the session is the calling thread, and says so", async () => {
      const logs: string[] = [];
      expect(h.host.supports("workers@1")).toBe(false);
      const session = await openTraceSession(hostWith(h.host, null, logs));
      expect(session.thread).toBe("calling");
      expect(logs.join("\n")).toContain('supports("workers@1") is false');
      expect(await session.limits()).toEqual(engine.limits());
      const pixels = ringPixels(48);
      expect(await session.trace(pixels, 48, 48, WHOLE, INK)).toEqual(
        ringOf(engine),
      );
      // Nothing was handed over: the caller still owns its pixels.
      expect(pixels.byteLength).toBe(48 * 48 * 4);
      session.close();
    });

    it("a host that CAN spawn: the trace runs in the worker, to the SAME result, and the pixels are TRANSFERRED", async () => {
      const { workers, spawned } = standInWorkers();
      const session = await openTraceSession(hostWith(h.host, workers));
      expect(session.thread).toBe("worker");
      // The module asked for is the declared one, by name.
      expect(spawned).toHaveLength(1);
      expect(spawned[0].module).toBe(TRACE_WORKER_MODULE);
      expect(spawned[0].module).toBe("workers/trace.js");
      // The caps came from the WORKER's engine (the handshake).
      expect(await session.limits()).toEqual(engine.limits());

      const pixels = ringPixels(48);
      const buffer = pixels.buffer;
      const result = await session.trace(pixels, 48, 48, WHOLE, INK);
      expect(result).toEqual(ringOf(engine));

      // TRANSFERRED, not copied: the buffer rode the transfer list, and
      // this side no longer has it.
      const trace = spawned[0].posts.find((p) => p.message.kind === "trace")!;
      expect(trace.transfer).toEqual([buffer]);
      expect(buffer.byteLength).toBe(0);
      expect(pixels.byteLength).toBe(0);

      // One worker per session, ended with it.
      expect(spawned[0].terminated).toBe(false);
      session.close();
      expect(spawned[0].terminated).toBe(true);
      session.close(); // idempotent
    });

    it("a Uint8ClampedArray VIEW into a larger buffer traces the view, not the buffer", async () => {
      // What `getImageData` hands back is a clamped array; a view with an
      // offset is the case a transfer could get wrong.
      const ring = ringPixels(48);
      const padded = new Uint8Array(64 + ring.byteLength);
      padded.set(ring, 64);
      const view = new Uint8ClampedArray(padded.buffer, 64, ring.byteLength);
      const { workers } = standInWorkers();
      const session = await openTraceSession(hostWith(h.host, workers));
      expect(await session.trace(view, 48, 48, WHOLE, INK)).toEqual(
        ringOf(engine),
      );
      session.close();
    });

    it("the kernel's refusal crosses the worker boundary with its message intact", async () => {
      const short = (): Uint8Array => new Uint8Array(16);
      const calling = await openTraceSession(hostWith(h.host, null));
      const onThisThread = await calling.trace(short(), 48, 48, WHOLE).then(
        () => "",
        (err: Error) => err.message,
      );
      expect(onThisThread).toContain("expected 9216 RGBA bytes, got 16");

      const { workers } = standInWorkers();
      const session = await openTraceSession(hostWith(h.host, workers));
      await expect(session.trace(short(), 48, 48, WHOLE)).rejects.toThrow(
        onThisThread,
      );
      session.close();
    });

    it("spawn REFUSED (the host knows no such module for this bundle): calling thread, with the host's reason logged", async () => {
      const reason =
        "WorkerBackend: media.paged.draw has no registered worker-module resolver";
      const logs: string[] = [];
      const { workers, spawned } = standInWorkers({ refuse: reason });
      const session = await openTraceSession(hostWith(h.host, workers, logs));
      expect(session.thread).toBe("calling");
      expect(spawned).toHaveLength(0);
      expect(logs.join("\n")).toContain(reason);
      expect(await session.trace(ringPixels(48), 48, 48, WHOLE, INK)).toEqual(
        ringOf(engine),
      );
    });

    it("a worker that never answers (its module failed to load): given up at the boot deadline, terminated, calling thread", async () => {
      const logs: string[] = [];
      const { workers, spawned } = standInWorkers({ serve: () => {} });
      const session = await openTraceSession(hostWith(h.host, workers, logs), {
        bootMs: 20,
      });
      expect(session.thread).toBe("calling");
      expect(spawned[0].terminated).toBe(true);
      expect(logs.join("\n")).toContain("did not answer within 20 ms");
    });

    it("a worker whose wasm will not boot ANSWERS the handshake with the error: terminated, calling thread", async () => {
      const logs: string[] = [];
      const { workers, spawned } = standInWorkers({
        serve: (scope) => {
          scope.onmessage = (event) =>
            scope.postMessage({
              id: (event.data as TraceWorkerRequest).id,
              ok: false,
              error: "expected magic word 00 61 73 6d",
            } satisfies TraceWorkerReply);
        },
      });
      const session = await openTraceSession(hostWith(h.host, workers, logs));
      expect(session.thread).toBe("calling");
      expect(spawned[0].terminated).toBe(true);
      expect(logs.join("\n")).toContain("expected magic word 00 61 73 6d");
    });

    it("close() ends a trace the worker never finished — the only way out of a dead worker", async () => {
      // Answers the handshake, then goes silent: what a worker that died
      // mid-trace looks like through a door with no error channel.
      const { workers, spawned } = standInWorkers({
        serve: (scope) => {
          scope.onmessage = (event) => {
            const request = event.data as TraceWorkerRequest;
            if (request.kind === "limits") {
              scope.postMessage(answerTraceRequest(engine, request));
            }
          };
        },
      });
      const session = await openTraceSession(hostWith(h.host, workers));
      expect(session.thread).toBe("worker");
      const pending = session.trace(ringPixels(48), 48, 48, WHOLE);
      session.close();
      await expect(pending).rejects.toThrow("closed");
      expect(spawned[0].terminated).toBe(true);
    });
  });

  describe("the command, in a worker and without one", () => {
    /** Run the command on `host`, describe what it made, and take it back. */
    const traceAndUndo = async (host: BundleHost) => {
      const before = await leafIds(h);
      await h.host.selection.set([IMAGE]);
      const made = await applyImageTrace(host, INK);
      const now = (await leafIds(h)).filter((id) => !before.includes(id));
      expect(now).toHaveLength(made.length);
      const paths = await Promise.all(
        made.map((id) => h.host.document.pathAnchors(id)),
      );
      await h.host.document.undo();
      expect(await leafIds(h)).toEqual(before);
      return paths.map((p) => [p!.itemTransform, p!.anchors, p!.subpathStarts]);
    };

    it("both make the same artwork in one undo step, and no worker is left", async () => {
      const logs: string[] = [];
      const here = await traceAndUndo(hostWith(h.host, null, logs));
      expect(here).toHaveLength(1);
      expect(logs.join("\n")).not.toContain("in a worker");
      const { workers, spawned } = standInWorkers();
      const there = await traceAndUndo(hostWith(h.host, workers, logs));
      expect(there).toEqual(here);
      expect(logs.join("\n")).toContain("in a worker");
      expect(spawned).toHaveLength(1);
      expect(spawned[0]!.posts.map((p) => p.message.kind)).toEqual([
        "limits",
        "trace",
      ]);
      expect(spawned[0]!.posts[1]!.transfer).toHaveLength(1);
      expect(spawned[0]!.terminated).toBe(true);
    });

    it("a host that cannot decode spawns no worker, and the engine traces", async () => {
      const { workers, spawned } = standInWorkers();
      const host = hostWith(h.host, workers);
      const paths = await traceAndUndo(without(host, "assets.decodeImage@1"));
      expect(paths).toHaveLength(1);
      expect(spawned).toHaveLength(0);
    });

    it("what the tracer refuses is told in its own words, and the worker ends", async () => {
      const { workers, spawned } = standInWorkers({
        serve: (scope) => {
          scope.onmessage = (event) => {
            const request = event.data as TraceWorkerRequest;
            const no: TraceWorkerReply = {
              id: request.id,
              ok: false,
              error: "over the cap",
            };
            scope.postMessage(
              request.kind === "limits"
                ? answerTraceRequest(engine, request)
                : no,
            );
          };
        },
      });
      const logs: string[] = [];
      await h.host.selection.set([IMAGE]);
      const host = hostWith(h.host, workers, logs);
      expect(await applyImageTrace(host)).toEqual([]);
      expect(logs.join("\n")).toContain("over the cap");
      expect(spawned[0]!.terminated).toBe(true);
    });
  });

  describe("what the host needs in order to spawn it", () => {
    const HERE = dirname(fileURLToPath(import.meta.url));

    it("the manifest DECLARES the worker door — an undeclared spawn is refused by the host's gate", () => {
      expect(drawBundle.manifest.capabilities?.workers).toEqual({ max: 2 });
    });

    it("the worker is its own package export, and the wasm it boots ships with the package", () => {
      const file = resolve(HERE, "../../package.json");
      const pkg = JSON.parse(readFileSync(file, "utf8")) as {
        exports: Record<string, unknown>;
        files: string[];
      };
      expect(pkg.exports["./trace-worker"]).toBe("./src/trace-worker.ts");
      // The wasm the worker boots ships beside `src/`, where its
      // `../wasm/…` import points.
      expect(pkg.files).toEqual(expect.arrayContaining(["wasm"]));
    });
  });
});

// The trace lies where the picture is drawn: the frame keeps the picture's
// own `<Image ItemTransform>`, and only what the frame shows is traced. In
// both lanes: the engine's own trace, and the worker's from the plan.
describe("Image Trace of a moved, scaled or cropped picture [plugin-draw.image-trace]", () => {
  /** The page box of what tracing the fixture makes. */
  const traceBox = async (transform: string, inWorker: boolean) => {
    const h = await openHost();
    try {
      await h.load(placedImageWith("placed-transform", transform).bytes());
      h.loadBundle(drawBundle);
      await h.host.selection.set([IMAGE]);
      const { workers } = standInWorkers();
      const host = hostWith(h.host, inWorker ? workers : null);
      const made = await applyImageTrace(host, INK);
      expect(made.length).toBeGreaterThan(0);
      const [found] = await imageTraces(h.host, [IMAGE]);
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const id of made) {
        const r = (await h.host.document.pathAnchors(id))!;
        for (const { anchor } of r.anchors) {
          const [x, y] = applyAffine(r.itemTransform ?? null, ...anchor);
          [x0, y0] = [Math.min(x0, x), Math.min(y0, y)];
          [x1, y1] = [Math.max(x1, x), Math.max(y1, y)];
        }
      }
      return { box: [x0, y0, x1, y1].map(Math.round), size: found!.size };
    } finally {
      h.dispose();
    }
  };

  for (const inWorker of [false, true]) {
    const lane = inWorker ? "in a worker" : "by the engine";

    it(`moved and scaled, ${lane}: the paths cover the ring where it is drawn`, async () => {
      // 48 px at 2 pt a pixel from (150, 130), its ink from pixel 8 to 40.
      const { box, size } = await traceBox("2 0 0 2 150 130", inWorker);
      expect(box).toEqual([166, 146, 230, 210]);
      expect(size).toEqual([48, 48]);
    }, 60_000);

    it(`cropped, ${lane}: only what the frame shows is traced`, async () => {
      // 10 pt a pixel from -60: the frame shows pixels 16 to 40.
      const { box, size } = await traceBox("10 0 0 10 -60 -60", inWorker);
      expect(box).toEqual([100, 100, 340, 340]);
      expect(size).toEqual([24, 24]);
    }, 60_000);
  }
});
