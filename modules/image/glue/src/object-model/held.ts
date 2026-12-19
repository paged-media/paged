// What the object model remembers of the document on screen, and of no
// other: two copies of one template share every frame id, and one revision
// number names other layers in each.

import type { BundleHost, SceneTreeNode } from "@paged-media/plugin-api";

export interface Held<State> {
  /** The document (null where the host does not name it). */
  readonly of: string | null;
  /** Stacks by `frameId|marker`. A marker names a content-addressed
   *  record, so an entry never goes stale for its key — but the frame's
   *  image can change under an unchanged marker, so each entry is
   *  re-VALIDATED (one placed-image read) after every document change.
   *  Bounded; oldest first out. */
  readonly cache: Map<string, State>;
  readonly validated: Set<string>;
  /** Frames found to carry no placed image, until the document changes. */
  readonly notImages: Set<string>;
  tree: Promise<SceneTreeNode[]> | null;
}

/** One read or one plan: the document it began in, and what is held of
 *  it. */
export interface Read<State> {
  readonly host: BundleHost;
  readonly held: Held<State>;
}

const CACHE_MAX = 32;

export const activeDocument = (host: BundleHost): string | null =>
  host.document.activeId?.() ?? null;

export const nothingHeld = <State>(host: BundleHost): Held<State> => ({
  of: activeDocument(host),
  cache: new Map(),
  validated: new Set(),
  notImages: new Set(),
  tree: null,
});

export function remember<State>(
  { cache }: Held<State>,
  key: string,
  state: State,
): void {
  cache.delete(key);
  cache.set(key, state);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
}
