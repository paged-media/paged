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

// Which artboard is on screen, by its name, and the way to the one before
// and after it in the order of the artboards: at the foot of the window, for
// a drawing that has more than one.

import type { BundleHost } from "@paged-media/plugin-api";
import { artboardNameOf } from "@paged-media/helpers";
import { BarStepper, useZoomPercent } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { createLiveRead, useBarStore } from "../bar/store";

const M = defineMessages("draw.boardStatus", {
  place: "{name}, {at} of {count}",
  unnamed: "Artboard {at} of {count}",
  previous: "Previous artboard",
  next: "Next artboard",
  zoom: "{percent}%",
});

interface Board {
  id: string;
  name: string | null;
}

interface Reading {
  boards: readonly Board[];
  /** Where the one on screen is among them; -1: none is. */
  at: number;
}

type PageRow = { selfId: string } & Parameters<typeof artboardNameOf>[0];

export function boardStatus(host: BundleHost) {
  const store = createLiveRead<Reading>(
    { boards: [], at: -1 },
    async () => {
      const pages = await host.document.collection<PageRow>("pages");
      const active = host.viewport.activePage();
      return {
        boards: pages.map((p) => ({ id: p.selfId, name: artboardNameOf(p) })),
        at: pages.findIndex((p) => p.selfId === active),
      };
    },
    (changed) => {
      const subs = [
        host.document.onDidChange(changed),
        host.document.onDidOpen(changed),
        host.viewport.onDidChangeActivePage(changed),
      ];
      return () => subs.forEach((s) => s.dispose());
    },
  );
  function BoardStatus() {
    const strings = useStrings();
    const { boards, at } = useBarStore(store);
    const board = boards[at];
    if (!board || boards.length < 2) return null;
    const go = (by: number) => {
      const next = boards[(at + by + boards.length) % boards.length]!;
      void host.viewport.goToPage(next.id);
    };
    const place = { name: board.name ?? "", at: at + 1, count: boards.length };
    return (
      <BarStepper
        id="artboard"
        text={strings.t(board.name ? M.place : M.unnamed, place)}
        previousLabel={strings.t(M.previous)}
        nextLabel={strings.t(M.next)}
        onPrevious={() => go(-1)}
        onNext={() => go(1)}
      />
    );
  }
  return BoardStatus;
}

/** The zoom, at the end of the row. */
export function zoomStatus(host: BundleHost) {
  function ZoomStatus() {
    const strings = useStrings();
    const percent = useZoomPercent(host);
    return (
      <span data-drawing-status="zoom">{strings.t(M.zoom, { percent })}</span>
    );
  }
  return ZoomStatus;
}
