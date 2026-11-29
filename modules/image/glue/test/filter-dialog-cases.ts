// The filter commands' shared cases, run by both of their suites: the unit
// layer over the fake editor (filter-commands.spec.ts,
// filter-families-commands.spec.ts) and the integration layer over the real
// canvas engine (headless/filter-commands.spec.ts,
// headless/filter-families-commands.spec.ts). The surface gate wants a
// command asserted in both layers; the two layers asserted the same cases
// with two helpers, the integration one weaker. Each case is written here
// once, at the stronger assertions; a suite adds what only its host can see
// (the fake editor's opened panels, the refusal with nothing ingested).
//
// Node has no WebGPU: a dialog opens at its defaults and its preview
// declines honestly (the status names the GPU), OK refuses, Cancel leaves
// the image and its journal as they were; a no-dialog filter refuses the
// same way. What the kernels compute is proved in Rust (image-conformance
// `filters_*.rs`).

import { expect } from "bun:test";

import { filterDef, filterDefaults, type FilterId } from "../src/filters";
import { BLUR_KINDS, type BlurKind } from "../src/filters-blur-gallery";
import type { ImageSession } from "../src/session";
import { C, imageShape, sourcePixels } from "./command-kit";

/** The bundle with the 4×2 image ingested, on either host. */
export interface FilterRig {
  session: ImageSession;
  run(id: string, payload?: unknown): Promise<void>;
  /** The host's proof that the document received nothing. */
  sentNothing(): void;
}

/** `suffix` opens the filter dialog for `id` at its defaults; the GPU
 *  preview declines, OK refuses, and Cancel leaves the image as it was. */
export async function opensTheFilterDialog(
  k: FilterRig,
  suffix: string,
  id: FilterId,
) {
  const before = imageShape(k.session);
  const pixels = await sourcePixels(k.session);
  await k.run(`${C}.${suffix}`);
  const d = k.session.state().dialog;
  expect(d?.kind).toBe("filter");
  if (d?.kind !== "filter") throw new Error("no filter dialog");
  expect(d.filter.id).toBe(id);
  expect(d.filter.values).toEqual(filterDefaults(filterDef(id)));
  expect(d.filter.applied).toBe(false);
  expect(k.session.state().status).toMatch(/GPU-only/);
  expect(imageShape(k.session)).toEqual(before);
  expect(await sourcePixels(k.session)).toEqual(pixels);
  expect(await k.session.commitFilterDialog()).toBe(false);
  expect(await k.session.cancelFilterDialog()).toBe(true);
  expect(k.session.state().dialog).toBeNull();
  expect(imageShape(k.session)).toEqual(before);
  k.sentNothing();
}

/** `suffix` opens the Blur Gallery with `kind` switched on (and only it);
 *  the preview declines and Cancel leaves the image as it was. */
export async function opensTheBlurGallery(
  k: FilterRig,
  suffix: string,
  kind: BlurKind,
) {
  const before = imageShape(k.session);
  await k.run(`${C}.${suffix}`);
  const d = k.session.state().dialog;
  if (d?.kind !== "filter") throw new Error("no filter dialog");
  expect(d.filter.id).toBe("blurGallery");
  for (const b of BLUR_KINDS) expect(d.filter.values[b]).toBe(b === kind);
  expect(k.session.state().status).toMatch(/GPU-only/);
  expect(await k.session.cancelFilterDialog()).toBe(true);
  expect(imageShape(k.session)).toEqual(before);
  k.sentNothing();
}

/** A no-dialog filter refuses without a GPU: the status says so, and the
 *  pixels, the undo steps and the document stay as they were. */
export async function refusesWithoutGpu(k: FilterRig, suffix: string) {
  const before = imageShape(k.session);
  const pixels = await sourcePixels(k.session);
  const steps = k.session.state().history?.undoSteps ?? [];
  await k.run(`${C}.${suffix}`);
  expect(k.session.state().status).toMatch(/GPU-only/);
  expect(await sourcePixels(k.session)).toEqual(pixels);
  expect(k.session.state().history?.undoSteps ?? []).toEqual(steps);
  expect(imageShape(k.session)).toEqual(before);
  k.sentNothing();
}
