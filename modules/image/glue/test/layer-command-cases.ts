// The Layer menu's Photoshop-parity commands (WP5.3), one case per verb,
// run by both of their suites: layer-commands.spec.ts over the fake editor
// (the unit layer) and headless/layer-commands.spec.ts over the real canvas
// engine (the integration layer). The surface gate wants a command asserted
// in both layers, and the two suites were the same cases written twice;
// each case lives here once, and each suite names the commands its tests
// assert with literal covers() calls.
//
// Without WebGPU each verb runs through its REGISTERED handler, and what it
// does to the ingested 4×2 image's layer stack is asserted — one undo step
// per verb, or a refusal that leaves everything as it was (the GPU-only
// fills and the white-matted flatten say so). The composites behind a merge
// are asserted on the GPU in image-js (layers/parity_tests.rs). A rig says
// in its own terms that the document received nothing (`sentNothing`): the
// fake editor's recorded operations, the real document's change count.

import { expect } from "bun:test";

import type { ImageSession } from "../src/session";
import { C, imageShape, sourcePixels } from "./command-kit";

/** The bundle with the 4×2 image ingested, on either host. */
export interface Rig {
  session: ImageSession;
  run(id: string, payload?: unknown): Promise<void>;
  /** The host's proof that the document received nothing. */
  sentNothing(): void;
  dispose(): void;
}

/** Opens a fresh rig. */
export type Open = () => Promise<Rig>;

export async function newFillSolid(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  await k.run(`${C}.newFillSolid`);
  expect(k.session.state().status).toMatch(/GPU-only/);
  expect(imageShape(k.session)).toEqual(before);
  k.sentNothing();
  k.dispose();
}

export async function newFillGradient(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  await k.run(`${C}.newFillGradient`);
  expect(k.session.state().status).toMatch(/GPU-only/);
  expect(imageShape(k.session)).toEqual(before);
  k.sentNothing();
  k.dispose();
}

export async function newFillPattern(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  await k.run(`${C}.newFillPattern`);
  expect(k.session.state().status).toMatch(/GPU-only/);
  expect(imageShape(k.session)).toEqual(before);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentBrightnessContrast(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentBrightnessContrast`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "brightnessContrast"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentLevels(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentLevels`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "levels"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentCurves(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentCurves`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "curves"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentExposure(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentExposure`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "exposure"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentVibrance(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentVibrance`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "vibrance"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentHueSaturation(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentHueSaturation`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "hueSaturation"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentColorBalance(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentColorBalance`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "colorBalance"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentBlackWhite(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentBlackWhite`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "blackWhite"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentPhotoFilter(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentPhotoFilter`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "photoFilter"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentChannelMixer(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentChannelMixer`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "channelMixer"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentColorLookup(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentColorLookup`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "colorLookup"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentInvert(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentInvert`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "invert"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentPosterize(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentPosterize`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "posterize"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentThreshold(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentThreshold`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "threshold"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentGradientMap(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentGradientMap`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "gradientMap"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function newAdjustmentSelectiveColor(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newAdjustmentSelectiveColor`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => [l.kind, l.adjustKind])).toEqual([
    ["pixels", null],
    ["adjustment", "selectiveColor"],
  ]);
  expect(s.history?.undoSteps).toEqual(["New Adjustment Layer"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function blendingOptions(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.blendingOptions`);
  expect(k.session.state().dialog).toEqual({
    kind: "blendingOptions",
    index: 0,
  });
  k.sentNothing();
  k.dispose();
}

export async function rasterizeLayer(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  await k.run(`${C}.rasterizeLayer`);
  expect(k.session.state().status).toMatch(
    /not a fill layer, smart object or type layer/,
  );
  expect(imageShape(k.session)).toEqual(before);
  k.sentNothing();
  k.dispose();
}

export async function layerViaCopy(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.layerViaCopy`);
  expect(k.session.state().status).toMatch(/select an area first/);
  await k.run(`${C}.selectAll`);
  await k.run(`${C}.layerViaCopy`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => l.name)).toEqual(["Background", "Layer 1"]);
  // Select All is a step of its own (a selection change, ADR 470).
  expect(s.history?.undoSteps).toEqual(["Select All", "Layer via Copy"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function layerViaCut(ingested: Open) {
  const k = await ingested();
  const before = await sourcePixels(k.session);
  await k.run(`${C}.selectAll`);
  await k.run(`${C}.layerViaCut`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => l.name)).toEqual(["Background", "Layer 1"]);
  // Select All is a step of its own (a selection change, ADR 470).
  expect(s.history?.undoSteps).toEqual(["Select All", "Layer via Cut"]);
  // The cut layer alone shows: the composite is the original.
  expect(await sourcePixels(k.session)).toEqual(before);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function mergeDown(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  await k.run(`${C}.mergeDown`);
  expect(k.session.state().status).toMatch(/no layer below/);
  expect(imageShape(k.session)).toEqual(before);
  k.sentNothing();
  k.dispose();
}

export async function mergeVisible(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  await k.run(`${C}.mergeVisible`);
  expect(k.session.state().status).toMatch(/two visible layers/);
  expect(imageShape(k.session)).toEqual(before);
  k.sentNothing();
  k.dispose();
}

export async function mergeGroup(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  await k.run(`${C}.mergeGroup`);
  expect(k.session.state().status).toMatch(/not in a group/);
  expect(imageShape(k.session)).toEqual(before);
  k.sentNothing();
  k.dispose();
}

export async function stampVisible(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.stampVisible`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => l.name)).toEqual(["Background", "Layer 1"]);
  expect(s.history?.undoSteps).toEqual(["Stamp Visible"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(1);
  k.sentNothing();
  k.dispose();
}

export async function flattenImage(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  const layers = k.session.state().layers.layers.length;
  await k.run(`${C}.flattenImage`);
  expect(k.session.state().status).toMatch(/Flatten image done/);
  expect(k.session.state().layers.layers).toHaveLength(1);
  expect(imageShape(k.session).source).toEqual(before.source);
  expect(k.session.state().history?.undoLabel).toBe("Flatten Image");
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.layers).toHaveLength(layers);
  k.dispose();
}

export async function alignLeft(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  const px = await sourcePixels(k.session);
  await k.run(`${C}.alignLeft`);
  expect(imageShape(k.session)).toEqual(before);
  expect(await sourcePixels(k.session)).toEqual(px);
  k.sentNothing();
  k.dispose();
}

export async function alignHCenter(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  const px = await sourcePixels(k.session);
  await k.run(`${C}.alignHCenter`);
  expect(imageShape(k.session)).toEqual(before);
  expect(await sourcePixels(k.session)).toEqual(px);
  k.sentNothing();
  k.dispose();
}

export async function alignRight(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  const px = await sourcePixels(k.session);
  await k.run(`${C}.alignRight`);
  expect(imageShape(k.session)).toEqual(before);
  expect(await sourcePixels(k.session)).toEqual(px);
  k.sentNothing();
  k.dispose();
}

export async function alignTop(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  const px = await sourcePixels(k.session);
  await k.run(`${C}.alignTop`);
  expect(imageShape(k.session)).toEqual(before);
  expect(await sourcePixels(k.session)).toEqual(px);
  k.sentNothing();
  k.dispose();
}

export async function alignVCenter(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  const px = await sourcePixels(k.session);
  await k.run(`${C}.alignVCenter`);
  expect(imageShape(k.session)).toEqual(before);
  expect(await sourcePixels(k.session)).toEqual(px);
  k.sentNothing();
  k.dispose();
}

export async function alignBottom(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  const px = await sourcePixels(k.session);
  await k.run(`${C}.alignBottom`);
  expect(imageShape(k.session)).toEqual(before);
  expect(await sourcePixels(k.session)).toEqual(px);
  k.sentNothing();
  k.dispose();
}

export async function distributeHorizontal(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  await k.run(`${C}.distributeHorizontal`);
  expect(k.session.state().status).toMatch(/three layers/);
  expect(imageShape(k.session)).toEqual(before);
  k.sentNothing();
  k.dispose();
}

export async function distributeVertical(ingested: Open) {
  const k = await ingested();
  const before = imageShape(k.session);
  await k.run(`${C}.distributeVertical`);
  expect(k.session.state().status).toMatch(/three layers/);
  expect(imageShape(k.session)).toEqual(before);
  k.sentNothing();
  k.dispose();
}

export async function linkLayers(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.addLayer`);
  await k.run(`${C}.linkLayers`);
  const s = k.session.state();
  const links = s.layers.layers.map((l) => l.link);
  expect(links[0]).not.toBeNull();
  expect(links[1]).toBe(links[0]!);
  expect(s.history?.undoSteps.at(-1)).toBe("Link Layers");
  k.sentNothing();
  k.dispose();
}

export async function unlinkLayer(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.addLayer`);
  await k.run(`${C}.linkLayers`);
  await k.run(`${C}.unlinkLayer`);
  const s = k.session.state();
  expect(s.layers.layers.map((l) => l.link)).toEqual([null, null]);
  expect(s.history?.undoSteps.at(-1)).toBe("Unlink Layer");
  k.sentNothing();
  k.dispose();
}

export async function newLayerComp(ingested: Open) {
  const k = await ingested();
  await k.run(`${C}.newLayerComp`);
  const s = k.session.state();
  expect(
    s.layers.comps.map((c) => [c.name, c.visibility, c.position, c.appearance]),
  ).toEqual([["Layer Comp 1", true, true, true]]);
  expect(s.history?.undoSteps).toEqual(["New Layer Comp"]);
  await k.run(`${C}.undo`);
  expect(k.session.state().layers.comps).toHaveLength(0);
  k.sentNothing();
  k.dispose();
}
