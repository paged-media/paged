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

// Problems (paged.problems): every loaded bundle's host.diagnostics, from
// the one store the editor injects into each bundle host
// (problems-store.ts). The tests publish through that sink, as a bundle's
// `host.diagnostics.set` does.

import { afterEach, describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import type { ElementId, Mutation } from "@paged-media/client";
import { crc32 } from "@paged-media/helpers";
import { covers } from "@paged-media/test-kit";

import { ProblemsPanel } from "../../src/panels/review/problems-panel";
import { problemsOf } from "../../src/panels/review/problems-store";
import { operationFeedbackOf, useFeedbackWiring } from "@paged-media/shell";
import {
  PICTURE_COMMAND_IDS,
  buildPictureCommands,
} from "../../src/commands/target-commands/picture";
import { usePublicationIssuesSource } from "../../src/issues/publication-issues";
import { richScene } from "./fixtures";
import { OVERSET, checksDocument, withInter } from "./support/checks";
import { structureIdml } from "./support/structure";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(() => {
  unmountAll();
});

/** The panel with the app's issue gatherer, as the canvas app mounts it. */
function WithIssues() {
  usePublicationIssuesSource();
  return <ProblemsPanel />;
}

/** The panel, its issue gatherer and the editor's feedback wiring. */
function WithIssuesAndFeedback() {
  useFeedbackWiring();
  usePublicationIssuesSource();
  return <ProblemsPanel />;
}

const pngChunk = (type: string, data: Uint8Array) => {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
};

/** A real grey PNG, `width` × `height` (the engine decodes what it is
 *  given, and a fit needs the picture's pixel size). */
function greyPng(width: number, height: number): Uint8Array {
  const raw = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) raw.fill(128, y * (width + 1) + 1);
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  head.set([8, 0, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", head),
    pngChunk("IDAT", new Uint8Array(deflateSync(raw))),
    pngChunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const mount = () =>
  mountPanel(ProblemsPanel, { id: "paged.problems", scene: richScene });

const rows = (h: PanelHarness<unknown>) =>
  [...h.root.querySelectorAll<HTMLElement>("[data-problem]")].map((r) => ({
    severity: r.getAttribute("data-problem-severity"),
    bundle: r.getAttribute("data-problem-bundle"),
    message: r.querySelector("[data-problem-message]")?.textContent,
    location: r.querySelector("[data-problem-location]")?.textContent,
  }));

describe("Problems panel", () => {
  test("nothing published: says so", async () => {
    covers("panel:paged.problems");
    const h = await mount();
    expect(h.root.querySelector("[data-problems-empty]")?.textContent).toBe(
      "No errors from commands, saving, imports or system events.",
    );
    expect(rows(h)).toEqual([]);
  });

  test("published diagnostics: counted, errors first, with their location", async () => {
    covers("panel:paged.problems");
    const h = await mount();
    await h.act(() => {
      problemsOf(h.scope).publish("media.paged.web", "html", [
        {
          severity: "warning",
          message: "Unknown attribute",
          source: "html",
          line: 9,
        },
        { severity: "error", message: "Unclosed tag", source: "html", line: 3 },
      ]);
      problemsOf(h.scope).publish("media.paged.sheet", "formulas", [
        { severity: "info", message: "Circular reference resolved" },
      ]);
    });
    expect(h.root.querySelector("[data-problems-summary]")?.textContent).toBe(
      "1 error, 1 warning",
    );
    expect(rows(h)).toEqual([
      {
        severity: "error",
        bundle: "media.paged.web",
        message: "Unclosed tag",
        location: "html:3",
      },
      {
        severity: "warning",
        bundle: "media.paged.web",
        message: "Unknown attribute",
        location: "html:9",
      },
      {
        severity: "info",
        bundle: "media.paged.sheet",
        message: "Circular reference resolved",
        location: "formulas",
      },
    ]);
  });

  test("a bundle clearing its key removes its rows; clearing the bundle removes all of them", async () => {
    covers("panel:paged.problems");
    const h = await mount();
    await h.act(() => {
      problemsOf(h.scope).publish("media.paged.web", "html", [
        { severity: "error", message: "A" },
      ]);
      problemsOf(h.scope).publish("media.paged.web", "css", [
        { severity: "error", message: "B" },
      ]);
    });
    expect(rows(h)).toHaveLength(2);
    await h.act(() => problemsOf(h.scope).clear("media.paged.web", "html"));
    expect(rows(h).map((r) => r.message)).toEqual(["B"]);
    await h.act(() => problemsOf(h.scope).clear("media.paged.web"));
    expect(h.root.querySelector("[data-problems-empty]")).not.toBeNull();
  });

  test("clicking a problem opens the reporting bundle's panel", async () => {
    covers("panel:paged.problems");
    const h = await mount();
    h.registerPanel({
      id: "media.paged.web.panel.html",
      title: "HTML",
      component: () => null,
    });
    await h.act(() =>
      problemsOf(h.scope).publish("media.paged.web", "html", [
        { severity: "error", message: "Unclosed tag" },
      ]),
    );
    await h.click(h.root.querySelector("[data-problem]")!);
    expect(h.dock()).toMatchObject({ active: "media.paged.web.panel.html" });
  });

  // UX audit F-09 (fixed): in a document with missing links, Publication
  // health counted them while Problems said "No problems detected". Since
  // Direct Layout PN-2 (the brief's 22.15) the document's own findings are
  // Preflight's: the panel's Preflight link counts them, and opens it.
  test("PN-350 (UX F-09): a missing link in the document is counted by the Preflight link, not as activity", async () => {
    covers("panel:paged.problems");
    // The structure fixture places an image whose file is not there.
    const h = await mountPanel(WithIssues, {
      id: "paged.problems",
      document: structureIdml(),
    });
    const links = (await h.client.collection("links")) as Array<{
      status?: string;
    }>;
    expect(links.some((l) => l.status === "missing")).toBe(true);
    const link = h.root.querySelector<HTMLElement>(
      "[data-activity-preflight]",
    )!;
    expect(
      Number(link.getAttribute("data-activity-preflight")),
    ).toBeGreaterThan(0);
    expect(link.textContent).toMatch(/^Preflight: \d+ publication issues?$/);
    // Not listed twice: the log has no row for it.
    expect(h.root.querySelector("[data-problems-empty]")?.textContent).toBe(
      "No errors from commands, saving, imports or system events.",
    );
    h.registerPanel({
      id: "paged.preflight",
      title: "Preflight",
      component: () => null,
    } as never);
    await h.click(link);
    expect(h.dock()).toMatchObject({ active: "paged.preflight" });
  });

  test("a refusal from the log is listed with its reason and dismissed; the Preflight link keeps its live count", async () => {
    covers("panel:paged.problems");
    const h = await mountPanel(WithIssues, {
      id: "paged.problems",
      document: checksDocument(),
    });
    await withInter(h);
    await h.act(() => h.client.mutate(OVERSET));
    await h.settle();
    const preflight = () =>
      h.root.querySelector<HTMLElement>("[data-activity-preflight]")!;
    expect(preflight().textContent).toBe(
      "Preflight: 1 publication issue, 1 overset story",
    );
    await h.act(() =>
      operationFeedbackOf(h.scope).report({
        action: "Fit frame to content",
        outcome: "blocked",
        reason: "the frame's layer is locked",
        source: "paged.object.fitFrameToContent",
      }),
    );
    expect(rows(h).map((r) => r.message)).toEqual([
      "Fit frame to content: the frame's layer is locked",
    ]);
    await h.click(h.root.querySelector<HTMLElement>("[data-problem-dismiss]")!);
    expect(rows(h)).toEqual([]);
    expect(preflight().textContent).toBe(
      "Preflight: 1 publication issue, 1 overset story",
    );
  });

  // Editor ADR 1219 — UX audit F-02: an operation that failed and left an
  // issue is listed until it is resolved or dismissed.
  test("F-02: a failed open is listed with what changed; Dismiss takes it out", async () => {
    covers("panel:paged.problems");
    const h = await mount();
    await h.act(() =>
      operationFeedbackOf(h.scope).report({
        action: "open broken.idml",
        outcome: "recoverable-failure",
        reason: "the file is damaged",
        document: "unchanged",
        key: "paged.open|broken.idml",
        source: "paged.open",
        channel: "problem",
      }),
    );
    expect(rows(h)[0]).toMatchObject({
      severity: "warning",
      bundle: "paged.open",
      message:
        "Could not open broken.idml: the file is damaged. Nothing changed.",
    });
    await h.click(h.root.querySelector<HTMLElement>("[data-problem-dismiss]")!);
    expect(rows(h)).toEqual([]);
  });

  // Editor ADR 1222 — a bundle's loss rows are one row that opens the
  // compatibility report, where each is explained.
  test("loss rows are one row: N differences, opening the compatibility report", async () => {
    covers("panel:paged.problems");
    const h = await mount();
    await h.act(() =>
      problemsOf(h.scope).publish(
        "media.paged.slide",
        "media.paged.slide/import",
        [
          {
            severity: "warning",
            message: "a",
            loss: { code: "pptx.effect.unsupported", count: 2 },
          },
          {
            severity: "warning",
            message: "b",
            loss: { code: "dml.3d.camera", count: 1 },
          },
          { severity: "info", message: "opened from a template" },
        ],
      ),
    );
    expect(rows(h).map((r) => r.message)).toEqual([
      "3 differences from the source file: see the compatibility report",
      "opened from a template",
    ]);
  });

  test("DL-22.15 — Refuse a fit command on a locked layer while one story is overset. Dismiss the refusal and confirm that the Preflight link still reports one story", async () => {
    covers("panel:paged.problems", "command:paged.picture.fitImage");
    const h = await mountPanel(WithIssuesAndFeedback, {
      id: "paged.problems",
      document: checksDocument(),
    });
    await withInter(h);
    await h.act(() => h.client.mutate(OVERSET));
    // A picture frame on page 1, on a layer of its own, then locked.
    const m = async (mutation: unknown) => {
      const r = await h.mutate(mutation as Mutation);
      if (r.kind !== "mutationApplied") throw new Error(JSON.stringify(r));
      return r;
    };
    const placed = await m({
      op: "insertFrame",
      args: { pageId: h.handle!.pageIds[0], bounds: [72, 72, 272, 372] },
    });
    const frame = (placed as { payload: { createdId: ElementId } }).payload
      .createdId;
    await m({
      op: "placeImage",
      args: { elementId: String(frame.id), uri: "file:///photo.png" },
    });
    await m({
      op: "replaceImageBytes",
      args: { elementId: String(frame.id), bytes: Array.from(greyPng(40, 20)) },
    });
    await m({ op: "layerInsert", args: { position: 0, name: "Pictures" } });
    const layers = (await h.client.collection("layers")) as Array<{
      selfId: string;
      name: string;
    }>;
    const layer = layers.find((l) => l.name === "Pictures")!.selfId;
    const address = `${frame.kind}:${String(frame.id)}`;
    await m({
      op: "set",
      args: {
        address,
        path: "itemLayer",
        value: { type: "text", value: layer },
      },
    });
    const lockLayer = (locked: boolean) =>
      m({
        op: "set",
        args: {
          address: `layer:${layer}`,
          path: "layerLocked",
          value: { type: "bool", value: locked },
        },
      });
    await lockLayer(true);
    // The app's Fit image, its refusals said as operation feedback.
    h.registries.commands.register(
      buildPictureCommands({
        report: () => {
          throw new Error("a lock refusal is operation feedback");
        },
        clear: () => {},
        role: () => "author",
        addressOf: (id) => `${id.kind}:${String(id.id)}`,
        refuse: (report) => operationFeedbackOf(h.scope).report(report),
      }).find((c) => c.id === PICTURE_COMMAND_IDS.fitImage)!,
    );
    await h.select([frame]);
    const picture = async () =>
      JSON.stringify(await h.get(address, "imageContentTransform"));
    const before = await picture();
    const preflight = () =>
      h.root.querySelector<HTMLElement>("[data-activity-preflight]")!;
    await h.settle();
    expect(preflight().textContent).toBe(
      "Preflight: 1 publication issue, 1 overset story",
    );

    // Fit image on the locked layer: refused, said, nothing changed.
    await h.act(() =>
      h.registries.commands.invoke(PICTURE_COMMAND_IDS.fitImage),
    );
    await h.settle();
    expect(rows(h).map((r) => r.message)).toEqual([
      "fit the picture: the Pictures layer is locked",
    ]);
    expect(await picture()).toBe(before);
    // Still locked: no Retry.
    expect(h.root.querySelector("[data-problem-retry]")).toBeNull();

    // Dismiss it: the log is empty, the Preflight link still counts the
    // overset story.
    await h.click(h.root.querySelector<HTMLElement>("[data-problem-dismiss]")!);
    expect(rows(h)).toEqual([]);
    expect(preflight().textContent).toBe(
      "Preflight: 1 publication issue, 1 overset story",
    );
    // Refused again, then the lock is removed: Retry appears while the
    // frame still exists, and runs the fit on it.
    await h.act(() =>
      h.registries.commands.invoke(PICTURE_COMMAND_IDS.fitImage),
    );
    await h.settle();
    expect(h.root.querySelector("[data-problem-retry]")).toBeNull();
    await lockLayer(false);
    for (
      let i = 0;
      i < 20 && !h.root.querySelector("[data-problem-retry]");
      i++
    )
      await h.settle();
    await h.click(h.root.querySelector<HTMLElement>("[data-problem-retry]")!);
    await h.settle();
    expect(rows(h)).toEqual([]);
    expect(await picture()).not.toBe(before);
  });
});
