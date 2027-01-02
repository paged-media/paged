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

// A disk for the browser's file pickers. The operating system's dialogs
// cannot be answered by a test, so the editor does not open them under
// automation; here the page's own private file system stands behind them:
// real file handles, which the editor reads, writes back to and remembers.

import type { Page } from "@playwright/test";

interface DiskWindow {
  __disk: { pick: string | null; asked: string[] };
}

/** Put the disk behind the pickers. Before the page is opened. */
export async function withDisk(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = globalThis as unknown as DiskWindow & Record<string, unknown>;
    w.__disk = { pick: null, asked: [] };
    Object.defineProperty(Navigator.prototype, "webdriver", {
      get: () => false,
    });
    const root = () => navigator.storage.getDirectory();
    w.showSaveFilePicker = async (o: { suggestedName: string }) => {
      w.__disk.asked.push(o.suggestedName);
      const name = w.__disk.pick ?? o.suggestedName;
      w.__disk.pick = null;
      return (await root()).getFileHandle(name, { create: true });
    };
    w.showOpenFilePicker = async () => [
      await (await root()).getFileHandle(w.__disk.pick!),
    ];
  });
}

/** The name the person gives in the next dialog, or the file they choose. */
export const pickNext = (page: Page, name: string) =>
  page.evaluate((n) => {
    (globalThis as unknown as DiskWindow).__disk.pick = n;
  }, name);

/** The names the save dialog was opened with, so far. */
export const saveDialogs = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as DiskWindow).__disk.asked);

export async function writeToDisk(
  page: Page,
  name: string,
  bytes: Uint8Array,
): Promise<void> {
  await page.evaluate(
    async ({ name, bytes }) => {
      const root = await navigator.storage.getDirectory();
      const file = await root.getFileHandle(name, { create: true });
      const to = await file.createWritable();
      await to.write(new Uint8Array(bytes));
      await to.close();
    },
    { name, bytes: [...bytes] },
  );
}

/** A file of the disk; null where there is none. */
export async function readFromDisk(
  page: Page,
  name: string,
): Promise<Uint8Array | null> {
  const bytes = await page.evaluate(async (name) => {
    const root = await navigator.storage.getDirectory();
    const file = await root.getFileHandle(name).catch(() => null);
    return (
      file && [...new Uint8Array(await (await file.getFile()).arrayBuffer())]
    );
  }, name);
  return bytes && new Uint8Array(bytes);
}

/** What the disk does with the writes to come. */
export const diskDoes = (page: Page, what: "works" | "refuses" | "waits") =>
  page.evaluate((what) => {
    const w = globalThis as unknown as {
      __write?: typeof FileSystemFileHandle.prototype.createWritable;
      __go?: () => void;
    };
    const proto = FileSystemFileHandle.prototype;
    w.__write ??= proto.createWritable;
    const real = w.__write;
    proto.createWritable = async function (...args) {
      if (what === "refuses")
        throw new DOMException("The request is not allowed", "NotAllowedError");
      if (what === "waits") await new Promise<void>((go) => (w.__go = go));
      return real.apply(this, args);
    };
  }, what);

/** A write has come to the disk that waits. */
export const diskHolds = (page: Page) =>
  page.waitForFunction(() => "__go" in globalThis);

/** The disk that waits writes. */
export const diskGoesOn = async (page: Page) => {
  await diskHolds(page);
  await page.evaluate(() => (globalThis as unknown as { __go(): void }).__go());
};
