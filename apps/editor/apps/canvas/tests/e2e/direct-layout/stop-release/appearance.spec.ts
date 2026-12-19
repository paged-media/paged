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

// DL-R09 in a browser (the Direct Layout brief, §06): the interface's
// language, the browser's zoom, the theme, the density and a host's accent
// change nothing in the publication. "Fieldwork · Issue 04" opens in the
// Direct Layout shell in each setting; the press facts (press-facts.ts) and
// the bytes the Export PDF dialog writes are compared with those of the
// plain English window at 100 %. The embedded half drives `setTheme` the
// way a host page does, through the iframe bridge, and compares the bytes
// the host receives. The DOM test that finds a break without a browser is
// `test/shell/direct-appearance.dom.test.tsx`.

import { readFileSync } from "node:fs";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { documents, matrix } from "../../../drivers";
import { loadViaFileInput, openCanvas } from "../../../fidelity/canvas-driver";
import { PRESS_PROFILE, pressFacts, type PressFacts } from "./press-facts";

const { FIELDWORK } = documents;

const PROFILE = readFileSync(
  new URL("../../../../demos/assets/demo-cmyk.icc", import.meta.url),
).toString("base64");

/** The page side of the iframe embed: the dev server serves the source,
 *  the e2e build ships it under a fixed name (vite.config.ts). */
const CONNECT_MODULE =
  process.env.PAGED_E2E_SERVER === "preview"
    ? "/e2e/connect.js"
    : "/src/embed/connect.ts";

interface Host {
  editor: {
    load(request: { bytes: Uint8Array; name: string }): Promise<unknown>;
    setTheme(theme: object): Promise<void>;
    exportPdf(): Promise<Uint8Array>;
    save(): Promise<Uint8Array>;
  };
}

interface Globals {
  __canvas: {
    client: {
      whenComposed(): Promise<void>;
      registerColorProfile(name: string, bytes: Uint8Array): Promise<unknown>;
    };
    registries: {
      commands: { invoke(id: string): Promise<unknown> | undefined };
    };
  };
}

const invoke = (page: Page, id: string) =>
  page.evaluate(
    (command) =>
      void (
        globalThis as unknown as Globals
      ).__canvas.registries.commands.invoke(command),
    id,
  );

/** Open the reference issue and give the engine the press profile. */
async function openIssue(page: Page): Promise<void> {
  await openCanvas(page, {
    search: "?workspace=direct",
    adaptiveWorkspace: true,
  });
  await expect(page.locator('[data-shell-body="direct"]')).toBeVisible();
  await loadViaFileInput(page, documents.path(FIELDWORK));
  await page.evaluate(
    async ({ name, base64 }) => {
      const { client } = (globalThis as unknown as Globals).__canvas;
      await client.whenComposed();
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      await client.registerColorProfile(name, bytes);
    },
    { name: PRESS_PROFILE, base64: PROFILE },
  );
}

/** The press facts, read in the page (its source runs there). */
const factsOf = (page: Page): Promise<PressFacts> =>
  page.evaluate(
    `(${pressFacts.toString()})(globalThis.__canvas.client, ${JSON.stringify({
      profile: PRESS_PROFILE,
    })})`,
  );

/** The file the Export PDF dialog writes, as it opens. */
async function exportedPdf(page: Page): Promise<string> {
  await invoke(page, "paged.file.exportPdf");
  await expect(page.locator("[data-export-dialog]")).toHaveAttribute(
    "data-export-ready",
    /.*/,
    { timeout: 60_000 },
  );
  const download = page.waitForEvent("download", { timeout: 120_000 });
  await page.locator("[data-export-confirm]").click();
  const chunks: Buffer[] = [];
  for await (const chunk of await (await download).createReadStream())
    chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("latin1");
}

/** A window of its own (its language and zoom) with the issue open. */
async function windowWith(
  browser: Browser,
  options: matrix.ContextOptions,
  use: (page: Page) => Promise<void>,
): Promise<void> {
  const context = await browser.newContext({
    ...matrix.viewport("1440x900"),
    ...options,
  });
  try {
    const page = await context.newPage();
    await openIssue(page);
    await use(page);
  } finally {
    await context.close();
  }
}

const look = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector("[data-paged-editor]")!;
    const style = getComputedStyle(root);
    return {
      language: document.documentElement.lang,
      browser: navigator.language,
      dpr: devicePixelRatio,
      width: innerWidth,
      background: style.backgroundColor,
      accent: style.getPropertyValue("--paged-primary").trim(),
      root: [...root.attributes].map((a) => `${a.name}=${a.value}`).join(" "),
    };
  });

test.describe("R09: the interface's appearance is not the publication's", () => {
  test("DL-R09 — interface locale, browser zoom, theme and density change no page, line break, frame, swatch or output byte", async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    let plain!: {
      facts: PressFacts;
      pdf: string;
      look: Awaited<ReturnType<typeof look>>;
    };
    await windowWith(browser, matrix.locale("en-US"), async (page) => {
      plain = {
        facts: await factsOf(page),
        pdf: await exportedPdf(page),
        look: await look(page),
      };
      expect(plain.facts.pages).toHaveLength(FIELDWORK.pageCount);
      expect(Object.values(plain.facts.lines).flat().length).toBeGreaterThan(
        300,
      );
      expect(plain.facts.overset).toHaveLength(1);
      expect(plain.pdf.slice(0, 5)).toBe("%PDF-");

      await test.step("light, dark, comfortable and compact, in the open window", async () => {
        for (const command of [
          "paged.view.theme.light",
          "paged.view.theme.dark",
          "paged.view.density.comfortable",
          "paged.view.density.compact",
        ]) {
          const was = await look(page);
          await invoke(page, command);
          await expect
            .poll(() => look(page), { message: command })
            .not.toEqual(was);
          expect(await factsOf(page), command).toEqual(plain.facts);
        }
        expect((await exportedPdf(page)) === plain.pdf).toBe(true);
      });
    });

    // A zoom and a language each: four settings in three windows.
    for (const [name, options] of Object.entries({
      "German at 125 %": matrix.compose(
        matrix.browserZoom(125),
        matrix.locale("de-AT"),
      ),
      "right to left at 200 %": matrix.compose(
        matrix.browserZoom(200),
        matrix.locale("rtl"),
      ),
      "a tall-mark locale": matrix.locale("tall"),
    }))
      await test.step(name, () =>
        windowWith(browser, options, async (page) => {
          const now = await look(page);
          expect(now.width, "the window is zoomed").toBe(
            options.viewport?.width ?? plain.look.width,
          );
          expect(now.browser).toBe(options.locale);
          expect(await factsOf(page)).toEqual(plain.facts);
          // The facts hold the engine's own PDFs; the dialog's is read once
          // more where its words differ.
          if (options.locale !== "de-AT") return;
          expect(now.language).toBe("de-AT");
          expect((await exportedPdf(page)) === plain.pdf).toBe(true);
        }),
      );
  });

  test("DL-R09 — a host's accent and theme, set through the embedding API, leave the PDF and the .paged it receives byte for byte the same", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.route("**/__dlr09/host.html", (route) =>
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
    await page.goto("/__dlr09/host.html");
    await page.evaluate(
      async ({ url, base64 }) => {
        const { connectEditor } = (await import(/* @vite-ignore */ url)) as {
          connectEditor(
            frame: HTMLIFrameElement,
            config: unknown,
          ): Promise<Host["editor"]>;
        };
        const frame = document.createElement("iframe");
        frame.src = "/embed.html?workspace=direct";
        frame.style.cssText = "width:1400px;height:860px;border:0";
        document.body.append(frame);
        const editor = await connectEditor(frame, {
          profile: {
            extends: "full",
            features: { "chrome:workspace.directLayout": true },
          },
          locale: "en",
        });
        await editor.load({
          bytes: Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
          name: "issue.idml",
        });
        (globalThis as unknown as { host: Host }).host = { editor };
      },
      {
        url: CONNECT_MODULE,
        base64: readFileSync(documents.path(FIELDWORK)).toString("base64"),
      },
    );
    const root = page.frameLocator("iframe").locator("[data-paged-editor]");
    await expect(root.locator('[data-shell-body="direct"]')).toBeVisible();
    const received = (theme?: object) =>
      page.evaluate(async (next) => {
        const { editor } = (globalThis as unknown as { host: Host }).host;
        if (next) await editor.setTheme(next);
        const hash = async (bytes: Uint8Array) =>
          `${bytes.length} ${[
            ...new Uint8Array(
              await crypto.subtle.digest("SHA-256", bytes.slice()),
            ),
          ].join(".")}`;
        return {
          pdf: await hash(await editor.exportPdf()),
          paged: await hash(await editor.save()),
        };
      }, theme);
    const accent = () =>
      root.evaluate((el) =>
        getComputedStyle(el).getPropertyValue("--paged-primary").trim(),
      );
    const plain = await received();
    for (const theme of [
      {
        mode: "light",
        tokens: { "--paged-primary": "160 84% 30%", "--paged-ring": null },
      },
      {
        mode: "dark",
        tokens: {
          "--paged-primary": "24 95% 45%",
          "--paged-ring": "24 95% 45%",
        },
      },
    ]) {
      expect(await received(theme)).toEqual(plain);
      expect(await accent()).toBe(theme.tokens["--paged-primary"]);
    }
  });
});
