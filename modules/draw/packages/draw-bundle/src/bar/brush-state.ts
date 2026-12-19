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

// The vector brush's bar state (Direct Layout 09.40), per editor: the Ink
// a Paintbrush or Blob Brush stroke takes when the user chose one on the
// bar (null: the new objects' fill, as before), and the preset last
// chosen for each brush, against which an edited value reads "(edited)".

import type { BundleHost } from "@paged-media/plugin-api";

import { editorOf } from "../open-document";
import { createBarStore, type BarStore } from "./store";

interface BrushState {
  ink: BarStore<string | null>;
  /** The preset id last chosen, per tool id. */
  chosen: BarStore<Readonly<Record<string, string>>>;
}

const states = new WeakMap<object, BrushState>();

function stateOf(host: BundleHost): BrushState {
  const editor = editorOf(host);
  let s = states.get(editor);
  if (!s) {
    s = { ink: createBarStore(null), chosen: createBarStore({}) };
    states.set(editor, s);
  }
  return s;
}

/** The swatch a brush stroke takes (null: the new objects' fill). */
export const brushInk = (host: BundleHost): BarStore<string | null> =>
  stateOf(host).ink;

/** The preset last chosen for each brush tool. */
export const brushPresetChosen = (
  host: BundleHost,
): BarStore<Readonly<Record<string, string>>> => stateOf(host).chosen;
