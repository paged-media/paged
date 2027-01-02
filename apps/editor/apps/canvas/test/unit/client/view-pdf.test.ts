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

// A PDF of a module's own pages (engine ADR 1586), both halves over a port.

import { expect, test } from "bun:test";

import { CanvasClient, type StartViewPdf } from "@paged-media/client";

import {
  serveViewPdf,
  type ServedViewPdf,
  type ViewPdfEngine,
} from "../../../src/worker/view-pdf";

/** An engine whose page `n` shows picture `p<n>` and is set in Carlito. */
function fakeEngine() {
  const pages: string[] = [];
  const has = new Set<string>();
  let lacks: string[] = [];
  let title: string | undefined;
  const engine: ViewPdfEngine & { pages: string[]; faces: Set<string> } = {
    pages,
    faces: new Set(),
    beginViewPdf: (t) => {
      title = t;
      pages.length = 0;
    },
    addViewPdfPage: (scene, anyway) => {
      if (scene[0] === 255) throw new Error("not a view scene");
      const key = `p${scene[0]}`;
      lacks = has.has(key) ? [] : [key];
      if ((lacks.length > 0 || !engine.faces.has("Carlito")) && !anyway)
        return false;
      pages.push(`${key}${lacks.length > 0 ? " without its picture" : ""}`);
      return true;
    },
    viewPdfPicturesWanted: () => lacks,
    viewPdfStandInsWanted: () =>
      engine.faces.has("Carlito") ? [] : ["Carlito", ""],
    setViewPdfPicture: (key) => !!has.add(key),
    finishViewPdf: () => ({
      bytes: new TextEncoder().encode(`${title}: ${pages.join(", ")}`),
      pages: pages.length,
      missingFaces: [],
      outlinedFaces: [],
    }),
    cancelViewPdf: () => pages.push("cancelled"),
  };
  return engine;
}

function open(
  engine: ReturnType<typeof fakeEngine> | null,
  picture?: (key: string) => Uint8Array | null,
) {
  const threw: unknown[] = [];
  const served: ServedViewPdf[] = [];
  const asked: string[] = [];
  const shared = {
    fatalListeners: new Set<(why: Error) => void>(),
    standIns: null as Promise<void> | null,
    standInFace: async (family: string) => {
      asked.push(family);
      // As the worker registers a face it was sent.
      engine?.faces.add(family);
      return null;
    },
  };
  const worker = {
    postMessage: (start: StartViewPdf) =>
      served.push(
        serveViewPdf(start, {
          engine: () => engine,
          threw: (err) => threw.push(err),
        }),
      ),
  };
  const print = CanvasClient.prototype.openViewPdf.call(
    { core: { worker, shared } } as never,
    { title: "Sales", picture },
  );
  return { print, threw, served, shared, asked };
}

const page = (n: number) => new Uint8Array([n]);

test("pages are written in order, each with what it shows", async () => {
  const engine = fakeEngine();
  const pictures: string[] = [];
  const { print, asked } = open(engine, (key) => {
    pictures.push(key);
    return key === "p2" ? null : new Uint8Array(4);
  });
  const added = [1, 2, 1].map((n) => print.add(page(n)));
  expect(await Promise.all(added)).toEqual([1, 2, 3]);
  const pdf = await print.finish();
  expect(new TextDecoder().decode(pdf.bytes)).toBe(
    "Sales: p1, p2 without its picture, p1",
  );
  expect(pdf.pages).toBe(3);
  // Each once, whatever pages want it.
  expect(pictures).toEqual(["p1", "p2"]);
  expect(asked).toEqual(["Carlito"]);
  await expect(print.add(page(1))).rejects.toThrow("finished");
});

test("a page the engine cannot read ends the print with its reason", async () => {
  const { print, threw } = open(fakeEngine());
  const both = await Promise.allSettled(
    [255, 1].map((n) => print.add(page(n))),
  );
  for (const one of both)
    expect(String((one as PromiseRejectedResult).reason)).toContain(
      "not a view scene",
    );
  await expect(print.finish()).rejects.toThrow("not a view scene");
  expect(threw).toHaveLength(1);
});

test("a print ends when it is cancelled, replaced, or the engine is gone", async () => {
  const engine = fakeEngine();
  const cancelled = open(engine);
  await cancelled.print.add(page(1));
  cancelled.print.dispose();
  await expect(cancelled.print.finish()).rejects.toThrow("cancelled");
  for (let i = 0; !engine.pages.includes("cancelled") && i < 50; i += 1)
    await new Promise((r) => setTimeout(r, 2));
  expect(engine.pages).toContain("cancelled");

  const replaced = open(engine);
  const waiting = replaced.print.add(page(1));
  replaced.served[0]!.end();
  await expect(waiting).rejects.toThrow("another PDF took its place");

  const none = open(null);
  await expect(none.print.add(page(1))).rejects.toThrow("no such PDF");

  const dead = open(engine);
  const lost = dead.print.finish();
  for (const gone of dead.shared.fatalListeners) gone(new Error("stopped"));
  await expect(lost).rejects.toThrow("stopped");
  expect(dead.shared.fatalListeners.size).toBe(0);
});
