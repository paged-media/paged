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

// The stand-ins for Calibri and Arial (engine ADR 1585): the worker asks for
// a face once, the editor fetches the file that serves it, the client
// registers it for the session, and a PDF waits for it.

import { afterEach, describe, expect, it, vi } from "bun:test";
import {
  CanvasClient,
  PROTOCOL_VERSION,
  type StandInsWanted,
} from "@paged-media/client";
import { standInFace } from "@paged-media/shell";

import { standInAsker } from "../../../src/worker/stand-ins";

const FONT = Uint8Array.from([
  0,
  1,
  0,
  0,
  ...Array.from({ length: 12 }, () => 0),
]);

describe("the worker's side", () => {
  it("asks for each face once, and again after the faces were cleared", () => {
    const sent: StandInsWanted["faces"][] = [];
    const asker = standInAsker((m) => sent.push(m.faces));
    const engine = { standInsWanted: () => ["Carlito", "", "Carlito", "Bold"] };
    const both = [
      { family: "Carlito", style: "" },
      { family: "Carlito", style: "Bold" },
    ];
    asker.ask(engine);
    asker.ask(engine);
    expect(sent).toEqual([both]);
    asker.forget();
    asker.ask(engine);
    expect(sent).toEqual([both, both]);
    // An engine that has no such door asks for nothing.
    asker.ask({});
    expect(sent).toHaveLength(2);
  });
});

describe("the files", () => {
  const real = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = real;
  });
  const served = (ok = true) => {
    const urls: string[] = [];
    globalThis.fetch = vi.fn(async (url: string) => {
      urls.push(url);
      return new Response(ok ? FONT : "<html>", { status: 200 });
    }) as unknown as typeof fetch;
    return urls;
  };

  it("serves a style from the nearest file the family has", async () => {
    const urls = served();
    const styles = async (family: string, ...asked: string[]) =>
      Promise.all(
        asked.map(async (s) => (await standInFace(family, s))?.style),
      );
    expect(
      await styles("Carlito", "", "Bold", "Bold Italic", "Semibold Italic"),
    ).toEqual([null, "Bold", "Bold Italic", "Italic"]);
    // One variable file has every weight.
    expect(await styles("Arimo", "Bold", "Bold Italic")).toEqual([
      null,
      "Italic",
    ]);
    expect(urls).toEqual(
      [
        "Carlito-Regular",
        "Carlito-Bold",
        "Carlito-BoldItalic",
        "Carlito-Italic",
        "Arimo",
        "Arimo-Italic",
      ].map((f) => `/fonts/${f}.ttf`),
    );
  });

  it("has no face for another family, nor from a page served as the file", async () => {
    const urls = served(false);
    expect(await standInFace("Aptos", "")).toBeNull();
    expect(urls).toEqual([]);
    expect(await standInFace("Arimo", "")).toBeNull();
  });
});

/** A worker that takes every face, and can speak first. */
function fontWorker() {
  const listeners = new Set<(event: { data: unknown }) => void>();
  const say = (data: unknown) => {
    for (const l of listeners) l({ data });
  };
  const registered: Array<[string, string | null]> = [];
  const worker = {
    postMessage(m: {
      seq: number;
      op?: string;
      family: string;
      style: string | null;
    }) {
      if (m.op !== "registerFont") return;
      registered.push([m.family, m.style]);
      queueMicrotask(() =>
        say({
          kind: "directReply",
          seq: m.seq,
          replyJson: JSON.stringify({
            seq: m.seq,
            protocol: PROTOCOL_VERSION,
            kind: "fontRegistered",
            payload: { family: m.family },
          }),
        }),
      );
    },
    addEventListener(type: string, l: (event: { data: unknown }) => void) {
      if (type === "message") listeners.add(l);
    },
    removeEventListener() {},
    terminate() {},
    set onmessage(l: ((event: { data: unknown }) => void) | null) {
      if (l) listeners.add(l);
    },
  } as unknown as Worker;
  return { worker, say, registered };
}

describe("the client's side", () => {
  it("registers each face the host has, and a PDF waits for them", async () => {
    const { worker, say, registered } = fontWorker();
    let arrive = () => {};
    const client = new CanvasClient({
      workerFactory: () => worker,
      standInFace: (family, style) =>
        family === "Carlito"
          ? new Promise((r) => {
              arrive = () => r({ family, style: style || null, bytes: FONT });
            })
          : Promise.resolve(null),
    });
    expect(client.settleForPdf()).toBeUndefined();
    say({
      kind: "standInsWanted",
      faces: [
        { family: "Carlito", style: "Bold" },
        { family: "Arimo", style: "" },
      ],
    });
    let settled = false;
    const pdf = client.settleForPdf()!.then(() => (settled = true));
    await new Promise((r) => setTimeout(r, 5));
    expect(settled).toBe(false);
    arrive();
    await pdf;
    expect(registered).toEqual([["Carlito", "Bold"]]);
    expect(client.settleForPdf()).toBeUndefined();
    client.dispose();
  });
});
