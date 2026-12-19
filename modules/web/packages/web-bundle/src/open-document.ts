/*
 * This file is part of paged (https://paged.media).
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

// One host for all the open documents, and work that belongs to one of
// them (extensions ADR 1117). The bundle runs once; its host's doors
// address the document on screen, whichever that is by the time an answer
// is there. A source, a render and a bake all wait (the engine, the parts,
// the fonts), so each takes `hostHere` before its first await and reads and
// writes through it: the rest lands in the document it was begun in.
//
// Two things stay the editor's and follow the screen: the scene layers and
// the faces their glyphs name. What goes there asks `onScreen` right before
// it goes, with nothing awaited in between.

import { hostHere as keptHere } from "@paged-media/helpers";

type Host = Parameters<typeof keptHere>[0];

/** What each kept host was made from. */
const kept = new WeakMap<object, { editor: Host; id: string }>();

/**
 * `host` kept on the document on screen now; `host` itself when it is kept
 * on one already, and under a host with one document. The same document
 * answers the same object, so it also keys what is held per document.
 */
export function hostHere<H extends Host>(host: H): H {
  const here = keptHere(host);
  if (here !== host)
    kept.set(here, { editor: host, id: host.document.activeId!()! });
  return here;
}

/** The id of the document `host` is kept on; null when it is kept on none. */
export function documentOf(host: object): string | null {
  return kept.get(host)?.id ?? null;
}

/** The host whose doors follow the screen: the key of what is held once
 *  for all documents (the scene surface, its faces, the overlays). */
export function editorHost<H extends object>(host: H): H {
  return (kept.get(host)?.editor as H | undefined) ?? host;
}

/** Is the document `here` is kept on the one on screen? Always, under a
 *  host with one document. */
export function onScreen(here: object): boolean {
  const from = kept.get(here);
  return !from || keptHere(from.editor) === here;
}

/** Is the document `here` is kept on open, on screen or behind? */
export function stillOpen(here: object): boolean {
  const from = kept.get(here);
  return !from || from.editor.forDocument?.(from.id) != null;
}
