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

// The ACTIONS' half of the engine facade: the module's actions run in the
// engine (image-engine/src/actions.rs, image ADR 496), always on its CPU
// steps, so the editor, a worker and the native application give the same
// bytes and refuse in the same words. The doors live in
// image-js/src/wasm/action_doors.rs.

import type { ActionAsset } from "@paged-media/plugin-api";

type Params = Readonly<Record<string, unknown>>;

interface ActionOutWasm {
  readonly bytes: Uint8Array | undefined;
  readonly media_type: string;
  /** The answer of an action that gives a value, as JSON. */
  readonly value: string | undefined;
  free(): void;
}

export interface ActionWasm {
  run_action(
    id: string,
    bytes: Uint8Array,
    media_type: string,
    params: string,
  ): ActionOutWasm;
  background_picture(
    bytes: Uint8Array,
    media_type: string,
  ): {
    readonly width: number;
    readonly height: number;
    readonly rgba: Uint8Array;
    free(): void;
  };
  cut_out_background(
    bytes: Uint8Array,
    media_type: string,
    mask: Uint8Array,
    params: string,
  ): ActionOutWasm;
}

export interface ActionEngine {
  /** Run one of the module's actions on an encoded picture. Throws an Error
   *  that says why. */
  runAction(id: string, asset: ActionAsset, params: Params): unknown;
  /** The picture `remove-background` has a model cut out, straight RGBA8. */
  backgroundPicture(asset: ActionAsset): {
    width: number;
    height: number;
    rgba: Uint8Array;
  };
  /** `remove-background` with the model's foreground mask (255 keeps, 0
   *  clears). */
  cutOutBackground(
    asset: ActionAsset,
    mask: Uint8Array,
    params: Params,
  ): unknown;
}

function answer(out: ActionOutWasm): unknown {
  const { bytes, media_type, value } = out;
  out.free();
  return bytes ? { bytes, mediaType: media_type } : JSON.parse(value ?? "null");
}

export function actionEngine(wasm: ActionWasm): ActionEngine {
  return {
    runAction: (id, a, params) =>
      answer(wasm.run_action(id, a.bytes, a.mediaType, JSON.stringify(params))),
    backgroundPicture(a) {
      const p = wasm.background_picture(a.bytes, a.mediaType);
      const { width, height, rgba } = p;
      p.free();
      return { width, height, rgba };
    },
    cutOutBackground: (a, mask, params) =>
      answer(
        wasm.cut_out_background(
          a.bytes,
          a.mediaType,
          mask,
          JSON.stringify(params),
        ),
      ),
  };
}
