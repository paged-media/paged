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

// Object > Transform > Reflect… (Illustrator's dialog): the mirror axis'
// angle (90 flips left to right, 0 top to bottom), an optional PAGE-space
// axis point instead of the selection's centre, and Copy. OK runs
// `paged.transform.reflectHorizontal` with that payload over the selection
// the dialog opened with: ONE batch, one undo step, remembered for
// Transform again. The options last used are kept for the session.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  documentScoped,
  scopeOf,
  useScoped,
  type EditorScope,
  Deferred,
  lazyPart,
  useWarm,
} from "@paged-media/shell";

/** What the dialog sets. */
export interface ReflectOptions {
  angleDeg: number;
  copy: boolean;
  aboutPoint: boolean;
  /** The axis point, page pt. */
  x: number;
  y: number;
}

/** The payload OK sends `paged.transform.reflectHorizontal`. */
export function reflectPayloadFor(
  o: ReflectOptions,
  targets: readonly string[],
) {
  return {
    targets,
    angleDeg: o.angleDeg,
    copy: o.copy,
    ...(o.aboutPoint ? { pivot: [o.x, o.y] as [number, number] } : {}),
  };
}

/** The addresses the dialog acts on, or null when it is closed. */
const OPEN = documentScoped("reflectDialog", () =>
  createValueStore<readonly string[] | null>(null),
);

export function openReflect(
  scope: EditorScope,
  targets: readonly string[],
): void {
  scope.get(OPEN).set(targets);
}

/** `ReflectCommandDeps.openOptions` for the app. */
export const openReflectOptions = (
  paged: unknown,
  addresses: readonly string[],
): void => openReflect(scopeOf(paged), addresses);

const loadReflectForm = () => import("./reflect-form");
const ReflectForm = lazyPart(loadReflectForm);

export function ReflectDialog() {
  const store = useScoped(OPEN);
  const targets = useSyncExternalStore(store.subscribe, store.get, store.get);
  useWarm(loadReflectForm);
  const close = () => store.set(null);
  return targets ? (
    <Deferred onFailed={close}>
      <ReflectForm targets={targets} close={close} />
    </Deferred>
  ) : null;
}
