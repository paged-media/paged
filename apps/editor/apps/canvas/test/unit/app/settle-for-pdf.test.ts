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

import { expect, it } from "bun:test";

import {
  CanvasClient,
  documentClientOf,
  setBeforePdfExport,
} from "@paged-media/client";

import { settleForPdf } from "../../../src/app/prepare-document";
import { createWillSaveRegistry } from "../../../src/plugins/plugin-will-save";

it("a PDF waits for the modules' open work, and is refused with the reason", async () => {
  const modules = createWillSaveRegistry();
  const order: string[] = [];
  const image = modules.register("image", async () => {
    await Promise.resolve();
    order.push("committed");
  });
  await settleForPdf(modules);
  expect(order).toEqual(["committed"]);
  image.dispose();
  modules.register("image", () => Promise.reject(new Error("too large")));
  await expect(settleForPdf(modules)).rejects.toThrow("too large");
});

it("every PDF export asks first: the client's own and a module's raw begin, in any open document", async () => {
  const posted: string[] = [];
  const client = new CanvasClient({
    workerFactory: () =>
      ({
        postMessage: (m: { kind?: { kind?: string }; op?: string }) =>
          posted.push(JSON.stringify(m)),
        addEventListener() {},
        removeEventListener() {},
        terminate() {},
      }) as unknown as Worker,
  });
  const begins = () => posted.filter((m) => m.includes("exportPdfBegin"));
  setBeforePdfExport(client, () => Promise.reject(new Error("not in yet")));
  await expect(client.exportPdf({})).rejects.toThrow("not in yet");
  const tab = documentClientOf(client, "doc-2");
  await expect(
    tab.send({ kind: "exportPdfBegin", payload: { options: {} } }),
  ).rejects.toThrow("not in yet");
  expect(begins()).toEqual([]);
});
