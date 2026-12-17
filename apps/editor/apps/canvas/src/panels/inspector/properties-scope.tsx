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

// The scope of a multi-selection: "3 objects · 2 text frames, 1 image".

import { useState } from "react";
import type { ElementGeometryItem, ElementId } from "@paged-media/client";
import { useSelection } from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";
import { M } from "./properties-messages";
import { sameId } from "./properties-routing";

/** One selected object's kind for the scope header: its counted message
 *  ("2 text frames") and its name ("Text frame"). */
function kindOf(
  id: ElementId,
  geometry: ElementGeometryItem | undefined,
): { count: string; name: string } {
  if ((geometry as { hasImage?: boolean } | undefined)?.hasImage === true)
    return { count: M.kindImage, name: M.nameImage };
  switch (id.kind) {
    case "textFrame":
      return { count: M.kindTextFrame, name: M.nameTextFrame };
    case "rectangle":
      return { count: M.kindRectangle, name: M.nameRectangle };
    case "oval":
      return { count: M.kindEllipse, name: M.nameEllipse };
    case "polygon":
      return { count: M.kindPolygon, name: M.namePolygon };
    case "graphicLine":
      return { count: M.kindLine, name: M.nameLine };
    case "group":
      return { count: M.kindGroup, name: M.nameGroup };
    default:
      return { count: M.kindOther, name: M.nameOther };
  }
}

/** "3 objects · 2 text frames, 1 image" — the scope of a multi-selection
 *  (UXI-PNL-010), with the objects listed on request and narrowed from
 *  there. */
export function SelectionScope(props: {
  ids: readonly ElementId[];
  geometry: readonly ElementGeometryItem[];
}) {
  const strings = useStrings();
  const { setElementSelection } = useSelection();
  const [listed, setListed] = useState(false);
  const kinds = new Map<string, number>();
  const rows = props.ids.map((id) => {
    const k = kindOf(
      id,
      props.geometry.find((g) => sameId(g.id, id)),
    );
    kinds.set(k.count, (kinds.get(k.count) ?? 0) + 1);
    return { id, name: k.name };
  });
  const breakdown = [...kinds.entries()]
    .map(([key, count]) => strings.t(key, { count }))
    .join(", ");
  return (
    <div className="px-[14px] pb-2" data-inspector-scope>
      <div className="pg-ui-xs flex items-center justify-between gap-2">
        <span data-inspector-scope-label>
          {strings.t(M.objectCount, { count: props.ids.length })} · {breakdown}
        </span>
        <button
          type="button"
          aria-expanded={listed}
          data-inspector-scope-toggle
          className="border-0 bg-transparent p-0 underline"
          onClick={() => setListed(!listed)}
        >
          {strings.t(listed ? M.hideObjects : M.showObjects)}
        </button>
      </div>
      {listed && (
        <ul className="m-0 list-none p-0 pt-1" data-inspector-scope-list>
          {rows.map(({ id, name }) => (
            <li
              key={`${id.kind}:${JSON.stringify(id.id)}`}
              className="pg-ui-xs flex items-center justify-between gap-2"
            >
              <span>{strings.t(name)}</span>
              <button
                type="button"
                data-select-only={typeof id.id === "string" ? id.id : ""}
                className="border-0 bg-transparent p-0 underline"
                onClick={() => setElementSelection([id])}
              >
                {strings.t(M.selectOnly)}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="pg-ui-xs pt-1" style={{ opacity: 0.75 }}>
        {strings.t(M.relativeHint)}
      </div>
    </div>
  );
}
