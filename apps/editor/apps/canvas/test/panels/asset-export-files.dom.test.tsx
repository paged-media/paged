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

// Asset export's files (the brief's 21.01), over the real engine: with no
// asset the panel leads with what collects one; the files to create are
// listed with their scale, name and final pixels before anything is
// written; two files under one name block the export, from the panel and
// from the command alike, until the names are unique.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ElementId, Mutation } from "@paged-media/client";
import { unzip } from "@paged-media/helpers";
import { covers } from "@paged-media/test-kit";

import { runAssetExport } from "../../src/asset-export/commands";
import { assetExportStoreOf } from "../../src/asset-export/model";
import { AssetExportPanel } from "../../src/panels/output/asset-export-panel";
import {
  apply,
  richScene,
  type RichScene,
  type SceneBuilder,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

/** What the app's download door received (Blob → object URL → anchor). */
let downloads: Array<{ name: string; type: string; bytes: Uint8Array }> = [];
let restore: (() => void) | null = null;
const pending: Promise<void>[] = [];

beforeEach(() => {
  downloads = [];
  const blobs = new Map<string, Blob>();
  const create = URL.createObjectURL;
  const revoke = URL.revokeObjectURL;
  const click = HTMLAnchorElement.prototype.click;
  let n = 0;
  URL.createObjectURL = (b: Blob) => {
    const url = `blob:test/${n++}`;
    blobs.set(url, b);
    return url;
  };
  URL.revokeObjectURL = () => {};
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.href);
    if (!blob) return;
    const name = this.download;
    pending.push(
      blob.arrayBuffer().then((buf) => {
        downloads.push({ name, type: blob.type, bytes: new Uint8Array(buf) });
      }),
    );
  };
  restore = () => {
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
    HTMLAnchorElement.prototype.click = click;
  };
});

afterEach(() => {
  restore?.();
  unmountAll();
});

type Scene = RichScene & { folds: ElementId[] };

/** Two filled frames, 200 × 100 pt, both named Paper fold. */
const paperScene: SceneBuilder<Scene> = async (ctx) => {
  const scene = await richScene(ctx);
  const folds: ElementId[] = [];
  for (const top of [400, 560]) {
    const id = (
      await apply(ctx.client, {
        op: "insertFrame",
        args: { pageId: scene.pageId, bounds: [top, 72, top + 100, 272] },
      } as Mutation)
    ).createdId!;
    const address = `${id.kind}:${String(id.id)}`;
    for (const [path, value] of [
      ["frameFillColor", { type: "colorRef", value: scene.red }],
      ["itemName", { type: "text", value: "Paper fold" }],
    ] as const)
      await apply(ctx.client, {
        op: "set",
        args: { address, path, value },
      } as unknown as Mutation);
    folds.push(id);
  }
  return { ...scene, folds };
};

const q = (h: PanelHarness<Scene>, sel: string) =>
  h.root.querySelector<HTMLElement>(sel);
const all = (h: PanelHarness<Scene>, sel: string) => [
  ...h.root.querySelectorAll<HTMLElement>(sel),
];
const files = (h: PanelHarness<Scene>) =>
  all(h, "[data-asset-file]").map((r) => [
    r.querySelector("[data-asset-file-scale]")!.textContent,
    r.querySelector("[data-asset-file-name]")!.textContent,
    r.querySelector("[data-asset-file-pixels]")!.textContent,
    r.dataset.assetFileClash === "true",
  ]);

/** A PNG's pixel size, from its IHDR. */
function pngSize(bytes: Uint8Array): string {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return `${v.getUint32(16)} × ${v.getUint32(20)}`;
}

async function until(h: PanelHarness<Scene>, ok: () => boolean) {
  for (let i = 0; i < 400 && !ok(); i++) {
    await h.settle();
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe("Asset export: the files it creates", () => {
  test("DL-21.01 — two objects named Paper fold at 1× and 2×: export is blocked until all four paths are unique, then the ZIP holds the four names", async () => {
    covers("panel:paged.object-export");
    const h = await mountPanel(AssetExportPanel, {
      id: "paged.object-export",
      scene: paperScene,
    });
    // No asset yet: the panel leads with what collects one, and shows no
    // settings for nothing.
    expect(all(h, "[data-asset-lead]").map((b) => b.textContent)).toEqual([
      "Add selection",
      "One combined asset",
      "Add pages",
    ]);
    expect(q(h, "[data-asset-settings]")).toBeNull();
    await h.select(h.scene.folds);
    await h.click(q(h, '[data-asset-lead="selection"]')!);
    // A second scale: 2×, its suffix with it.
    await h.click(q(h, "[data-asset-add-scale]")!);
    const scale = all(h, "[data-asset-setting]")[1]!.querySelector(
      "[data-asset-scale] select",
    ) as HTMLSelectElement;
    await h.user.selectOptions(scale, "2");
    await until(h, () => files(h).every((f) => f[2] !== "Not measured"));
    expect(
      all(h, "[data-asset-name]").map((i) => (i as HTMLInputElement).value),
    ).toEqual(["Paper fold", "Paper fold"]);
    expect(all(h, "[data-asset-size]").map((s) => s.textContent)).toEqual([
      "200 × 100 px at 1×",
      "200 × 100 px at 1×",
    ]);
    // Four files, two names: each taken twice, and export is blocked.
    expect(files(h)).toEqual([
      ["1×", "Paper fold.png", "200 × 100", true],
      ["2×", "Paper fold@2x.png", "400 × 200", true],
      ["1×", "Paper fold.png", "200 × 100", true],
      ["2×", "Paper fold@2x.png", "400 × 200", true],
    ]);
    expect(all(h, "[data-asset-name-clash]").map((c) => c.textContent)).toEqual(
      [
        "Paper fold.png would be written 2 times: by Paper fold and Paper fold. Give the assets different file names to export.",
        "Paper fold@2x.png would be written 2 times: by Paper fold and Paper fold. Give the assets different file names to export.",
      ],
    );
    expect(q(h, "[data-asset-files-summary]")).toBeNull();
    const exportAll = () =>
      q(h, "[data-asset-export-all]") as HTMLButtonElement;
    expect(exportAll().disabled).toBe(true);
    // The command (File ▸ Export All Assets) is blocked the same way.
    const run = await runAssetExport(h.paged);
    expect(run.blocked).toBe(true);
    expect(run.files).toHaveLength(0);
    expect(run.message).toContain("Paper fold.png (2 times)");
    await Promise.all(pending.splice(0));
    expect(downloads).toHaveLength(0);

    // Rename the second asset's file: every path is unique.
    const second = all(h, "[data-asset-name]")[1] as HTMLInputElement;
    await h.user.clear(second);
    await h.user.type(second, "Paper fold back{Enter}");
    await h.settle();
    expect(files(h)).toEqual([
      ["1×", "Paper fold.png", "200 × 100", false],
      ["2×", "Paper fold@2x.png", "400 × 200", false],
      ["1×", "Paper fold back.png", "200 × 100", false],
      ["2×", "Paper fold back@2x.png", "400 × 200", false],
    ]);
    expect(all(h, "[data-asset-name-clash]")).toHaveLength(0);
    expect(q(h, "[data-asset-files-summary]")!.textContent).toBe(
      "4 unique files in Untitled document-assets.zip",
    );
    expect(exportAll().disabled).toBe(false);
    await h.click(exportAll());
    await until(h, () => q(h, "[data-asset-progress]") === null);
    await until(h, () => pending.length > 0 || downloads.length > 0);
    await Promise.all(pending.splice(0));
    expect(downloads).toHaveLength(1);
    expect(downloads[0]!.name).toBe("Untitled document-assets.zip");
    const entries = await unzip(downloads[0]!.bytes);
    expect(entries.map(([name]) => name)).toEqual([
      "Paper fold.png",
      "Paper fold@2x.png",
      "Paper fold back.png",
      "Paper fold back@2x.png",
    ]);
    // The preview's pixels are the files' own.
    expect(entries.map(([, bytes]) => pngSize(bytes))).toEqual([
      "200 × 100",
      "400 × 200",
      "200 × 100",
      "400 × 200",
    ]);
    expect(assetExportStoreOf(h.scope).get().assets).toHaveLength(2);
  });

  test("a vector format has no pixel scale; page transparency shows only for a page in a format that keeps it", async () => {
    covers("panel:paged.object-export");
    const h = await mountPanel(AssetExportPanel, {
      id: "paged.object-export",
      scene: paperScene,
    });
    await h.select([h.scene.folds[0]!]);
    await h.click(q(h, '[data-asset-lead="selection"]')!);
    // An object alone: no page transparency to offer.
    expect(q(h, "[data-asset-transparent]")).toBeNull();
    const store = assetExportStoreOf(h.scope);
    await h.act(() =>
      store.set({
        ...store.get(),
        settings: [{ id: "v", scale: 2, suffix: "", format: "svg" }],
      }),
    );
    expect(q(h, '[data-asset-scale="vector"]')!.textContent).toBe("Vector");
    expect(q(h, "[data-asset-scale] select")).toBeNull();
    expect(files(h)).toEqual([["Vector", "Paper fold.svg", "—", false]]);
    expect(q(h, "[data-asset-files-summary]")!.textContent).toBe("1 file");
    // A page in PNG: transparency applies; in JPEG it does not.
    await h.click(h.view.getByLabelText("Add all artboards and pages"));
    await h.act(() =>
      store.set({
        ...store.get(),
        settings: [{ id: "p", scale: 1, suffix: "", format: "png" }],
      }),
    );
    expect(q(h, "[data-asset-transparent]")).not.toBeNull();
    await h.act(() =>
      store.set({
        ...store.get(),
        settings: [{ id: "j", scale: 1, suffix: "", format: "jpeg" }],
      }),
    );
    expect(q(h, "[data-asset-transparent]")).toBeNull();
  });
});
