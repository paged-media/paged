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

// A read of the engine that follows the document: run when its key
// changes and again after every change to the document (a mutation, an
// undo, a script: `changesTheDocument`), the way `useCollectionRead` reads
// a collection. A failed read is told apart from an answer: `error` says
// why and `retry` reads again (Direct Layout: a failure is never an empty
// list). The panels of protocol 92's lookups (engine ADR 1390) read
// through `useLookup`.

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  changesTheDocument,
  type CanvasClient,
  type LookupAnswer,
  type LookupQuery,
} from "@paged-media/client";
import { useCanvasClient } from "@paged-media/shell";

export interface EngineRead<T> {
  /** The last answer for this key; null before one (or with no key). */
  value: T | null;
  /** Why the last read failed; null when it did not. */
  error: string | null;
  retry(): void;
}

/** Read `read` for `key` (null: nothing to read) and after every change
 *  to the document. */
export function useEngineRead<T>(
  key: string | null,
  read: (client: CanvasClient) => Promise<T>,
): EngineRead<T> {
  const client = useCanvasClient();
  const latest = useRef(read);
  useLayoutEffect(() => {
    latest.current = read;
  });
  const [state, setState] = useState<{
    key: string | null;
    value: T | null;
    error: string | null;
  }>({ key: null, value: null, error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    const run = () => {
      void latest
        .current(client)
        .then((value) => {
          if (!cancelled) setState({ key, value, error: null });
        })
        .catch((err: unknown) => {
          if (!cancelled)
            setState((prev) => ({
              key,
              value: prev.key === key ? prev.value : null,
              error: err instanceof Error ? err.message : String(err),
            }));
        });
    };
    run();
    const off = client.subscribe((msg) => {
      if (changesTheDocument(msg)) run();
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [client, key, attempt]);

  const mine = state.key === key && key !== null;
  return {
    value: mine ? state.value : null,
    error: mine ? state.error : null,
    retry: () => setAttempt((n) => n + 1),
  };
}

/** The answer of one lookup kind. */
export type LookupOf<K extends LookupQuery["kind"]> = Extract<
  LookupAnswer,
  { kind: K }
>["answer"];

/** One of protocol 92's lookups (engine ADR 1390), following the document;
 *  null asks nothing. */
export function useLookup<Q extends LookupQuery>(
  query: Q | null,
): EngineRead<LookupOf<Q["kind"]>> {
  return useEngineRead(query ? JSON.stringify(query) : null, async (c) => {
    const reply = await c.lookup(query!);
    if (reply.kind !== query!.kind)
      throw new Error(`unexpected lookup answer ${reply.kind}`);
    return reply.answer as LookupOf<Q["kind"]>;
  });
}
