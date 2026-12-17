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

// The names of the page items a check's findings are about (the brief's
// 21.09: "Replace 'Rectangle inline:u24' and raw codes with object names
// and locators"): each item's own name (Object options ▸ Name, the
// `itemName` property, as the Layers panel reads it). An item without one
// is named by its kind (`locatorWords`), never by its id.

import { useEffect, useState } from "react";

import type { CanvasClient, ElementId } from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import { itemKey, useCanvasClient } from "@paged-media/shell";

/** The items' own names, by `itemKey`; an item without one is left out. */
export async function objectNames(
  client: Pick<CanvasClient, "elementProperties">,
  items: readonly ElementId[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Map(items.map((i) => [itemKey(i), i])).values()];
  const props = await Promise.all(
    unique.map((id) => client.elementProperties(id).catch(() => null)),
  );
  unique.forEach((id, i) => {
    for (const e of props[i]?.entries ?? []) {
      const v = e.value as { type?: string; value?: unknown } | null;
      if (
        (e.path as string) === "itemName" &&
        v?.type === "text" &&
        typeof v.value === "string" &&
        v.value !== ""
      )
        out.set(itemKey(id), v.value);
    }
  });
  return out;
}

/** The names of `items`, read again when the document changes. */
export function useObjectNames(
  items: readonly (ElementId | null)[],
): ReadonlyMap<string, string> {
  const client = useCanvasClient();
  const [names, setNames] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  // The items as data: the same items read once.
  const key = JSON.stringify(items.filter((i): i is ElementId => i !== null));
  useEffect(() => {
    const list = JSON.parse(key) as ElementId[];
    if (list.length === 0) return;
    let cancelled = false;
    const read = () => {
      void objectNames(client, list).then(
        (found) => {
          if (!cancelled) setNames(found);
        },
        () => undefined,
      );
    };
    read();
    const off = onDocumentChange(client, read);
    return () => {
      cancelled = true;
      off();
    };
  }, [client, key]);
  return names;
}
