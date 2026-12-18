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

// An export's file crosses the worker boundary as bytes. The engine's
// detached door answers the export with its byte field empty and the
// bytes behind `takeDetachedBytes`; the worker puts them, as a
// `Uint8Array`, into the reply's own byte field and lists the buffer for
// transfer (worker/bytes-reply.ts); the client returns that array. No
// `number[]` in JSON text on the way, and the client's results have the
// shape they had.

import { describe, expect, test } from "bun:test";

import { CanvasClient, PROTOCOL_VERSION } from "@paged-media/client";

import {
  DETACHED_REPLY_KINDS,
  answerDetached,
  type DetachedDoor,
} from "../../../src/worker/bytes-reply";

type Listener = (event: { data: unknown }) => void;

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3, 250, 251];

/** What each export answers: reply kind, byte field, the rest of the
 *  payload. */
const EXPORTS: Record<
  string,
  { kind: string; field: string; rest: Record<string, unknown> }
> = {
  exportPdfFinish: {
    kind: "pdfExported",
    field: "pdfBytes",
    rest: { diagnostics: ["one"], findings: [] },
  },
  exportIdml: {
    kind: "idmlExported",
    field: "idmlBytes",
    rest: { lost: [], links: [] },
  },
  exportPaged: { kind: "pagedExported", field: "bytes", rest: {} },
  // v92 — a package's files, one buffer (engine ADR 1392).
  requestPackagePlan: {
    kind: "packagePlan",
    field: "bytes",
    rest: {
      name: "doc",
      files: [
        { path: "doc.idml", offset: 0, size: 4 },
        { path: "Links/a.png", offset: 4, size: 6 },
      ],
      report: { links: [] },
      reportText: "Package report — doc\n",
    },
  },
  exportSwatchLibrary: {
    kind: "swatchLibraryExported",
    field: "aseBytes",
    rest: {},
  },
};

/** A wasm that answers the exports with `file`. With `detached`, through
 *  the detached door (the bytes a view onto a larger "wasm memory", as
 *  the glue hands them out); without, inline as `number[]` only. `calls`
 *  records which door answered. */
function fakeWasm(
  file: number[],
  detached: boolean,
  calls: string[] = [],
): DetachedDoor {
  let held: Uint8Array | undefined;
  const answer = (messageJson: string, inline: boolean): string => {
    const msg = JSON.parse(messageJson) as { seq: number; kind: string };
    const spec = EXPORTS[msg.kind];
    if (!spec) {
      return JSON.stringify({
        seq: msg.seq,
        protocol: PROTOCOL_VERSION,
        kind: "exportPdfFailed",
        payload: { error: `unknown ${msg.kind}` },
      });
    }
    const reply: Record<string, unknown> = {
      seq: msg.seq,
      protocol: PROTOCOL_VERSION,
      kind: spec.kind,
      payload: { ...spec.rest, [spec.field]: inline ? file : [] },
    };
    if (!inline) {
      const memory = new Uint8Array(file.length + 32);
      memory.set(file, 16);
      held = memory.subarray(16, 16 + file.length);
      reply.detached = { field: spec.field, len: file.length };
    }
    return JSON.stringify(reply);
  };
  const door: DetachedDoor = {
    handleMessage(json) {
      calls.push("handleMessage");
      return answer(json, true);
    },
  };
  if (detached) {
    door.handleMessageDetached = (json) => {
      calls.push("handleMessageDetached");
      return answer(json, false);
    };
    door.takeDetachedBytes = () => {
      calls.push("takeDetachedBytes");
      const out = held;
      held = undefined;
      return out;
    };
  }
  return door;
}

/** A worker that answers the channel's exports from `door` the way the
 *  real worker's default lane does: `answerDetached`, posted with its
 *  transfer list (structured clone). `seen` keeps what arrived. */
function exportWorker(door: DetachedDoor, seen: unknown[]): Worker {
  const listeners = new Set<Listener>();
  return {
    postMessage(m: { kind: string; msg?: { kind: string; seq: number } }) {
      if (m.kind !== "channel" || !m.msg) return;
      if (!DETACHED_REPLY_KINDS.has(m.msg.kind)) return;
      const out = answerDetached(door, JSON.stringify(m.msg));
      if (!out) return;
      const data = structuredClone(out.reply, { transfer: out.transfer });
      seen.push(data);
      queueMicrotask(() => {
        for (const l of listeners) l({ data });
      });
    },
    addEventListener(type: string, l: Listener) {
      if (type === "message") listeners.add(l);
    },
    removeEventListener(type: string, l: Listener) {
      if (type === "message") listeners.delete(l);
    },
    terminate() {},
  } as unknown as Worker;
}

const message = (kind: string, seq = 7) =>
  JSON.stringify({ seq, protocol: PROTOCOL_VERSION, kind, payload: {} });

describe("the worker's detached export reply", () => {
  test("every export kind carries a Uint8Array in its own byte field", () => {
    expect([...DETACHED_REPLY_KINDS].sort()).toEqual(
      Object.keys(EXPORTS).sort(),
    );
    for (const [kind, spec] of Object.entries(EXPORTS)) {
      const calls: string[] = [];
      const out = answerDetached(fakeWasm(PDF, true, calls), message(kind))!;
      const reply = out.reply as {
        kind: string;
        seq: number;
        payload: Record<string, unknown>;
        detached?: unknown;
      };
      expect(calls).toEqual(["handleMessageDetached", "takeDetachedBytes"]);
      expect(reply.kind).toBe(spec.kind);
      expect(reply.seq).toBe(7);
      // The door's note does not travel on.
      expect(reply.detached).toBeUndefined();
      const bytes = reply.payload[spec.field];
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect([...(bytes as Uint8Array)]).toEqual(PDF);
      // A view onto wasm memory is copied to a buffer of its own extent,
      // and that buffer is the one listed for transfer.
      expect((bytes as Uint8Array).buffer.byteLength).toBe(PDF.length);
      expect(out.transfer).toEqual([(bytes as Uint8Array).buffer]);
      // The rest of the payload is the engine's.
      for (const [k, v] of Object.entries(spec.rest)) {
        expect(reply.payload[k]).toEqual(v);
      }
    }
  });

  test("a reply without a file passes through unchanged", () => {
    const calls: string[] = [];
    const door = fakeWasm(PDF, true, calls);
    // A refusal: nothing detached, nothing to take.
    door.handleMessageDetached = (json) => {
      calls.push("handleMessageDetached");
      const { seq } = JSON.parse(json) as { seq: number };
      return JSON.stringify({
        seq,
        protocol: PROTOCOL_VERSION,
        kind: "exportPdfFailed",
        payload: { error: "no session" },
      });
    };
    const out = answerDetached(door, message("exportPdfFinish"))!;
    expect(out.transfer).toEqual([]);
    expect(out.reply).toEqual({
      seq: 7,
      protocol: PROTOCOL_VERSION,
      kind: "exportPdfFailed",
      payload: { error: "no session" },
    });
    expect(calls).toEqual(["handleMessageDetached"]);
    // The engine answered nothing.
    door.handleMessageDetached = () => "";
    expect(answerDetached(door, message("exportPdfFinish"))).toBeNull();
  });

  test("a wasm without the door answers inline", () => {
    const calls: string[] = [];
    const out = answerDetached(
      fakeWasm(PDF, false, calls),
      message("exportPaged"),
    )!;
    expect(calls).toEqual(["handleMessage"]);
    expect(out.transfer).toEqual([]);
    expect(
      (out.reply as { payload: { bytes: number[] } }).payload.bytes,
    ).toEqual(PDF);
  });

  test("bytes named but not handed out are an error, not an empty file", () => {
    const door = fakeWasm(PDF, true);
    door.takeDetachedBytes = () => undefined;
    expect(() => answerDetached(door, message("exportPdfFinish"))).toThrow(
      /10 bytes of pdfBytes named, none handed out/,
    );
    const short = fakeWasm(PDF, true);
    short.takeDetachedBytes = () => Uint8Array.from([1, 2]);
    expect(() => answerDetached(short, message("exportIdml"))).toThrow(
      /10 bytes of idmlBytes named, 2 handed out/,
    );
  });
});

describe("the client's exports", () => {
  for (const detached of [true, false]) {
    const lane = detached ? "detached bytes" : "an inline number[]";
    test(`return the same shapes from ${lane}`, async () => {
      const seen: unknown[] = [];
      const client = new CanvasClient({
        workerFactory: () => exportWorker(fakeWasm(PDF, detached), seen),
      });
      const pdf = await client.finishPdfExport(1);
      expect(pdf.bytes).toBeInstanceOf(Uint8Array);
      expect([...pdf.bytes]).toEqual(PDF);
      expect(pdf.diagnostics).toEqual(["one"]);
      expect(pdf.findings).toEqual([]);

      const idml = await client.exportIdml();
      expect(idml.bytes).toBeInstanceOf(Uint8Array);
      expect([...idml.bytes]).toEqual(PDF);
      expect(idml.lost).toEqual([]);
      expect(idml.links).toEqual([]);

      const paged = await client.exportPaged();
      expect(paged).toBeInstanceOf(Uint8Array);
      expect([...paged]).toEqual(PDF);

      const ase = await client.exportSwatchLibrary();
      expect(ase).toBeInstanceOf(Uint8Array);
      expect([...ase]).toEqual(PDF);

      // A package: each file its slice of the one buffer.
      const plan = await client.packagePlan({ name: "doc" });
      expect(plan.files.map((f) => [f.path, [...f.bytes]])).toEqual([
        ["doc.idml", PDF.slice(0, 4)],
        ["Links/a.png", PDF.slice(4)],
      ]);
      expect(plan.reportText).toBe("Package report — doc\n");

      // What crossed the boundary: typed arrays on the detached lane (the
      // client hands the very array on, no copy), `number[]` on the old.
      const crossed = (seen[0] as { payload: { pdfBytes: unknown } }).payload
        .pdfBytes;
      if (detached) {
        expect(crossed).toBeInstanceOf(Uint8Array);
        expect(pdf.bytes).toBe(crossed as Uint8Array);
      } else {
        expect(Array.isArray(crossed)).toBe(true);
      }
    });
  }

  test("a subscriber reads the broadcast reply's bytes as before", async () => {
    const client = new CanvasClient({
      workerFactory: () => exportWorker(fakeWasm(PDF, true), []),
    });
    const got: number[][] = [];
    client.subscribe((msg) => {
      if (msg.kind === "pagedExported") {
        // The idioms the reply's consumers use on the `number[]` field.
        got.push([...Uint8Array.from(msg.payload.bytes)]);
        got.push([...new Uint8Array(msg.payload.bytes)]);
        expect(msg.payload.bytes.length).toBe(PDF.length);
      }
    });
    await client.exportPaged();
    expect(got).toEqual([PDF, PDF]);
  });
});
