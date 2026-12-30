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

// The image module's ACTIONS (`host.actions`, extensions ADR 344, PM-0015):
// pure steps over an encoded picture that another bundle runs alone or
// chained (data's asset columns, data ADR 563).
//
// What an action does, its parameters, their defaults and every refusal are
// the engine's (image-engine/src/actions.rs, image ADR 496), which also
// writes the definitions below (`generated/actions.json`), so they can be
// registered before the engine is up. This file is the bridge: it registers
// them, hands the picture over, and asks the host's ML service for the
// foreground `remove-background` cuts out (`host.ml.matting`, else
// `host.ml.segment`, extensions ADR 1100).

import type {
  ActionAsset,
  ActionDefinition,
  BundleHost,
  Disposable,
} from "@paged-media/plugin-api";

import { bootEngine, type ImageEngine } from "./engine";
import generated from "./generated/actions.json";

interface Declared {
  id: string;
  title: string;
  input: "asset";
  output: "asset" | "value";
  params: Record<string, unknown>;
  /** A model runs in the middle of it. */
  model: boolean;
}

const DECLARED = generated as Declared[];

function assetOf(input: unknown, id: string): ActionAsset {
  const a = input as Partial<ActionAsset> | null;
  if (!a || !(a.bytes instanceof Uint8Array))
    throw new Error(`${id}: the input is not an asset ({ bytes, mediaType })`);
  return { bytes: a.bytes, mediaType: a.mediaType ?? "" };
}

/** The part of the host the ML-backed action reaches. */
export type ActionMlHost = Pick<BundleHost, "supports" | "ml">;

/** The foreground of a picture from the host's ML service: matting first
 *  (soft edges), else segmentation. `null` when no model answers. */
async function foregroundOf(
  host: ActionMlHost,
  r: { width: number; height: number; rgba: Uint8Array },
): Promise<Uint8Array | null> {
  const image = {
    width: r.width,
    height: r.height,
    data: new Uint8ClampedArray(r.rgba),
  };
  if (host.supports("ml.matting@1")) {
    try {
      return (await host.ml.matting({ image })).alpha.data;
    } catch {
      // Segmentation may still answer.
    }
  }
  return host.supports("ml.segment@1")
    ? (await host.ml.segment({ image })).mask.data
    : null;
}

/** The action definitions over an engine boot (injected by tests). The one a
 *  model runs in is there only where the host can ask one; the model's
 *  presence is checked at run time (it moves when one is installed). */
export function imageActions(
  engine: () => Promise<ImageEngine>,
  host?: ActionMlHost,
): ActionDefinition[] {
  return DECLARED.filter((d) => !d.model || host).map(({ model, ...d }) => ({
    ...d,
    async run(input, params) {
      const asset = assetOf(input, d.id);
      const e = await engine();
      const mask =
        model && host && (await foregroundOf(host, e.backgroundPicture(asset)));
      // Without a model the engine's own refusal answers.
      return mask
        ? e.cutOutBackground(asset, mask, params)
        : e.runAction(d.id, asset, params);
    },
  }));
}

/** Register the image actions when the host has an action registry. */
export function registerImageActions(
  host: BundleHost,
  engine: () => Promise<ImageEngine> = bootEngine,
): Disposable | null {
  if (!host.supports("actions@1")) return null;
  const subs = imageActions(engine, host).map((a) => host.actions.register(a));
  return {
    dispose() {
      for (const s of subs.splice(0)) s.dispose();
    },
  };
}
