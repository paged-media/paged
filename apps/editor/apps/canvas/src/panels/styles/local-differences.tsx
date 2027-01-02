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

// "Only this headline" (the brief's 16.05 and 16.02): the selected text's
// LOCAL differences from its styles, each beside the value the style would
// give it, with a reset that takes that one value off. The facts are the
// engine's provenance read (protocol 91, engine ADR 1389): a value set on
// the run or the paragraph is local, and what it shadows is the style's.
// A reset is `clearProperty` on the selected range for that one path, one
// write and one undo step: the style's value comes back, other local
// values (an inline emphasis) and the style's other uses stay as they are.

import { useEffect, useState } from "react";

import {
  Deferred,
  lazyPart,
  useCanvasClient,
  useContentSelection,
  useStoryRange,
} from "@paged-media/shell";
import {
  onDocumentChange,
  type PropertyFact,
  type ValueSource,
} from "@paged-media/client";

import { storyRangeAddress } from "../../document/story-range";

// The list, with the names of every setting a style has, loads with the
// first text selected.
const LocalDifferencesList = lazyPart(() =>
  import("./local-differences-list").then((m) => ({
    default: m.LocalDifferencesList,
  })),
);

/** A local fact: its path, its value and the value it shadows. */
export interface LocalDifference {
  path: string;
  value: unknown;
  unit: string | null;
  /** The style's (or the default's) value it shadows; undefined when
   *  nothing below sets it. */
  inherited: unknown;
  inheritedSource: ValueSource | null;
}

const isLocal = (s: ValueSource) =>
  s.kind === "character" || s.kind === "paragraph";

/** The local facts of a provenance answer, writable ones only (a reset
 *  needs the path that writes them). */
export function localDifferences(
  facts: readonly PropertyFact[],
  only?: (path: string) => boolean,
): LocalDifference[] {
  const out: LocalDifference[] = [];
  for (const f of facts) {
    if (!f.path || !isLocal(f.source)) continue;
    if (only && !only(f.path)) continue;
    const under = f.shadowed.find((s) => !isLocal(s.source));
    out.push({
      path: f.path,
      value: f.value,
      unit: f.unit,
      inherited: under?.value,
      inheritedSource: under?.source ?? null,
    });
  }
  return out;
}

/** The selection's local differences, read again on every change. */
export function useLocalDifferences(only?: (path: string) => boolean): {
  address: string | null;
  differences: LocalDifference[] | null;
  error: string | null;
} {
  const client = useCanvasClient();
  const { contentSelection } = useContentSelection();
  // The selection as a story range, in story characters; none in a cell.
  const address = storyRangeAddress(useStoryRange(contentSelection));
  const [tick, setTick] = useState(0);
  useEffect(
    () => onDocumentChange(client, () => setTick((n) => n + 1)),
    [client],
  );
  const [read, setRead] = useState<{
    address: string;
    facts: PropertyFact[] | null;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    void client
      .provenance({ items: [{ address, paths: [] }] })
      .then((report) => {
        if (cancelled) return;
        const item = report.items[0];
        setRead({
          address,
          facts: item?.found ? item.facts : null,
          error: item && !item.found ? item.error : null,
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setRead({
          address,
          facts: null,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [client, address, tick]);
  if (!address || !read || read.address !== address)
    return { address, differences: null, error: null };
  return {
    address,
    differences: read.facts ? localDifferences(read.facts, only) : null,
    error: read.error,
  };
}

/** The block under the styles' list; nothing without a selected text. */
export function LocalDifferences({
  read,
}: {
  /** The selection's differences (`useLocalDifferences`). */
  read: ReturnType<typeof useLocalDifferences>;
}) {
  return read.address ? (
    <Deferred>
      <LocalDifferencesList {...read} address={read.address} />
    </Deferred>
  ) : null;
}
