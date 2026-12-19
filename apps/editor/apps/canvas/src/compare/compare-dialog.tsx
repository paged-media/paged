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

// A read-only look at another state of the document (editor ADRs 1234 and
// 1235): a checkpoint's pages on their own (Preview), or two states side by
// side (Compare) — a checkpoint and the open document, or two layout
// variants — with the regions whose pixels differ boxed on both renders and
// a list of what changed: frames moved, reshaped, restyled, added or
// removed; pictures substituted; text and formatting; style definitions.
// The other state is loaded into a second engine and rendered there; the
// open document is only read. Nothing in this dialog changes anything.
// The request lives here, with the editor; the view, its difference and the
// second engine (`compare-view.tsx`) load the first time one is asked for.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  Deferred,
  documentScoped,
  type EditorScope,
  lazyPart,
  useScoped,
} from "@paged-media/shell";

/** One side of a comparison. */
export type CompareSource =
  | { kind: "current"; label: string }
  | { kind: "library"; docId: string; target: string; label: string };

export interface CompareRequest {
  mode: "preview" | "compare";
  a: CompareSource;
  b?: CompareSource;
}

const REQUEST = documentScoped("compareDialog", () =>
  createValueStore<CompareRequest | null>(null),
);

/** Open `scope`'s compare dialog. */
export function openCompare(scope: EditorScope, request: CompareRequest): void {
  scope.get(REQUEST).set(request);
}

export function compareRequestOf(scope: EditorScope): CompareRequest | null {
  return scope.get(REQUEST).get();
}

const CompareView = lazyPart(() =>
  import("./compare-view").then((m) => ({ default: m.CompareView })),
);

export function CompareDialog() {
  const store = useScoped(REQUEST);
  const request = useSyncExternalStore(store.subscribe, store.get, store.get);
  const close = () => store.set(null);
  return request ? (
    <Deferred onFailed={close}>
      <CompareView request={request} close={close} />
    </Deferred>
  ) : null;
}
