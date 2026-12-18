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

// Fonts (paged.fonts; the brief's 17.07): the faces the text asks for as
// the engine resolves them. A substituted face is listed first, under
// Needs attention, with its substitute and run count and the one remedy
// the host has (Load face…, a document font); every other face under
// Resolved faces. Used / Substituted filter in the panel only.

import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { covers } from "@paged-media/test-kit";
import type { FontSummary } from "@paged-media/client";

import { FontsPanel } from "../../src/panels/type/fonts-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { rows, structureIdml, STRUCTURE } from "./support/structure";

afterEach(unmountAll);

const INTER = join(import.meta.dir, "../../public/fonts/Inter.ttf");

const mount = (document: "none" | "blank" | Uint8Array = structureIdml()) =>
  mountPanel(FontsPanel, { id: "paged.fonts", document });

const tab = (root: Element, name: string) =>
  root.querySelector<HTMLButtonElement>(`[data-font-filter="${name}"]`)!;

const interBytes = () => new Uint8Array(readFileSync(INTER));

async function registerInter(h: PanelHarness<unknown>): Promise<void> {
  await h.act(() => h.client.registerFont("Inter", interBytes()));
}

/** The faces under Needs attention, by name. */
const needing = (root: Element) =>
  [...root.querySelectorAll<HTMLElement>("[data-font-face-missing]")].map((r) =>
    r.getAttribute("data-font-face-missing"),
  );

/** What the engine says of `family`'s first face. */
async function faceOf(h: PanelHarness<unknown>, family: string) {
  const fonts = (await h.client.collection("fonts")) as FontSummary[];
  return fonts.find((f) => f.family === family)?.faces?.[0] ?? null;
}

const runs = (n: number) => `${n} ${n === 1 ? "run" : "runs"}`;

describe("Fonts panel: states", () => {
  test("no document: the empty state, Used active", async () => {
    covers("panel:paged.fonts");
    const h = await mount("none");
    expect(h.root.querySelector("[data-empty-fonts]")?.textContent).toBe(
      "No fonts in use. The faces the text asks for are listed here.",
    );
    expect(tab(h.root, "used").getAttribute("data-active")).toBe("true");
    expect(h.root.querySelector("[data-font-find]")).toBeNull();
  });

  test("a missing family: under Needs attention, Unavailable, with its substitute and runs", async () => {
    covers("panel:paged.fonts");
    const h = await mount();
    expect(needing(h.root)).toEqual([STRUCTURE.font]);
    const row = h.root.querySelector<HTMLElement>(
      `[data-font-face-missing="${STRUCTURE.font}"]`,
    )!;
    expect(row.textContent).toContain("Unavailable");
    const face = await faceOf(h, STRUCTURE.font);
    expect(face?.substituted).toBe(true);
    expect(row.textContent).toContain(runs(face!.runs));
    expect(row.querySelector("[data-font-substitute]")?.textContent).toBe(
      face!.resolvedFamily
        ? `Temporary substitute · ${[face!.resolvedFamily, face!.resolvedStyle].filter(Boolean).join(" ")}`
        : "No substitute face: the text is not set.",
    );
    expect(
      tab(h.root, "substituted").querySelector("[data-missing-count]")
        ?.textContent,
    ).toBe("1");
    expect(rows(h.root)).toEqual([]);
  });

  test("a resolved family: under Resolved faces, no Needs attention, no count", async () => {
    covers("panel:paged.fonts");
    const h = await mountPanel(FontsPanel, {
      id: "paged.fonts",
      document: structureIdml({ font: "Inter" }),
    });
    await registerInter(h);
    const face = await faceOf(h, "Inter");
    expect(rows(h.root).map((r) => [r.primary, r.secondary])).toEqual([
      ["Inter", runs(face!.runs)],
    ]);
    expect(needing(h.root)).toEqual([]);
    expect(h.root.querySelector("[data-missing-count]")).toBeNull();
  });
});

describe("Fonts panel: filters and find", () => {
  test("Substituted shows only the faces that need attention, and says so when there are none", async () => {
    covers("panel:paged.fonts");
    const h = await mountPanel(FontsPanel, {
      id: "paged.fonts",
      document: structureIdml({ font: "Inter" }),
    });
    await h.click(tab(h.root, "substituted"));
    expect(tab(h.root, "substituted").getAttribute("data-active")).toBe("true");
    expect(needing(h.root)).toEqual(["Inter"]);
    await registerInter(h);
    expect(
      h.root.querySelector("[data-fonts-missing-empty]")?.textContent,
    ).toBe("No substituted faces: every face the text asks for resolved.");
    expect(rows(h.root)).toEqual([]);
  });

  test("Find a family or face narrows the list; nothing found says so", async () => {
    covers("panel:paged.fonts");
    const h = await mount();
    const find = h.root.querySelector<HTMLInputElement>("[data-font-find]")!;
    expect(find.placeholder).toBe("Find a family or face");
    await h.user.type(find, "missing");
    expect(needing(h.root)).toEqual([STRUCTURE.font]);
    await h.user.clear(find);
    await h.user.type(find, "Garamond");
    expect(
      h.root.querySelector("[data-font-no-match] [data-no-results-message]")
        ?.textContent,
    ).toBe("No family or face matches “Garamond”.");
  });

  test("the filters work in the panel only: nothing is sent to the engine", async () => {
    covers("panel:paged.fonts");
    const h = await mount();
    const from = h.mark();
    for (const name of ["substituted", "used"]) {
      await h.click(tab(h.root, name));
    }
    expect(h.mutations(from)).toEqual([]);
  });
});

describe("Fonts panel: remedies", () => {
  test("Load face… gives the document the missing face; it resolves and the text is not touched", async () => {
    covers("panel:paged.fonts");
    const h = await mountPanel(FontsPanel, {
      id: "paged.fonts",
      document: structureIdml({ font: "Inter" }),
    });
    expect(needing(h.root)).toEqual(["Inter"]);
    const from = h.mark();
    await h.click(
      h.root.querySelector('[data-cockpit-action="font-load-face:Inter"]')!,
    );
    const input = h.root.querySelector<HTMLInputElement>("[data-font-file]")!;
    await h.user.upload(
      input,
      new File([interBytes()], "Inter.ttf", { type: "font/ttf" }),
    );
    await h.settle();
    expect(needing(h.root)).toEqual([]);
    expect(rows(h.root).map((r) => r.primary)).toEqual(["Inter"]);
    expect(h.root.querySelector("[data-font-load-outcome]")?.textContent).toBe(
      "Inter loaded.",
    );
    expect(h.mutations(from)).toEqual([]);
    expect((await faceOf(h, "Inter"))?.substituted).toBe(false);
  });

  test("Recheck reads the faces again", async () => {
    covers("panel:paged.fonts");
    const h = await mount();
    const client = h.client as unknown as {
      collection(name: string): Promise<unknown[]>;
    };
    const real = client.collection.bind(h.client);
    let reads = 0;
    client.collection = (name: string) => {
      if (name === "fonts") reads++;
      return real(name);
    };
    await h.click(
      h.root.querySelector('[data-cockpit-action="fonts-recheck"]')!,
    );
    expect(reads).toBe(1);
    expect(needing(h.root)).toEqual([STRUCTURE.font]);
  });
});

describe("Fonts panel: a read that fails", () => {
  test("is no empty list: it says what could not be read, and Retry reads again", async () => {
    covers("panel:paged.fonts");
    const h = await mount();
    expect(needing(h.root)).toEqual([STRUCTURE.font]);
    // The next read of the fonts fails (the engine not answering).
    const client = h.client as unknown as {
      collection(name: string): Promise<unknown[]>;
    };
    const real = client.collection.bind(h.client);
    let failing = true;
    client.collection = (name: string) =>
      failing && name === "fonts"
        ? Promise.reject(new Error("the engine is not answering"))
        : real(name);
    // A registered font makes the panel read again.
    await registerInter(h);
    expect(
      h.root
        .querySelector("[data-fonts-panel]")
        ?.getAttribute("data-fonts-panel"),
    ).toBe("failed");
    expect(h.root.querySelector("[data-empty-fonts]")).toBeNull();
    expect(
      h.root.querySelector("[data-panel-load-failed]")?.textContent,
    ).toContain("The document's fonts could not be read.");
    expect(
      h.root.querySelector("[data-panel-load-failed]")?.textContent,
    ).toContain("the engine is not answering");
    failing = false;
    await h.click(h.root.querySelector("[data-panel-retry]")!);
    expect(
      h.root
        .querySelector("[data-fonts-panel]")
        ?.getAttribute("data-fonts-panel"),
    ).toBe("ready");
    expect(needing(h.root)).toEqual([STRUCTURE.font]);
  });
});

describe("Fonts panel: findings", () => {
  // useCollection re-read on mutation / undo / redo / script / load, not
  // on fontRegistered: a family the user just supplied still read
  // "missing" until something else edited the document.
  test("PN-106: registering a missing family's font updates the list at once", async () => {
    covers("panel:paged.fonts");
    const h = await mountPanel(FontsPanel, {
      id: "paged.fonts",
      document: structureIdml({ font: "Inter" }),
    });
    expect(needing(h.root)).toEqual(["Inter"]);
    await registerInter(h);
    expect(needing(h.root)).toEqual([]);
    expect(rows(h.root).map((r) => r.primary)).toEqual(["Inter"]);
  });
});
