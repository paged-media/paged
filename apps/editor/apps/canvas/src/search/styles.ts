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

// THE STYLES SEARCH FINDS (Direct Layout MN-2): the document's paragraph,
// character and object styles, applied where the user is, as the style
// panels apply them (the selection's `appliedParagraphStyle`,
// `appliedCharacterStyle`, `appliedObjectStyle`, one undo step). A style
// that cannot go on what is selected says why; "Style options…" opens the
// style's options where the editor offers that panel.

import {
  mutateReported,
  type FeatureId,
  type SearchProviderContribution,
  type SearchResult,
} from "@paged-media/shell";
import type {
  CanvasClient,
  ContentSelection,
  ElementId,
  Mutation,
} from "@paged-media/client";
import type { Strings } from "@paged-media/strings";

import { editorObjectsOf } from "../document/object-model";
import { storyRangeAddress, storyRangeOf } from "../document/story-range";
import {
  openStyleOptions,
  STYLE_OPTIONS_PANEL,
  type StyleFamily,
} from "../panels/styles/style-options-target";
import { M } from "./messages";

export const STYLES_SEARCH_PROVIDER = "paged.search.styles";

interface Family {
  family: Extract<StyleFamily, "paragraph" | "character" | "object">;
  collection: "paragraphStyles" | "characterStyles" | "objectStyles";
  path: string;
  panel: string;
  kind: string;
  /** What applying it changes, stated on the row (the brief's 11.37). */
  changes: string;
}

const FAMILIES: readonly Family[] = [
  {
    family: "paragraph",
    collection: "paragraphStyles",
    path: "appliedParagraphStyle",
    panel: "paged.paragraph-styles",
    kind: M.paragraphStyle,
    changes: M.changesParagraphs,
  },
  {
    family: "character",
    collection: "characterStyles",
    path: "appliedCharacterStyle",
    panel: "paged.character-styles",
    kind: M.characterStyle,
    changes: M.changesText,
  },
  {
    family: "object",
    collection: "objectStyles",
    path: "appliedObjectStyle",
    panel: "paged.object-styles",
    kind: M.objectStyle,
    changes: M.changesObjects,
  },
];

interface StyleRow {
  selfId: string;
  name?: string | null;
}

interface Where {
  content: ContentSelection | null;
  elements: readonly ElementId[];
}

function whereOf(state: unknown): Where {
  const paged = state as {
    selection?: { elementSelection?: readonly ElementId[] };
    contentSelection?: { contentSelection?: ContentSelection | null };
  } | null;
  return {
    content: paged?.contentSelection?.contentSelection ?? null,
    elements: paged?.selection?.elementSelection ?? [],
  };
}

function reasonFor(f: Family, where: Where, strings: Strings): string | null {
  if (f.family === "object")
    return where.elements.length > 0 && !where.content
      ? null
      : strings.t(M.needsObject);
  if (!where.content || where.content.cell) return strings.t(M.needsText);
  if (f.family === "character" && where.content.start === where.content.end)
    return strings.t(M.needsRange);
  return null;
}

/** The writes that apply a style where the user is: the selected objects,
 *  or the selected text at `text` (its story range address, in story
 *  characters: `storyRangeOf`). */
export function applyStyleMutation(
  f: Pick<Family, "family" | "path">,
  selfId: string,
  where: Where,
  addressOf: (id: ElementId) => string,
  text: string | null,
): Mutation | null {
  const value = { type: "text", value: selfId };
  const set = (address: string) => ({
    op: "set",
    args: { address, path: f.path, value },
  });
  if (f.family === "object") {
    if (where.elements.length === 0) return null;
    const ops = where.elements.map((id) => set(addressOf(id)));
    return (
      ops.length === 1 ? ops[0] : { op: "batch", args: { ops } }
    ) as Mutation;
  }
  return text ? (set(text) as Mutation) : null;
}

export function stylesSearchProvider(
  client: () => CanvasClient | null,
): SearchProviderContribution {
  return {
    id: STYLES_SEARCH_PROVIDER,
    order: 30,
    heading: (strings) => strings.t(M.styles),
    results: async ({ state, scope, strings }) => {
      const c = client();
      if (!c) return [];
      const where = whereOf(state);
      const out: SearchResult[] = [];
      for (const f of FAMILIES) {
        let rows: readonly StyleRow[] = [];
        try {
          rows = await c.collection<StyleRow>(f.collection);
        } catch {
          rows = [];
        }
        const kind = strings.t(f.kind);
        const features: readonly FeatureId[] = [`panel:${f.panel}`];
        for (const row of rows) {
          const name = row.name ?? row.selfId;
          out.push({
            id: `${f.family}:${row.selfId}`,
            title: name,
            detail: strings.t(f.changes, { kind }),
            keywords: [name, kind, f.family],
            icon: "ui-component",
            features,
            reason: reasonFor(f, where, strings),
            primary: {
              id: "apply",
              label: strings.t(M.applyStyle),
              run: () => {
                void (async () => {
                  const text =
                    f.family !== "object" && where.content
                      ? storyRangeAddress(await storyRangeOf(c, where.content))
                      : null;
                  const mutation = applyStyleMutation(
                    f,
                    row.selfId,
                    where,
                    (id) => editorObjectsOf(scope).addressOfElement(id),
                    text,
                  );
                  if (mutation) void mutateReported(c, mutation);
                })();
              },
            },
            secondary: [
              {
                id: "options",
                label: strings.t(M.styleOptions),
                features: [`panel:${STYLE_OPTIONS_PANEL}`],
                run: ({ scope: at }) =>
                  openStyleOptions(at, f.family, row.selfId),
              },
            ],
          });
        }
      }
      return out;
    },
  };
}
