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

// What a text variable's uses print (the brief's 17.17), now and with a
// draft of its shared definition. The engine reports, for every use, each
// page it prints on with the text it prints there (`textFields`' `printed`,
// engine ADR 1394): a use on a master prints on every page that shows the
// master, and a running header prints each page's own heading. A draft that
// changes the printed text is read the same way from a SECOND engine holding
// a copy of the document with the draft applied, so the preview is the
// engine's own; the open document is not touched. A draft that only renames
// the variable prints what the uses print now.

import { useEffect, useState } from "react";

import type {
  CanvasClient,
  Mutation,
  TextFieldOccurrence,
} from "@paged-media/client";
import { useCanvasClient, useEditorScope } from "@paged-media/shell";

import { hasSideEngine, openSideDocument } from "../../compare/side-engine";

/** One place a variable prints: a page and its text, or a use that prints
 *  on no page (overset, or a story without a frame). */
export interface PrintedUse {
  /** The occurrence (`field:<story>@<offset>`). */
  use: string;
  pageId: string | null;
  value: string;
}

/** Every page `variableId`'s uses print on, with the text, in the order the
 *  engine lists them; a use that prints nowhere once, with its text. */
export function printedUses(
  all: readonly TextFieldOccurrence[],
  variableId: string,
): PrintedUse[] {
  return all
    .filter((o) => o.kind === "variable" && o.source === variableId)
    .flatMap((o): PrintedUse[] =>
      o.printed.length > 0
        ? o.printed.map((p) => ({
            use: o.id,
            pageId: p.pageId,
            value: p.value,
          }))
        : [{ use: o.id, pageId: null, value: o.value }],
    );
}

async function textFieldsOf(
  client: Pick<CanvasClient, "lookup">,
): Promise<TextFieldOccurrence[]> {
  const reply = await client.lookup({ kind: "textFields" });
  if (reply.kind !== "textFields")
    throw new Error(`unexpected lookup answer ${reply.kind}`);
  return reply.answer;
}

/** A draft's printed text, as the preview reads it. */
export interface PrintedPreview {
  state: "idle" | "checking" | "ready" | "unavailable" | "failed";
  uses: PrintedUse[] | null;
  /** The engine's words when it refused the draft (`failed`). */
  reason: string | null;
}

/**
 * Apply `mutation` to a copy of the open document in a second engine and
 * read what `variableId`'s uses print there. Null when this editor has no
 * second engine; throws with the engine's words when it refuses the draft.
 */
export async function previewPrinted(
  scope: ReturnType<typeof useEditorScope>,
  client: Pick<CanvasClient, "exportPaged">,
  mutation: Mutation,
  variableId: string,
): Promise<PrintedUse[] | null> {
  if (!hasSideEngine(scope)) return null;
  const side = await openSideDocument(scope, await client.exportPaged());
  if (!side) return null;
  try {
    const reply = await side.client.mutate(mutation);
    if (reply.kind !== "mutationApplied") {
      const error = (reply.payload as { error?: unknown } | undefined)?.error;
      throw new Error(
        typeof error === "string" ? error : JSON.stringify(error ?? reply.kind),
      );
    }
    return printedUses(await textFieldsOf(side.client), variableId);
  } finally {
    side.dispose();
  }
}

/** What `variableId`'s uses print with `mutation` applied, from a copy of
 *  the document in a second engine (debounced); idle with no mutation. */
export function usePrintedPreview(
  variableId: string,
  mutation: Mutation | null,
): PrintedPreview {
  const scope = useEditorScope();
  const client = useCanvasClient();
  const key = mutation ? JSON.stringify([variableId, mutation]) : "";
  // No second engine: nothing to wait for.
  const can = hasSideEngine(scope);
  const [read, setRead] = useState<{
    key: string;
    uses: PrintedUse[] | null | undefined;
    reason: string | null;
  }>({ key: "", uses: undefined, reason: null });
  useEffect(() => {
    if (!key || !can) return;
    const [id, draft] = JSON.parse(key) as [string, Mutation];
    let live = true;
    const timer = setTimeout(() => {
      void previewPrinted(scope, client, draft, id)
        .then((uses) => {
          if (live) setRead({ key, uses, reason: null });
        })
        .catch((err: unknown) => {
          if (live)
            setRead({
              key,
              uses: undefined,
              reason: err instanceof Error ? err.message : String(err),
            });
        });
    }, 150);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [scope, client, key, can]);
  if (!key) return { state: "idle", uses: null, reason: null };
  if (!can) return { state: "unavailable", uses: null, reason: null };
  if (read.key !== key) return { state: "checking", uses: null, reason: null };
  if (read.reason !== null)
    return { state: "failed", uses: null, reason: read.reason };
  if (!read.uses) return { state: "unavailable", uses: null, reason: null };
  return { state: "ready", uses: read.uses, reason: null };
}
