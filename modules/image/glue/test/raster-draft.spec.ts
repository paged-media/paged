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

// The rasterImage context as a draft (extensions ADR 1116; image ADR 462,
// amended 2026-12-18): entering arms no tool and changes nothing; the
// edits are listed as pending work until they are applied; applying
// writes them in one document batch, and a failed apply keeps them, the
// session and the frame's picture as they were; Discard takes the
// frame's picture in again.

import { describe, expect, it } from "bun:test";

import type { EditContextContribution } from "@paged-media/plugin-api";

import { pendingItem } from "../src/raster-context";
import { bundleOnFake, C, decoded, quiesce } from "./command-kit";

const raster = (contexts: EditContextContribution[]) =>
  contexts.find((c) => c.type === "rasterImage")!;

async function drafted() {
  const k = await bundleOnFake({ drafts: true });
  await k.ingest();
  return { k, ctx: raster(k.contexts) };
}

describe("the rasterImage context is a draft", () => {
  it("a host that applies drafts gets the draft policy; one that does not keeps commit-if-safe", async () => {
    const { k, ctx } = await drafted();
    expect(ctx.exitPolicy).toBe("draft");
    expect(typeof ctx.onApply).toBe("function");
    expect(typeof ctx.onSaveCopy).toBe("function");
    k.dispose();
    const old = await bundleOnFake();
    expect(raster(old.contexts).exitPolicy).toBe("commit-if-safe");
    old.dispose();
  });

  it("starts in inspection: no entry mode, so the host arms no tool, and a clean image has no pending work", async () => {
    const { k, ctx } = await drafted();
    expect(ctx.entryMode).toBeUndefined();
    expect(ctx.toolIds?.length).toBeGreaterThan(0);
    expect(ctx.isDirty?.()).toBe(false);
    expect(ctx.pendingWork?.()).toEqual([]);
    expect(k.session.state().history?.undoSteps ?? []).toEqual([]);
    k.dispose();
  });

  it("an edit is pending work until it is applied; applying writes one batch and clears it", async () => {
    const { k, ctx } = await drafted();
    await k.run(`${C}.rotateCw`);
    await k.run(`${C}.flipHorizontal`);
    expect(ctx.isDirty?.()).toBe(true);
    expect(ctx.pendingWork?.().map((w) => w.label)).toEqual([
      "Rotate 90° clockwise",
      "Flip horizontal",
    ]);
    expect(k.docOps()).toEqual([]);
    const result = await ctx.onApply!();
    expect(result).toEqual({ ok: true });
    expect(k.docOps().map((o) => o.op)).toEqual(["batch"]);
    expect(ctx.isDirty?.()).toBe(false);
    expect(ctx.pendingWork?.()).toEqual([]);
    // Only what came after the apply is pending again.
    await k.run(`${C}.rotateCw`);
    expect(ctx.pendingWork?.().map((w) => w.label)).toEqual([
      "Rotate 90° clockwise",
    ]);
    k.dispose();
  });

  it("a failed apply says why and keeps the draft and the frame's picture", async () => {
    const { k, ctx } = await drafted();
    await k.run(`${C}.rotateCw`);
    const before = await decoded(k.fake.placed.get("u1")!);
    const session = k.session as unknown as {
      commitToDocument(): Promise<boolean>;
    };
    session.commitToDocument = async () => false;
    const result = await ctx.onApply!();
    expect(result.ok).toBe(false);
    expect(typeof result.reason).toBe("string");
    expect(result.reason!.length).toBeGreaterThan(0);
    expect(ctx.isDirty?.()).toBe(true);
    expect(ctx.pendingWork?.().map((w) => w.label)).toEqual([
      "Rotate 90° clockwise",
    ]);
    expect(k.docOps()).toEqual([]);
    expect(await decoded(k.fake.placed.get("u1")!)).toEqual(before);
    k.dispose();
  });

  it("Discard takes the frame's picture in again: nothing pending, the document untouched", async () => {
    const { k, ctx } = await drafted();
    await k.run(`${C}.rotateCw`);
    expect(k.session.state().source?.width).toBe(2);
    ctx.onCancel?.();
    await quiesce(k.session);
    expect(ctx.isDirty?.()).toBe(false);
    expect(ctx.pendingWork?.()).toEqual([]);
    expect(k.session.state().source?.width).toBe(4);
    expect(k.docOps()).toEqual([]);
    k.dispose();
  });

  it("Save a copy hands the image to the host's saver and leaves the document alone", async () => {
    const saved: string[] = [];
    const k = await bundleOnFake({
      drafts: true,
      shell: {
        saveFile: async (o) => {
          saved.push(o.suggestedName);
          return true;
        },
      },
    });
    await k.ingest();
    const ctx = raster(k.contexts);
    await k.run(`${C}.rotateCw`);
    expect(await ctx.onSaveCopy!()).toEqual({ ok: true });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatch(/\.png$/);
    expect(k.docOps()).toEqual([]);
    expect(ctx.isDirty?.()).toBe(true);
    k.dispose();
  });
});

describe("pendingItem", () => {
  it("splits a step that names its value", () => {
    expect(pendingItem("Exposure · +0.3 EV")).toEqual({
      label: "Exposure",
      value: "+0.3 EV",
    });
    expect(pendingItem("Crop: 3 × 4")).toEqual({
      label: "Crop",
      value: "3 × 4",
    });
    expect(pendingItem("Flip horizontal")).toEqual({
      label: "Flip horizontal",
    });
  });
});
