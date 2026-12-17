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

// What the selection is, for the Properties panel's routing and title:
// the inspector kinds, the path kinds the Shape suggestions read, a
// lone group's member count and an object type's display name.

import { useEffect, useState } from "react";
import type { ElementId } from "@paged-media/client";
import { useOptionalCanvasClient } from "@paged-media/shell";
import { groupMembersOf } from "../../commands/object";

export type InspectorKind =
  "text" | "image" | "frame" | "page" | "points" | "none";

/** The path kinds the Shape suggestions apply to (paged.draw ADR 370). */
export const SHAPE_KINDS = new Set(["polygon", "rectangle", "graphicLine"]);

export const sameId = (a: ElementId, b: ElementId) =>
  a.kind === b.kind && JSON.stringify(a.id) === JSON.stringify(b.id);

export function groupIdOf(id: ElementId | undefined): string | null {
  return id?.kind === "group" && typeof id.id === "string" ? id.id : null;
}

/** How many objects the group holds directly (a nested group is one),
 *  read off the scene tree; null until it has answered. `refresh` is the
 *  geometry mirror, which every change to the selection's content
 *  replaces. */
export function useGroupMemberCount(
  groupId: string | null,
  refresh: unknown,
): number | null {
  const client = useOptionalCanvasClient();
  const [answer, setAnswer] = useState<{
    groupId: string;
    count: number;
  } | null>(null);
  useEffect(() => {
    if (!client || !groupId) return;
    let live = true;
    client
      .sceneTree()
      .then((roots) => {
        if (live)
          setAnswer({ groupId, count: groupMembersOf(roots, groupId).length });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [client, groupId, refresh]);
  return answer && answer.groupId === groupId ? answer.count : null;
}

/** "webFrame" → "Web frame" — the breadcrumb's title-casing rule. */
export function humanizeType(type: string): string {
  const spaced = type.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
