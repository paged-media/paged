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

// @feat: image.layers.photoshop-parity
//
// The integration twin of layer-commands.spec.ts: the Layer menu's
// parity commands against the REAL canvas engine (the headless host).
// Every verb acts on the image's own layer stack and history; the
// DOCUMENT receives nothing until Commit. The cases are
// ../layer-command-cases.ts, shared with the unit suite; the document
// receiving nothing is the real document's change count here.

import { describe, expect, it } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { bundleOnHeadless } from "../command-kit";
import * as L from "../layer-command-cases";

async function ingested(): Promise<L.Rig> {
  const k = await bundleOnHeadless();
  await k.ingest();
  return { ...k, sentNothing: () => expect(k.changes()).toBe(0) };
}

describe("the Layer menu's parity commands over the real document [image.layers.photoshop-parity]", () => {
  it("newFillSolid declines without WebGPU (the fill renders on the GPU) and changes nothing", async () => {
    covers("command:media.paged.image.command.newFillSolid");
    await L.newFillSolid(ingested);
  });

  it("newFillGradient declines without WebGPU (the fill renders on the GPU) and changes nothing", async () => {
    covers("command:media.paged.image.command.newFillGradient");
    await L.newFillGradient(ingested);
  });

  it("newFillPattern declines without WebGPU (the fill renders on the GPU) and changes nothing", async () => {
    covers("command:media.paged.image.command.newFillPattern");
    await L.newFillPattern(ingested);
  });

  it("newAdjustmentBrightnessContrast adds a Brightness/Contrast layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentBrightnessContrast");
    await L.newAdjustmentBrightnessContrast(ingested);
  });

  it("newAdjustmentLevels adds a Levels layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentLevels");
    await L.newAdjustmentLevels(ingested);
  });

  it("newAdjustmentCurves adds a Curves layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentCurves");
    await L.newAdjustmentCurves(ingested);
  });

  it("newAdjustmentExposure adds a Exposure layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentExposure");
    await L.newAdjustmentExposure(ingested);
  });

  it("newAdjustmentVibrance adds a Vibrance layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentVibrance");
    await L.newAdjustmentVibrance(ingested);
  });

  it("newAdjustmentHueSaturation adds a Hue/Saturation layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentHueSaturation");
    await L.newAdjustmentHueSaturation(ingested);
  });

  it("newAdjustmentColorBalance adds a Color Balance layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentColorBalance");
    await L.newAdjustmentColorBalance(ingested);
  });

  it("newAdjustmentBlackWhite adds a Black & White layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentBlackWhite");
    await L.newAdjustmentBlackWhite(ingested);
  });

  it("newAdjustmentPhotoFilter adds a Photo Filter layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentPhotoFilter");
    await L.newAdjustmentPhotoFilter(ingested);
  });

  it("newAdjustmentChannelMixer adds a Channel Mixer layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentChannelMixer");
    await L.newAdjustmentChannelMixer(ingested);
  });

  it("newAdjustmentColorLookup adds a Color Lookup layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentColorLookup");
    await L.newAdjustmentColorLookup(ingested);
  });

  it("newAdjustmentInvert adds a Invert layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentInvert");
    await L.newAdjustmentInvert(ingested);
  });

  it("newAdjustmentPosterize adds a Posterize layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentPosterize");
    await L.newAdjustmentPosterize(ingested);
  });

  it("newAdjustmentThreshold adds a Threshold layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentThreshold");
    await L.newAdjustmentThreshold(ingested);
  });

  it("newAdjustmentGradientMap adds a Gradient Map layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentGradientMap");
    await L.newAdjustmentGradientMap(ingested);
  });

  it("newAdjustmentSelectiveColor adds a Selective Color layer as one undo step", async () => {
    covers("command:media.paged.image.command.newAdjustmentSelectiveColor");
    await L.newAdjustmentSelectiveColor(ingested);
  });

  it("blendingOptions opens the Blending Options dialog on the active layer", async () => {
    covers("command:media.paged.image.command.blendingOptions");
    await L.blendingOptions(ingested);
  });

  it("rasterizeLayer refuses on a pixel layer and changes nothing", async () => {
    covers("command:media.paged.image.command.rasterizeLayer");
    await L.rasterizeLayer(ingested);
  });

  it("layerViaCopy needs a selection, then copies it onto a new layer (one undo step)", async () => {
    covers("command:media.paged.image.command.layerViaCopy");
    await L.layerViaCopy(ingested);
  });

  it("layerViaCut moves the selected pixels onto a new layer, the picture unchanged (one undo step)", async () => {
    covers("command:media.paged.image.command.layerViaCut");
    await L.layerViaCut(ingested);
  });

  it("mergeDown refuses on a one-layer stack and changes nothing", async () => {
    covers("command:media.paged.image.command.mergeDown");
    await L.mergeDown(ingested);
  });

  it("mergeVisible refuses on a one-layer stack and changes nothing", async () => {
    covers("command:media.paged.image.command.mergeVisible");
    await L.mergeVisible(ingested);
  });

  it("mergeGroup refuses on a one-layer stack and changes nothing", async () => {
    covers("command:media.paged.image.command.mergeGroup");
    await L.mergeGroup(ingested);
  });

  it("stampVisible stamps the composite onto a new layer (one undo step)", async () => {
    covers("command:media.paged.image.command.stampVisible");
    await L.stampVisible(ingested);
  });

  it("flattenImage flattens without WebGPU, on the CPU fold (image ADR 480); undo brings the layers back", async () => {
    covers("command:media.paged.image.command.flattenImage");
    await L.flattenImage(ingested);
  });

  it("alignLeft of a layer that fills the canvas moves nothing and records no step", async () => {
    covers("command:media.paged.image.command.alignLeft");
    await L.alignLeft(ingested);
  });

  it("alignHCenter of a layer that fills the canvas moves nothing and records no step", async () => {
    covers("command:media.paged.image.command.alignHCenter");
    await L.alignHCenter(ingested);
  });

  it("alignRight of a layer that fills the canvas moves nothing and records no step", async () => {
    covers("command:media.paged.image.command.alignRight");
    await L.alignRight(ingested);
  });

  it("alignTop of a layer that fills the canvas moves nothing and records no step", async () => {
    covers("command:media.paged.image.command.alignTop");
    await L.alignTop(ingested);
  });

  it("alignVCenter of a layer that fills the canvas moves nothing and records no step", async () => {
    covers("command:media.paged.image.command.alignVCenter");
    await L.alignVCenter(ingested);
  });

  it("alignBottom of a layer that fills the canvas moves nothing and records no step", async () => {
    covers("command:media.paged.image.command.alignBottom");
    await L.alignBottom(ingested);
  });

  it("distributeHorizontal needs three layers and changes nothing with one", async () => {
    covers("command:media.paged.image.command.distributeHorizontal");
    await L.distributeHorizontal(ingested);
  });

  it("distributeVertical needs three layers and changes nothing with one", async () => {
    covers("command:media.paged.image.command.distributeVertical");
    await L.distributeVertical(ingested);
  });

  it("linkLayers links the active layer with the one below (one undo step)", async () => {
    covers("command:media.paged.image.command.linkLayers");
    await L.linkLayers(ingested);
  });

  it("unlinkLayer dissolves a link of two (one undo step)", async () => {
    covers("command:media.paged.image.command.unlinkLayer");
    await L.unlinkLayer(ingested);
  });

  it("newLayerComp records a layer comp (one undo step)", async () => {
    covers("command:media.paged.image.command.newLayerComp");
    await L.newLayerComp(ingested);
  });
});
