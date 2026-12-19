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
// "Apply style changes?" (Direct Layout 13.15), the part the first load
// holds: what a redefinition from the selected words proposes (from the
// engine's provenance read), the opener the Paragraph Styles panel calls and
// the dialog's open state. The dialog itself (`apply-style-changes.tsx`)
// loads the first time a redefinition opens it.

import { useSyncExternalStore } from "react";

import type { CanvasClient } from "@paged-media/client";
import {
  createValueStore,
  documentScoped,
  Deferred,
  lazyPart,
  useCanvasClient,
  useEditorScope,
  useScoped,
} from "@paged-media/shell";

import { useOpenStyleReview, type OpenedStyleReview } from "./edit-style";

/** The properties a redefinition takes from the selection, by
 *  object-model path; the last is the one the dry run lays out. */
const PROPERTIES = ["characterFontSize", "characterLeading"] as const;

/** A change of the style the selection proposes. */
export interface StyleChangeProposal {
  readonly path: string;
  /** The style's value now, in points (null: the style sets none). */
  readonly old: number | null;
  /** The selection's local value, in points. */
  readonly proposed: number;
}

/** What redefining the selection's paragraph style would change. */
export interface StyleRedefinition {
  /** The style's ADR 131 address (`style:paragraph/<id>`). */
  readonly style: string;
  readonly name: string;
  readonly changes: readonly StyleChangeProposal[];
}

const points = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/** The redefinition the text at `range` (a `storyRange:` address)
 *  proposes for its paragraph style, from the engine's provenance read:
 *  each of {@link PROPERTIES} set locally on the text, to a value its
 *  style does not have. Null when the range names no text or no style. */
export async function redefinitionFrom(
  client: Pick<CanvasClient, "provenance">,
  range: string,
): Promise<StyleRedefinition | null> {
  const report = await client.provenance({
    items: [{ address: range, paths: [...PROPERTIES] }],
  });
  const item = report.items[0];
  if (!item?.found) return null;
  const style = item.styles
    .map((s) => s.chain[0])
    .find((s) => s?.collection === "paragraph");
  if (!style) return null;
  const changes: StyleChangeProposal[] = [];
  for (const path of PROPERTIES) {
    const fact = item.facts.find((f) => f.path === path);
    const kind = fact?.source.kind;
    if (!fact || (kind !== "character" && kind !== "paragraph")) continue;
    const proposed = points(fact.value);
    if (proposed === null) continue;
    const inherited = fact.shadowed.find(
      (s) => s.source.kind === "style" || s.source.kind === "default",
    );
    const old = inherited ? points(inherited.value) : null;
    if (old === proposed) continue;
    changes.push({ path, old, proposed });
  }
  return { style: `style:paragraph/${style.id}`, name: style.name, changes };
}

export interface OpenRedefinition {
  readonly redefinition: StyleRedefinition;
  /** The review of the style's definition; null when there is nothing to
   *  redefine. */
  readonly opened: OpenedStyleReview | null;
}

const OPEN = documentScoped("applyStyleChanges", () =>
  createValueStore<OpenRedefinition | null>(null),
);

/** Redefine the paragraph style of the text at `range` from it: opens
 *  "Apply style changes?". False when the range names no styled text. */
export function useRedefineStyle(): (range: string) => Promise<boolean> {
  const scope = useEditorScope();
  const client = useCanvasClient();
  const openReview = useOpenStyleReview();
  return async (range) => {
    const redefinition = await redefinitionFrom(client, range).catch(
      () => null,
    );
    if (!redefinition) return false;
    let opened: OpenedStyleReview | null = null;
    if (redefinition.changes.length > 0) {
      opened = openReview(redefinition.style);
      for (const c of redefinition.changes)
        void opened.review.change(c.path, c.proposed);
    }
    scope.get(OPEN).set({ redefinition, opened });
    return true;
  };
}

const ApplyStyleChanges = lazyPart(() =>
  import("./apply-style-changes").then((m) => ({
    default: m.ApplyStyleChanges,
  })),
);

/** The dialog, while one is open. */
export function ApplyStyleChangesDialog() {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  if (!open) return null;
  return (
    <Deferred onFailed={() => store.set(null)}>
      <ApplyStyleChanges open={open} onClose={() => store.set(null)} />
    </Deferred>
  );
}
