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

// The object tree's model, shared by the trees that list page items: the
// Objects tree (`paged.tree`, `A11yObjectTree`) and Layers (`paged.layers`,
// its items under their layers). One reading of each row, one way of
// naming it (Direct Layout 15.06 and 22.13):
//
//   · NO RAW IDS. A row says what the item is and what it holds: the name
//     the user gave it (Object options ▸ Name), else a text frame's
//     opening words, a picture's file, a group's member count, else only
//     its kind. The engine's label (`Rectangle u24`) is never shown.
//   · THE OWNER OF A STATE. A locked or hidden item says whose lock or
//     visibility holds it: its own, or its layer's ("locked by the Type
//     layer"), so the way out is named with the state.
//   · READ FOR THE ROWS IN VIEW. Lock, visibility, layer, page and story
//     are read for the rows the tree draws, once per document revision;
//     the opening words once per story and revision.

import { useEffect, useRef, useState } from "react";

import {
  useCanvasClient,
  useCollection,
  useDocument,
} from "@paged-media/shell";
import type {
  ElementId,
  LayerSummary,
  LinkSummary,
  PageSummary,
  PropertyEntry,
  SceneTreeNode,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import { defineMessages, type Strings } from "@paged-media/strings";

import { excerptOf, plainText, readStoryText } from "./story-text";

export const M = defineMessages("app.objectTree", {
  label: "Document objects",
  noDocument: "No document loaded.",
  empty: "No objects",
  loading: "Reading objects…",
  page: "Page {name}",
  spread: "Spread {n}, from page {name}",
  onPage: "page {n}",
  locked: "locked",
  hidden: "hidden",
  lockedBy: "locked by the {layer} layer",
  hiddenBy: "hidden with the {layer} layer",
  lockedTitle: "Locked",
  lockedByTitle: "Locked by the {layer} layer",
  hiddenTitle: "Hidden",
  hiddenByTitle: "Hidden with the {layer} layer",
  items: "{count} objects",
  members: "{count, plural, one {# object} other {# objects}}",
  kindTextFrame: "Text frame",
  kindRectangle: "Rectangle",
  kindOval: "Ellipse",
  kindPolygon: "Polygon",
  kindGraphicLine: "Line",
  kindGroup: "Group",
  kindInstance: "Symbol instance",
  kindText: "Text",
  kindOther: "Object",
  embeddedPicture: "Embedded picture",
  hint: "Alt+Shift+O moves between the canvas and this tree.",
  find: "Find by name or description",
});

/** The key of a page item's row (`<kind>:<self id>`). */
export const itemKey = (id: ElementId): string =>
  `${id.kind}:${String((id as { id?: unknown }).id)}`;

/** The id an item key names (`<kind>:<self id>`). */
export function idOfKey(key: string): ElementId {
  const at = key.indexOf(":");
  return { kind: key.slice(0, at), id: key.slice(at + 1) } as ElementId;
}

/** What a row says beyond the scene tree, read per revision. */
export interface RowFacts {
  /** The item's own lock (Object ▸ Lock). */
  locked: boolean;
  /** The item's own visibility (Object ▸ Hide). */
  hidden: boolean;
  /** The name the user gave it (Object options ▸ Name), or null. */
  name: string | null;
  /** 1-based, or null on the pasteboard / unknown. */
  page: number | null;
  /** The layer it is on (`itemLayer`); null for none or unknown. */
  layerId?: string | null;
  /** A text frame's story. */
  storyId?: string | null;
}

/** What a property read tells about a row: lock, visibility, name, layer. */
export type RowFlags = Omit<RowFacts, "page" | "storyId">;

/** A property read's lock, visibility, layer and the user's name for it. */
export function factsOf(
  entries: ReadonlyArray<PropertyEntry> | null,
): RowFlags {
  let locked = false;
  let hidden = false;
  let name: string | null = null;
  let layerId: string | null = null;
  for (const e of entries ?? []) {
    const v = e.value as { type?: string; value?: unknown } | null | undefined;
    if (!v || typeof v !== "object") continue;
    if (e.path === "elementLocked" && v.value === true) locked = true;
    if (e.path === "elementVisible" && v.value === false) hidden = true;
    if (e.path === "itemName" && v.type === "text" && v.value)
      name = String(v.value);
    if (e.path === "itemLayer" && v.type === "text" && v.value)
      layerId = String(v.value);
  }
  return { locked, hidden, name, layerId };
}

/** The type of an item, in the reader's words: by the tree's name of it
 *  (`TextFrame`) or an element id's (`textFrame`). */
export function kindWord(kind: string, strings: Pick<Strings, "t">): string {
  switch (kind.charAt(0).toUpperCase() + kind.slice(1)) {
    case "TextFrame":
      return strings.t(M.kindTextFrame);
    case "Rectangle":
      return strings.t(M.kindRectangle);
    case "Oval":
      return strings.t(M.kindOval);
    case "Polygon":
      return strings.t(M.kindPolygon);
    case "GraphicLine":
      return strings.t(M.kindGraphicLine);
    case "Group":
      return strings.t(M.kindGroup);
    case "Instance":
      return strings.t(M.kindInstance);
    case "StoryRange":
      return strings.t(M.kindText);
    default:
      return strings.t(M.kindOther);
  }
}

/** The glyph that says an item's type (its words are in the row's name):
 *  a frame that holds a picture shows as a picture. */
export function kindGlyph(kind: string, picture = false): string {
  switch (kind) {
    case "TextFrame":
      return "ui-text";
    case "Rectangle":
      return picture ? "ui-image" : "tool-rectangle";
    case "Oval":
      return picture ? "ui-image" : "tool-ellipse";
    case "Polygon":
      return picture ? "ui-image" : "ui-shape";
    case "GraphicLine":
      return "tool-line";
    case "Group":
      return "ui-folder";
    case "Instance":
      return "ui-component";
    default:
      return "ui-frame";
  }
}

/** What the document around a row tells about it: the layers, the placed
 *  files and the pages' folios (collections, read live), and the stories'
 *  opening words (read per revision). */
export interface RowContext {
  layers: ReadonlyMap<string, LayerSummary>;
  /** A picture's file name, by its frame's `Self`; null for one whose
   *  bytes are the document's own, which has no file. */
  files: ReadonlyMap<string, string | null>;
  /** A page's folio (its name), by its 1-based number. */
  folios: ReadonlyMap<number, string>;
  /** A story's opening words, by its id. */
  excerpts: ReadonlyMap<string, string>;
}

/** The file a link's URI names: its last path segment, decoded. Null for a
 *  picture stored in the document: its `inline:` address is the engine's. */
export function fileNameOf(uri: string): string | null {
  if (uri.startsWith("inline:")) return null;
  const tail = uri.split(/[\\/]/).pop() ?? uri;
  try {
    return decodeURIComponent(tail);
  } catch {
    return tail;
  }
}

/** The words a row shows for an item: its name (the user's, else what it
 *  holds), and what it holds beside a name the user gave. */
export function itemWords(
  node: { id: ElementId | null; kind: string; children: readonly unknown[] },
  facts: RowFacts | undefined,
  ctx: RowContext,
  strings: Pick<Strings, "t">,
): { name: string | null; detail: string | null } {
  const self = node.id ? String((node.id as { id?: unknown }).id) : "";
  const excerpt =
    facts?.storyId != null ? ctx.excerpts.get(facts.storyId) || null : null;
  const file = ctx.files.has(self)
    ? (ctx.files.get(self) ?? strings.t(M.embeddedPicture))
    : null;
  const holds =
    excerpt ??
    file ??
    (node.kind === "Group"
      ? strings.t(M.members, { count: node.children.length })
      : null);
  if (facts?.name) return { name: facts.name, detail: holds };
  return { name: holds, detail: null };
}

/** Who holds an item's lock and visibility: itself, its layer, or nobody. */
export function stateOwners(
  facts: RowFacts | undefined,
  ctx: Pick<RowContext, "layers">,
): {
  locked: "item" | "layer" | null;
  hidden: "item" | "layer" | null;
  layer: string | null;
} {
  const layer = facts?.layerId ? ctx.layers.get(facts.layerId) : undefined;
  const layerName = layer ? layer.name || null : null;
  return {
    locked: facts?.locked ? "item" : layer?.locked ? "layer" : null,
    hidden: facts?.hidden ? "item" : layer && !layer.visible ? "layer" : null,
    layer: layerName,
  };
}

/** What a row's name says after what shows: its page and the states that
 *  hold, each with its owner (selection is `aria-selected`). */
export function itemSuffix(
  facts: RowFacts | undefined,
  ctx: Pick<RowContext, "layers" | "folios">,
  strings: Pick<Strings, "t">,
): string {
  const parts: string[] = [];
  if (facts?.page)
    parts.push(
      strings.t(M.onPage, { n: ctx.folios.get(facts.page) ?? facts.page }),
    );
  const owners = stateOwners(facts, ctx);
  const layer = owners.layer ?? "";
  if (owners.locked === "item") parts.push(strings.t(M.locked));
  else if (owners.locked === "layer")
    parts.push(strings.t(M.lockedBy, { layer }));
  if (owners.hidden === "item") parts.push(strings.t(M.hidden));
  else if (owners.hidden === "layer")
    parts.push(strings.t(M.hiddenBy, { layer }));
  return parts.map((p) => `, ${p}`).join("");
}

/** The document context of the rows: the layers, files and folios, live. */
export function useRowContext(
  excerpts: ReadonlyMap<string, string>,
): RowContext {
  const layers = useCollection<LayerSummary>("layers") ?? [];
  const links = useCollection<LinkSummary>("links") ?? [];
  const pages = useCollection<PageSummary>("pages") ?? [];
  return {
    layers: new Map(layers.map((l) => [l.selfId, l])),
    files: new Map(links.map((l) => [l.hostSelfId, fileNameOf(l.uri)])),
    folios: new Map(
      pages.filter((p) => p.name).map((p) => [p.index, p.name as string]),
    ),
    excerpts,
  };
}

/** The scene tree, re-read after every edit (debounced: a burst of edits
 *  costs one read); `rev` counts the reads, the facts' cache key. */
export function useSceneTree(): {
  roots: SceneTreeNode[];
  rev: number;
} | null {
  const client = useCanvasClient();
  const [state, setState] = useState<{
    roots: SceneTreeNode[];
    rev: number;
  } | null>(null);
  useEffect(() => {
    let live = true;
    const reads = { n: 0 };
    let timer: ReturnType<typeof setTimeout> | null = null;
    const land = (roots: SceneTreeNode[]) => {
      if (!live) return;
      reads.n += 1;
      setState({ roots, rev: reads.n });
    };
    const refresh = () => {
      void client
        .sceneTree()
        .then(land)
        .catch(() => land([]));
    };
    refresh();
    const off = onDocumentChange(client, () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(refresh, 60);
    });
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
      off();
    };
  }, [client]);
  return state;
}

/**
 * The facts of the item rows in view (`keys`), read once per revision
 * `rev`: lock, visibility, name, layer (`elementProperties`), page and
 * story (`elementGeometry`), and each text frame's opening words. A read in
 * flight is not asked again; its answer lands under the revision it was
 * asked for, so a newer revision never takes an older answer. Until it
 * lands, the rows keep what the last revision read.
 *
 * A host that reads the items' properties already (Layers, for their
 * layers and appearance) passes `flagsOf`: the properties are then not
 * read twice.
 */
export function useRowFacts(
  rev: number | null,
  keys: readonly string[],
  flagsOf?: (key: string) => RowFlags | undefined,
): {
  factsFor: (key: string) => RowFacts | undefined;
  excerpts: ReadonlyMap<string, string>;
} {
  const client = useCanvasClient();
  const { handle } = useDocument();
  const [facts, setFacts] = useState<{
    rev: number;
    map: ReadonlyMap<string, RowFacts>;
    excerpts: ReadonlyMap<string, string>;
  }>({ rev: -1, map: new Map(), excerpts: new Map() });
  const shownKeys = keys.join("|");
  const readsFlags = flagsOf === undefined;
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (rev === null || !shownKeys) return;
    const wanted = shownKeys
      .split("|")
      .filter(
        (k) =>
          !(facts.rev === rev && facts.map.has(k)) &&
          !asked.current.has(`${rev}|${k}`),
      );
    if (wanted.length === 0) return;
    // The asks of older revisions are spent: keep the set to this one.
    for (const old of [...asked.current]) {
      if (!old.startsWith(`${rev}|`)) asked.current.delete(old);
    }
    for (const k of wanted) asked.current.add(`${rev}|${k}`);
    const ids = wanted.map(idOfKey);
    const pageIds = handle?.pageIds ?? [];
    const knownExcerpts = facts.rev === rev ? facts.excerpts : new Map();
    const noFlags: RowFlags = {
      locked: false,
      hidden: false,
      name: null,
      layerId: null,
    };
    void Promise.all([
      Promise.all(
        ids.map((id) =>
          readsFlags
            ? client
                .elementProperties(id)
                .then((p) => factsOf(p?.entries ?? null))
                .catch(() => noFlags)
            : noFlags,
        ),
      ),
      client
        .elementGeometry(ids.filter((id) => id.kind !== "group"))
        .catch(() => []),
    ]).then(async ([flags, geometry]) => {
      const pageOf = new Map<string, number | null>();
      const storyOf = new Map<string, string>();
      for (const g of geometry) {
        const i = g.pageId == null ? -1 : pageIds.indexOf(g.pageId);
        pageOf.set(itemKey(g.id), i >= 0 ? i + 1 : null);
        if (g.storyId) storyOf.set(itemKey(g.id), g.storyId);
      }
      const stories = [...new Set(storyOf.values())].filter(
        (s) => !knownExcerpts.has(s),
      );
      const texts = await Promise.all(
        stories.map((s) => readStoryText(client, s)),
      );
      setFacts((prev) => {
        if (prev.rev > rev) return prev;
        const same = prev.rev === rev;
        const map = new Map(same ? prev.map : []);
        const excerpts = new Map(same ? prev.excerpts : []);
        stories.forEach((s, i) => {
          const text = texts[i];
          excerpts.set(s, text ? excerptOf(plainText(text)) : "");
        });
        wanted.forEach((k, i) =>
          map.set(k, {
            ...flags[i]!,
            page: pageOf.get(k) ?? null,
            storyId: storyOf.get(k) ?? null,
          }),
        );
        return { rev, map, excerpts };
      });
    });
  }, [client, rev, shownKeys, facts, handle, readsFlags]);
  return {
    factsFor: (key) => {
      const read = facts.map.get(key);
      const flags = flagsOf?.(key);
      if (!flags) return read;
      return { page: null, ...read, ...flags };
    },
    excerpts: facts.excerpts,
  };
}
