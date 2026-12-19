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

// Object > Insert star… (Illustrator's Star dialog): Radius 1 (the tips),
// Radius 2 (the valleys), points and rotation. OK runs `paged.insert.star`
// with those values: the star lands centred on the current page as ONE undo
// step, live where the engine draws it (an upright star with Radius 2 the
// smaller). The values last used are kept for the session of this editor.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  documentScoped,
  useScoped,
  type EditorScope,
  Deferred,
  lazyPart,
  useWarm,
} from "@paged-media/shell";

/** What the dialog sets. */
export interface StarOptions {
  radius1: number;
  radius2: number;
  points: number;
  rotationDeg: number;
}

/** Whether the dialog is open, per editor. */
const OPEN = documentScoped("starDialog", () =>
  createValueStore<boolean>(false),
);

export function openStarDialog(scope: EditorScope): void {
  scope.get(OPEN).set(true);
}

const loadStarForm = () => import("./star-form");
const StarForm = lazyPart(loadStarForm);

export function StarDialog() {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  useWarm(loadStarForm);
  const close = () => store.set(false);
  return open ? (
    <Deferred onFailed={close}>
      <StarForm close={close} />
    </Deferred>
  ) : null;
}
