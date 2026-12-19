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

// What the user last chose for a tool names things of ONE document: the
// Live Paint bucket's swatch, the brushes' ink, the story the Type on a
// path tool places. A tool and a panel read the choice without a host, so
// there is one of each; here the choices of every open document are kept,
// and those of the one that comes on screen are put in hand. A document
// seen for the first time starts with none. The status lines of the draw
// panels are about the last document's work and go with it.

import type { BundleHost, Disposable } from "@paged-media/plugin-api";
import { perDocument } from "@paged-media/helpers";

import { brushInk } from "./bar/brush-state";
import type { RegionBar } from "./bar/region-bar";
import {
  BIND_LIVE_PAINT_FACE,
  LIVE_PAINT_DEFAULT_FILL,
} from "./commands/live-paint";
import {
  BIND_TEXT_ON_PATH_STATUS,
  BIND_TEXT_ON_PATH_STORY,
  getTextOnPathStory,
  setTextOnPathStory,
} from "./commands/text-on-path";
import { BIND_PATHFINDER_STATUS } from "./commands/pathfinder-region";
import { getLivePaintFill, setLivePaintFill } from "./handlers/live-paint";

const ABOUT_THE_DOCUMENT = [
  BIND_LIVE_PAINT_FACE,
  BIND_PATHFINDER_STATUS,
  BIND_TEXT_ON_PATH_STATUS,
  BIND_TEXT_ON_PATH_STORY,
];

interface Choices {
  fill: string | null;
  story: string | null;
  ink: string | null;
}

/** Keep each open document's choices; `region` mirrors the bucket's. */
export function keepDocumentChoices(
  host: BundleHost,
  region: RegionBar,
): Disposable {
  const ink = brushInk(host);
  const kept = perDocument<Choices>(host, () => ({
    fill: LIVE_PAINT_DEFAULT_FILL,
    story: null,
    ink: null,
  }));
  let inHand = kept.current;
  const turn = (): void => {
    const next = kept.current;
    if (next === inHand) return;
    inHand.fill = getLivePaintFill();
    inHand.story = getTextOnPathStory();
    inHand.ink = ink.get();
    inHand = next;
    setLivePaintFill(next.fill);
    region.paint.set(next.fill);
    region.focus.set(null);
    setTextOnPathStory(next.story);
    ink.set(next.ink);
    for (const name of ABOUT_THE_DOCUMENT) host.bindings.publish(name, null);
  };
  const subs = [
    // Before a panel of the next document is drawn, where the host says so.
    host.document.onDidChangeActive?.(turn),
    host.document.onDidOpen(turn),
  ];
  return {
    dispose() {
      for (const sub of subs) sub?.dispose();
      kept.dispose();
    },
  };
}
