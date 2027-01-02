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
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// Journey: the commands of a worksheet, each run the way a person runs it
// (its key, the menu of a heading or of a tab, the menu bar) and seen in the

// What an editor of workbooks finds around it: a host that keeps its files,
// and the arrangement an older editor stored.

import { expect, test, type Page } from "@playwright/test";

import { Worksheet } from "../driver/worksheet";

// The iframe client as a module the page can import: the dev server answers
// the source, the e2e build ships it under a fixed name (vite.config.ts).
const CONNECT_MODULE =
  process.env.PAGED_E2E_SERVER === "preview"
    ? "/e2e/connect.js"
    : "/src/embed/connect.ts";

/** What the host was asked to save. */
interface Asked {
  name: string;
  extension: string | undefined;
  starts: string;
}

/** What of the editor's handle the tests use. */
interface HostHandle {
  save(): Promise<Uint8Array>;
  load(job: {
    bytes: Uint8Array;
    name: string;
    jobId: string;
  }): Promise<{ jobId: string }>;
}

/** Sheet in a host's page, which takes its files: the workbooks, or the
 *  `.paged` a host stores that asked for nothing. */
async function hosted(page: Page, files?: "application") {
  await page.route("**/__host/workbook.html", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "credentialless",
      },
      body: '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>host</title></head><body style="margin:0"></body></html>',
    }),
  );
  await page.goto("/__host/workbook.html");
  await page.evaluate(
    async ({ url, files }) => {
      const { connectEditor } = (await import(/* @vite-ignore */ url)) as {
        connectEditor(
          frame: HTMLIFrameElement,
          config: unknown,
        ): Promise<Handle>;
      };
      interface Handle {
        on(listener: (event: { type: string }) => void): void;
      }
      const w = globalThis as unknown as {
        __asked: unknown[];
        __takes: boolean;
        __changes: number;
        __handle: Handle;
      };
      w.__asked = [];
      w.__takes = true;
      w.__changes = 0;
      const frame = document.createElement("iframe");
      frame.src = "/embed.html";
      frame.style.cssText = "width:1200px;height:700px;border:0;display:block";
      document.body.append(frame);
      w.__handle = await connectEditor(frame, {
        profile: "solo:sheet",
        ...(files ? { files } : {}),
        actions: {
          save(file: {
            bytes: Uint8Array;
            name: string;
            format?: { extension: string };
          }) {
            w.__asked.push({
              name: file.name,
              extension: file.format?.extension,
              starts: String.fromCharCode(...file.bytes.subarray(0, 2)),
            });
            if (!w.__takes) throw new Error("The server is not there");
          },
        },
      });
      w.__handle.on((event) => {
        if (event.type === "change") w.__changes += 1;
      });
    },
    { url: CONNECT_MODULE, files },
  );
  const handle = <T, A>(act: (handle: HostHandle, given: A) => T, given: A) =>
    page.evaluate(
      ([source, given]) =>
        (0, eval)(`(${source})`)(
          (globalThis as unknown as { __handle: HostHandle }).__handle,
          given,
        ) as T,
      [act.toString(), given] as const,
    );
  const frame = page.frameLocator("iframe");
  // The driver's page is the frame's document with the browser's keys.
  const inside = new Proxy(page, {
    get(target, name) {
      const from = name in frame && name !== "constructor" ? frame : target;
      const value = Reflect.get(from, name) as unknown;
      return typeof value === "function" ? value.bind(from) : value;
    },
  });
  return {
    frame,
    sheet: new Worksheet(inside),
    asked: () =>
      page.evaluate(
        () => (globalThis as unknown as { __asked: Asked[] }).__asked,
      ),
    handle,
    changes: () =>
      page.evaluate(
        () => (globalThis as unknown as { __changes: number }).__changes,
      ),
    takes: (yes: boolean) =>
      page.evaluate((yes) => {
        (globalThis as unknown as { __takes: boolean }).__takes = yes;
      }, yes),
  };
}

test.describe("journey · a worksheet and what is around it", () => {
  test("a host's failed save leaves the workbook unsaved, and the next one sends it again @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    const { frame, sheet, asked, takes } = await hosted(page, "application");
    const status = frame.locator("[data-save-status]");
    await expect(sheet.root()).toHaveAttribute(
      "data-worksheet-state",
      "ready",
      {
        timeout: 60_000,
      },
    );
    // An editor in a page takes the keys when it is asked to.
    await expect(sheet.field()).not.toBeFocused();
    await frame
      .getByTestId("sheet-worksheet-area")
      .click({ position: { x: 90, y: 40 } });
    await sheet.goTo("A1");
    await sheet.enter("=1+2");
    await expect(sheet.cell("A1")).toHaveText("3");
    await takes(false);
    await sheet.chord("s");
    await expect(status).toHaveText("Couldn't save");
    await status.click();
    await expect(frame.locator("[data-save-status-reason]")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(status).toBeFocused();
    await sheet.goTo("A2");
    await sheet.enter("7");
    await takes(true);
    await sheet.chord("s");
    await expect(status).toHaveText(/^Saved/);
    const sent = await asked();
    expect(sent.map((file) => file.extension)).toEqual([".xlsx", ".xlsx"]);
    expect(sent.every((file) => file.starts === "PK")).toBe(true);
    await sheet.enter("8");
    await expect(status).not.toHaveText(/^Saved/);
  });

  test("a host hears every change, takes the workbook when it wants it and loads the next one @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    const { sheet, frame, handle, changes } = await hosted(page, "application");
    await expect(sheet.root()).toHaveAttribute(
      "data-worksheet-state",
      "ready",
      { timeout: 60_000 },
    );
    await frame
      .getByTestId("sheet-worksheet-area")
      .click({ position: { x: 90, y: 40 } });
    await sheet.goTo("A1");
    expect(await changes()).toBe(0);
    await sheet.enter("41");
    await expect.poll(changes).toBeGreaterThan(0);
    // An entry still being typed is in the file the host takes.
    await sheet.goTo("A2");
    await page.keyboard.type("=A1+1");
    const first = await handle(
      async (handle) => Array.from(await handle.save()),
      null,
    );
    expect(String.fromCharCode(...first.slice(0, 2))).toBe("PK");
    await expect(sheet.cell("A2")).toHaveText("42");
    await sheet.goTo("A1");
    await sheet.enter("1");
    await expect(sheet.cell("A2")).toHaveText("2");

    // Loading asks nobody. A file that is none leaves the workbook.
    const load = (name: string, bytes: number[]) =>
      handle(
        (handle, { name, bytes }) =>
          handle.load({ bytes: new Uint8Array(bytes), name, jobId: name }).then(
            ({ jobId }) => jobId,
            (error: { code?: string }) => error.code,
          ),
        { name, bytes },
      );
    expect(await load("broken.xlsx", [1, 2, 3])).toBe("documentRejected");
    await expect(sheet.cell("A2")).toHaveText("2");
    expect(await load("first.xlsx", first)).toBe("first.xlsx");
    await expect(sheet.cell("A2")).toHaveText("42");
    await expect(frame.locator("[data-document-chip]")).toHaveText("first");
  });

  test("a host that stores .paged files keeps the sheet on its page @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    const { frame, asked } = await hosted(page);
    // The page that holds the workbook's table, with the panels beside it.
    const make = frame
      .getByRole("button", { name: "New blank workbook" })
      .last();
    await expect(make).toBeVisible({ timeout: 60_000 });
    await expect(frame.getByTestId("sheet-worksheet")).toHaveCount(0);
    await make.click();
    await expect(frame.getByRole("grid").first()).toBeVisible();
    await page.keyboard.press("ControlOrMeta+s");
    await expect.poll(async () => (await asked()).length).toBe(1);
    // A `.paged`, which names no format.
    expect((await asked())[0]).toEqual({
      name: "Untitled document",
      starts: "PK",
    });
  });

  test("an older arrangement brings no second grid and nothing of a page @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    const tab = (id: string, order: number) => ({
      id,
      order,
      height: null,
      pinned: true,
      temporary: false,
    });
    const dock = (group: string, ...ids: string[]) => ({
      width: 320,
      groups: [{ id: group, active: ids[0], tabs: ids.map(tab) }],
    });
    const stored = JSON.stringify({
      schemaVersion: 2,
      workspaces: {
        design: {
          docks: {
            left: dock("left.mode", "media.paged.sheet.panel.workbook"),
            right: dock(
              "right.mode",
              "media.paged.sheet.panel.grid",
              "paged.swatches",
              "paged.table",
            ),
          },
          lastGroup: {},
        },
      },
      barPins: {},
      toolPins: {},
      collapsed: [],
      autoCollapsed: [],
    });
    const pins = JSON.stringify({
      sheet: { pins: ["media.paged.sheet.command.lowerToFrame"] },
      "paged.layout.document": {
        pins: ["media.paged.sheet.command.lowerToFrame"],
      },
    });
    // The full editor's, Draw's, Sheet's from before, and Sheet's own.
    const others = ["", ".solo.paged.draw", ".solo.media.paged.sheet"];
    const own = ".solo.media.paged.sheet.workbook";
    await page.addInitScript(
      ({ scopes, stored, pins }) => {
        if (localStorage.getItem("seeded")) return;
        localStorage.setItem("seeded", "yes");
        for (const scope of scopes) {
          localStorage.setItem(`paged.layout.v2${scope}`, stored);
          localStorage.setItem(`paged.barPins.v1${scope}`, pins);
        }
      },
      { scopes: [...others, own], stored, pins },
    );
    const sheet = new Worksheet(page);
    await sheet.open();
    const onePlainSheet = async () => {
      await expect(page.getByTestId("sheet-worksheet")).toHaveCount(1);
      await expect(page.getByRole("grid")).toHaveCount(1);
      await expect(
        page.getByRole("tab", { name: /^(Grid|Swatches|Table)$/ }),
      ).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Place/ })).toHaveCount(0);
      await expect(page.getByRole("tab", { name: /^Place/ })).toHaveCount(0);
    };
    await onePlainSheet();
    await sheet.enter("5");

    await sheet.menu("Window", "Reset current workspace…");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Reset/ })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await onePlainSheet();
    await expect(sheet.cell("A1")).toHaveText("5");
    const kept = await page.evaluate(
      (scopes) =>
        scopes.flatMap((scope) => [
          localStorage.getItem(`paged.layout.v2${scope}`),
          localStorage.getItem(`paged.barPins.v1${scope}`),
        ]),
      others,
    );
    expect(kept).toEqual(others.flatMap(() => [stored, pins]));
  });
});
