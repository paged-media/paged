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

// The selection's place on screen, for what draws it or shows its numbers:
// see live-geometry.ts.

import { useContext, useSyncExternalStore } from "react";

import type { ElementGeometryItem } from "@paged-media/client";

import {
  LiveGeometryContext,
  livePlaces,
  type LiveGeometryDoor,
  type LivePlaces,
} from "./live-geometry";
import { useSelection } from "./selection-context";

const nothing = () => null;
const never = () => () => {};

function useLivePlaces(): {
  live: LivePlaces | null;
  door: LiveGeometryDoor | null;
} {
  const door = useContext(LiveGeometryContext);
  const { elementGeometry } = useSelection();
  const live = useSyncExternalStore(
    door?.store.subscribe ?? never,
    door?.store.get ?? nothing,
    door?.store.get ?? nothing,
  );
  return { live: livePlaces(elementGeometry, live), door };
}

/** The selection's geometry as it is on screen, a pasteboard item placed on
 *  a page: `placedGeometry` at rest, and where the running gesture has the
 *  items while one runs. */
export function useLiveGeometry(): ElementGeometryItem[] {
  const { placedGeometry } = useSelection();
  const { live, door } = useLivePlaces();
  if (!live || !door) return placedGeometry;
  return placedGeometry.map((item, i) => {
    const place = live.places[i];
    return place ? (door.place([place])[0] ?? item) : item;
  });
}

/** The selection's geometry while a gesture moves it, in the space
 *  `elementGeometry` is in; null at rest. */
export function useLiveItems(): ElementGeometryItem[] | null {
  return useLivePlaces().live?.items ?? null;
}
