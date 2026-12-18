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

// The reads the object contexts' controls share: a read again on every
// document change, items' names, and a selection made the way a click
// makes it.

import { onDocumentChange, type ElementId } from "@paged-media/client";
import {
  useCanvasClient,
  useObjectModel,
  useSelection,
} from "@paged-media/shell";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** What `read` answers, read again whenever the document changes;
 *  undefined until it has answered for `key`. */
export function useDocumentRead<T>(
  key: string,
  read: () => Promise<T>,
): T | undefined {
  const client = useCanvasClient();
  const readRef = useRef(read);
  useLayoutEffect(() => {
    readRef.current = read;
  });
  const [state, setState] = useState<{ key: string; value: T } | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      void readRef.current().then(
        (value) => {
          if (live) setState({ key, value });
        },
        () => {
          if (live) setState(null);
        },
      );
    load();
    const off = onDocumentChange(client, load);
    return () => {
      live = false;
      off();
    };
  }, [client, key]);
  return state && state.key === key ? state.value : undefined;
}

/** Items' names (else their kind's word), re-read as the document changes. */
export function useItemNames(
  ids: readonly ElementId[],
  fallback: string,
): string[] {
  const model = useObjectModel();
  const names = useDocumentRead(JSON.stringify(ids), () =>
    Promise.all(
      ids.map((id) =>
        model
          ? model.objects
              .get(model.addressOf(id), "itemName")
              .then((r) =>
                r.kind === "value" && typeof r.value === "string" && r.value
                  ? r.value
                  : fallback,
              )
              .catch(() => fallback)
          : Promise.resolve(fallback),
      ),
    ),
  );
  return names ?? ids.map(() => fallback);
}

/** Select `ids` the way a click does. */
export function useSelect() {
  const client = useCanvasClient();
  const { setElementSelection, setElementGeometry } = useSelection();
  return (ids: ElementId[]) =>
    client
      .setElementSelection(ids, "replace")
      .then(async (applied) => {
        setElementSelection(applied);
        setElementGeometry(await client.elementGeometry(applied));
      })
      .catch(() => {});
}
