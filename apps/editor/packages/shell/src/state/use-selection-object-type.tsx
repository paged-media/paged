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

// Selection-time object-type classification. Until now a plugin's
// ObjectTypeContribution was consulted ONLY on double-click (the edit-
// context entry chain); merely SELECTING a plugin-owned object changed
// nothing. This hook runs the same per-namespace metadata claim against
// the CURRENT single selection so inspectors can show the owning
// bundle's surface (the properties panel's objectType branch).
//
// Same trust line as the entry hook: each contribution's `matches` sees
// ONLY its own `x-paged:<plugin id>` envelope.

import { useEffect, useRef, useState } from "react";
import type { ElementId } from "@paged-media/client";

import { useCanvasClient } from "./canvas-client-context";
import { useSelection } from "./selection-context";
import { useRegistries } from "./registries-context";
import { readEnvelope } from "./use-edit-context-entry";
import type {
  EditContextContribution,
  ObjectTypeContribution,
} from "../registries/edit-context";

export interface SelectionObjectType {
  objectType: ObjectTypeContribution;
  /** The context a double-click would enter — its `panelIds` are the
   *  owning bundle's inspector surface. Null when the type declares no
   *  editContextType (or the context is not registered). */
  editContext: EditContextContribution | null;
}

type Entries = ReadonlyArray<{ value?: unknown }>;

/** `element`'s property entries, or none when they cannot be read (an
 *  unreadable element is unclassified, not an error state). */
async function entriesOf(
  client: ReturnType<typeof useCanvasClient>,
  element: ElementId,
): Promise<Entries> {
  try {
    const props = await client.elementProperties(element);
    return props ? (props.entries as Entries) : [];
  } catch {
    return [];
  }
}

/** The object type that claims `element`, and the context a double-click
 *  would enter; null when none does, without a properties read when no
 *  object type is registered. Outside the hook: the React Compiler does
 *  not compile a conditional inside a `try` (ADR 229). */
async function classifySelection(
  client: ReturnType<typeof useCanvasClient>,
  element: ElementId,
  objectTypes: ReturnType<typeof useRegistries>["objectTypes"],
  editContexts: ReturnType<typeof useRegistries>["editContexts"],
): Promise<SelectionObjectType | null> {
  if (objectTypes.list().length === 0) return null;
  const kind = (element as unknown as { kind?: string }).kind;
  const entries = await entriesOf(client, element);
  for (const ot of objectTypes.list()) {
    const candidate = {
      id: element,
      kind,
      groupChain: [] as readonly string[],
      metadata: ot.metadataKey ? readEnvelope(entries, ot.metadataKey) : null,
    };
    try {
      if (ot.matches(candidate)) {
        return {
          objectType: ot,
          editContext: ot.editContextType
            ? (editContexts.get(ot.editContextType) ?? null)
            : null,
        };
      }
    } catch {
      // A throwing plugin matcher must not break the inspector.
    }
  }
  return null;
}

export function useSelectionObjectType(): SelectionObjectType | null {
  const client = useCanvasClient();
  const { elementSelection } = useSelection();
  const { editContexts, objectTypes } = useRegistries();
  const [resolved, setResolved] = useState<SelectionObjectType | null>(null);
  // Monotonic request stamp — a stale properties read must never clobber
  // the classification of a newer selection.
  const requestRef = useRef(0);
  // Only a single selection has a type. Any other drops the last answer
  // while rendering (React's "storing information from previous
  // renders"), so the next single selection starts from none rather than
  // from a type it does not have.
  const single = elementSelection.length === 1;
  if (!single && resolved !== null) setResolved(null);

  useEffect(() => {
    const req = ++requestRef.current;
    if (!single) return;
    const element = elementSelection[0];
    void classifySelection(client, element, objectTypes, editContexts).then(
      (next) => {
        if (req === requestRef.current) setResolved(next);
      },
    );
    // Registry churn after a selection (a bundle activating late) is not
    // re-observed — the next selection change re-classifies. v1 depth.
  }, [single, elementSelection, client, objectTypes, editContexts]);

  return resolved;
}

/**
 * The edit context a double-click on the current selection would ENTER —
 * the full entry resolution (object types first, then contexts claimed
 * by kind or by their own metadata), not only the object-type lane
 * above. The menu bar uses it to bring a plugin's menu forward while its
 * content is selected (a path → Draw, a raster frame → Image), before
 * the user has entered anything.
 *
 * A MULTI-selection answers too, when every item resolves to the same
 * context (mixed kinds: none). It used to answer for one item only, so a
 * command that needs two of a plugin's frames — paged.web's "Thread web
 * flow into frames" — lost its menu the moment the second frame joined
 * the selection.
 */
export function useSelectionEditContext(): EditContextContribution | null {
  const client = useCanvasClient();
  const { elementSelection } = useSelection();
  const { editContexts, objectTypes } = useRegistries();
  const [resolved, setResolved] = useState<EditContextContribution | null>(
    null,
  );
  const requestRef = useRef(0);
  // An empty selection, or one past the classifying limit, enters nothing:
  // the last answer goes while rendering, as above.
  const classifiable =
    elementSelection.length > 0 && elementSelection.length <= MAX_CLASSIFIED;
  if (!classifiable && resolved !== null) setResolved(null);

  useEffect(() => {
    const req = ++requestRef.current;
    if (!classifiable) return;
    const safe = (fn: () => boolean) => {
      try {
        return fn();
      } catch {
        return false; // A throwing plugin matcher claims nothing.
      }
    };
    const classify = async (
      element: (typeof elementSelection)[number],
    ): Promise<EditContextContribution | null> => {
      // No context registered: nothing to enter, and nothing to read.
      if (editContexts.list().length === 0) return null;
      const kind = (element as unknown as { kind?: string }).kind;
      // Unreadable — classify by kind alone.
      const entries = await entriesOf(client, element);
      const candidate = (metadataKey?: string) => ({
        id: element,
        kind,
        groupChain: [] as readonly string[],
        metadata: metadataKey ? readEnvelope(entries, metadataKey) : null,
      });
      for (const ot of objectTypes.list()) {
        if (!ot.editContextType) continue;
        if (!safe(() => ot.matches(candidate(ot.metadataKey)))) continue;
        const ctx = editContexts.get(ot.editContextType);
        if (ctx) return ctx;
      }
      for (const ec of editContexts.list()) {
        if (ec.entry !== "doubleClick" || !ec.matches) continue;
        if (safe(() => ec.matches!(candidate(ec.metadataKey)))) return ec;
      }
      return null;
    };
    void (async () => {
      const each = await Promise.all(elementSelection.map(classify));
      if (req !== requestRef.current) return;
      const first = each[0] ?? null;
      const agree = first !== null && each.every((c) => c?.type === first.type);
      setResolved(agree ? first : null);
    })();
  }, [classifiable, elementSelection, client, objectTypes, editContexts]);

  return resolved;
}

/** Past this many selected items the menu bar stops classifying: a
 *  select-all over a long document is not a request for a plugin menu,
 *  and each item costs a properties read. */
const MAX_CLASSIFIED = 64;

/**
 * The edit context whose plugin OWNS the current single selection by
 * metadata — the element carries that context's `x-paged:<plugin>`
 * envelope (draw-made artwork: a repeat, a blend, a styled path). Unlike
 * `useSelectionEditContext` (which also answers a kind claim — any path is
 * "vectorGraphic"), this answers only for objects a plugin actually made
 * or annotated, so the Properties panel can show that plugin's surface for
 * them without showing it for every rectangle.
 */
export function useSelectionMetadataOwner(): EditContextContribution | null {
  const client = useCanvasClient();
  const { elementSelection } = useSelection();
  const { editContexts } = useRegistries();
  const [owner, setOwner] = useState<EditContextContribution | null>(null);
  const requestRef = useRef(0);
  // Only a single selection has an owner; any other drops the last answer
  // while rendering, as above.
  const single = elementSelection.length === 1;
  if (!single && owner !== null) setOwner(null);

  useEffect(() => {
    const req = ++requestRef.current;
    if (!single) return;
    const element = elementSelection[0];
    void metadataOwnerOf(client, element, editContexts).then((next) => {
      if (req === requestRef.current) setOwner(next);
    });
  }, [single, elementSelection, client, editContexts]);

  return owner;
}

/** The context whose `x-paged:<plugin>` envelope `element` carries, among
 *  those with a metadata key and an inspector surface; none without a
 *  properties read when no context has both. */
async function metadataOwnerOf(
  client: ReturnType<typeof useCanvasClient>,
  element: ElementId,
  editContexts: ReturnType<typeof useRegistries>["editContexts"],
): Promise<EditContextContribution | null> {
  const keyed = editContexts
    .list()
    .filter((c) => c.metadataKey && c.panelIds?.length);
  if (keyed.length === 0) return null;
  // Unreadable — no owner.
  const entries = await entriesOf(client, element);
  return (
    keyed.find((c) => readEnvelope(entries, c.metadataKey!) !== null) ?? null
  );
}
