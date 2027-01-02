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

import { describe, expect, it } from "bun:test";

import { viewPdfWriter } from "../src/harness-view-pdf.js";

/** An engine that holds a page back until it has its picture. */
function engine() {
  const log: string[] = [];
  const pictures = new Set<string>();
  return {
    log,
    beginViewPdf: (title?: string) => void log.push(`begin ${title}`),
    addViewPdfPage(scene: Uint8Array, anyway: boolean) {
      const whole = scene[0] === 0 || pictures.has("logo");
      if (whole || anyway) log.push(`page ${scene[0]}${whole ? "" : " bare"}`);
      return whole || anyway;
    },
    viewPdfPicturesWanted: () => ["logo"],
    setViewPdfPicture: (key: string) => !!pictures.add(key),
    finishViewPdf: () => ({ bytes: new Uint8Array([37]), pages: 2 }),
    cancelViewPdf: () => void log.push("cancel"),
  };
}

const page = (n: number) => new Uint8Array([n]);

describe("a PDF of a bundle's own pages, headless", () => {
  it("asks for the pictures a page lacks, and writes it then", async () => {
    const worker = engine();
    const write = viewPdfWriter(worker).viewSurfaces!.pdf!;
    const pdf = write({ title: "Sums", picture: () => page(1) });
    expect(await pdf.add(page(0))).toBe(1);
    expect(await pdf.add(page(1))).toBe(2);
    expect((await pdf.finish()).pages).toBe(2);
    pdf.dispose();
    expect(worker.log).toEqual(["begin Sums", "page 0", "page 1"]);
    const bare = write({ title: "Bare" });
    await bare.add(page(1));
    bare.dispose();
    expect(worker.log.slice(3)).toEqual(["begin Bare", "page 1", "cancel"]);
  });

  it("is written without a picture that cannot be had", async () => {
    const worker = engine();
    const write = viewPdfWriter(worker).viewSurfaces!.pdf!;
    expect(await write({ picture: () => null }).add(page(1))).toBe(1);
    expect(worker.log.at(-1)).toBe("page 1 bare");
  });

  it("is one at a time: another ends the one before", async () => {
    const worker = engine();
    const write = viewPdfWriter(worker).viewSurfaces!.pdf!;
    const first = write({});
    const second = write({});
    await expect(first.add(page(0))).rejects.toThrow("not under way");
    first.dispose();
    expect(worker.log).not.toContain("cancel");
    expect(await second.add(page(0))).toBe(1);
  });

  it("is not there with an engine that writes none", () => {
    expect(viewPdfWriter({})).toEqual({});
  });
});
