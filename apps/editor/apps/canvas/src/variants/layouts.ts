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

// The layouts of a publication as the Layout variants panel lists them
// (Direct Layout 18.10; editor ADR 1235): main and its variants with their
// saved versions by number, the version a variant was made from, and what a
// version looks like and holds, read in a second engine (`side-engine`).
// A version never changes, so what was read of one is kept, newest first.

import type { CanvasClient, PageSummary } from "@paged-media/client";
import { bytesToBase64 } from "@paged-media/helpers";
import type {
  CommitInfo,
  DocumentEntry,
  LibraryClient,
  VariantEntry,
} from "@paged-media/repository";
import { getLibrary, scoped, type EditorScope } from "@paged-media/shell";

import { readStateFacts, type StateFacts } from "../compare/diff";
import { openSideDocument, type SideDocument } from "../compare/side-engine";
import { readSharedFacts, type SharedFacts } from "./shared-changes";

/** A saved version and its number: the count of versions up to it, as the
 *  Versions list numbers them. */
export interface LayoutVersion {
  commit: string;
  n: number;
}

export interface VariantLayout {
  variant: VariantEntry;
  /** What the variant holds now (null: nothing was saved on it). */
  commit: string | null;
  /** Main's version it was made from; no number when that version is no
   *  longer in main's history. */
  from: { commit: string; n: number | null };
}

export interface Layouts {
  doc: DocumentEntry;
  main: LayoutVersion | null;
  variants: VariantLayout[];
}

const versionOf = (
  log: readonly Pick<CommitInfo, "hash">[],
  commit: string,
): number | null => {
  const at = log.findIndex((c) => c.hash === commit);
  return at < 0 ? null : log.length - at;
};

/** Main and its variants, with their versions. */
export async function layoutsOf(
  library: Pick<LibraryClient, "variants" | "log">,
  doc: DocumentEntry,
): Promise<Layouts> {
  const log = await library.log(doc.id, "main");
  const head = log[0]?.hash ?? null;
  return {
    doc,
    main: head === null ? null : { commit: head, n: log.length },
    variants: (await library.variants(doc.id)).map((variant) => ({
      variant,
      commit: variant.head,
      from: { commit: variant.base, n: versionOf(log, variant.base) },
    })),
  };
}

/** How a version looks: its first page, as a picture, and its size. */
export interface LayoutCard {
  pages: number;
  /** The first page's size, pt. */
  size: readonly [number, number] | null;
  /** The first page as a `data:` PNG; null when it does not render. */
  preview: string | null;
}

/** What a version holds, for what differs between two. */
export interface LayoutFacts {
  shared: SharedFacts;
  state: StateFacts;
}

/** The preview's width, device px: twice the widest it is shown at. */
const PREVIEW_PX = 280;

/** How many readings are kept. */
const KEPT = 32;

const READINGS = scoped("layoutReadings", () => ({
  kept: new Map<string, Promise<unknown>>(),
  /** One second engine at a time. */
  last: Promise.resolve() as Promise<unknown>,
}));

/** Read `commit` of the library document `docId` in a second engine, or
 *  take what was read of it. Null when this editor has no second engine. */
function readingOf<T>(
  scope: EditorScope,
  what: string,
  docId: string,
  commit: string,
  read: (side: SideDocument) => Promise<T>,
): Promise<T | null> {
  const store = scope.get(READINGS);
  const key = `${what}|${docId}|${commit}`;
  const known = store.kept.get(key) as Promise<T | null> | undefined;
  if (known) {
    store.kept.delete(key);
    store.kept.set(key, known);
    return known;
  }
  const run = store.last.then(() => readSide(scope, docId, commit, read));
  store.last = run.catch(() => undefined);
  store.kept.set(key, run);
  run.then(
    (value) => {
      if (value === null) store.kept.delete(key);
    },
    () => store.kept.delete(key),
  );
  for (const old of store.kept.keys()) {
    if (store.kept.size <= KEPT) break;
    store.kept.delete(old);
  }
  return run;
}

async function readSide<T>(
  scope: EditorScope,
  docId: string,
  commit: string,
  read: (side: SideDocument) => Promise<T>,
): Promise<T | null> {
  const library = getLibrary(scope);
  if (!library) return null;
  const side = await openSideDocument(
    scope,
    await library.exportPaged(docId, commit),
  );
  if (!side) return null;
  try {
    return await read(side);
  } finally {
    side.dispose();
  }
}

/** The card of `commit`. */
export function layoutCard(
  scope: EditorScope,
  docId: string,
  commit: string,
): Promise<LayoutCard | null> {
  return readingOf(scope, "card", docId, commit, async (side) => {
    const pages = side.handle.pageIds;
    const [first] = await side.client.collection<PageSummary>("pages");
    return {
      pages: pages.length,
      size: first ? [first.sizePt[0], first.sizePt[1]] : null,
      preview: pages[0] ? await firstPage(side.client, pages[0]) : null,
    };
  });
}

const firstPage = (
  client: Pick<CanvasClient, "requestSnapshot">,
  pageId: string,
): Promise<string | null> =>
  client.requestSnapshot(pageId, PREVIEW_PX).then(
    (snap) =>
      `data:image/png;base64,${bytesToBase64(Uint8Array.from(snap.pngBytes))}`,
    () => null,
  );

/** What a client's document holds. Reads only. */
export async function readLayoutFacts(
  client: Parameters<typeof readStateFacts>[0],
): Promise<LayoutFacts> {
  return {
    shared: await readSharedFacts(client),
    state: await readStateFacts(client),
  };
}

/** The facts of `commit`. */
export function layoutFacts(
  scope: EditorScope,
  docId: string,
  commit: string,
): Promise<LayoutFacts | null> {
  return readingOf(scope, "facts", docId, commit, (side) =>
    readLayoutFacts(side.client),
  );
}
