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

// The row under the slide in an application of decks (slide ADR 730), as
// PowerPoint's: slide X of Y, the notes on or off, and the zoom.

import type {
  BundleHost,
  Disposable,
  StatusItemContribution,
} from "@paged-media/plugin-api";
import { useZoomPercent } from "@paged-media/panel-kit";
import { subscribeOf, useLive } from "@paged-media/react-live";
import { useStrings } from "@paged-media/strings";

import { DECK_CONTEXT } from "../commands.js";
import { DECK_BAR as M } from "../messages.js";
import type { PanelShown } from "../panel-shown.js";
import type { SlidesStore } from "../slides-model.js";

export function contributeDeckStatus(
  host: BundleHost,
  store: SlidesStore,
  notes: { panel: string; shown: PanelShown } | null,
): Disposable {
  if (!host.supports("contribute.statusItem@1")) return { dispose() {} };

  function Position() {
    const strings = useStrings();
    const live = useLive(store, subscribeOf);
    const at = live.activeSlide()?.number;
    if (at === undefined) return null;
    return (
      <span data-deck-status="position">
        {strings.t(M.position, { at, of: live.list().length })}
      </span>
    );
  }

  function Zoom() {
    const strings = useStrings();
    const percent = useZoomPercent(host);
    return (
      <span data-deck-status="zoom">{strings.t(M.zoom, { percent })}</span>
    );
  }

  const items: Array<
    Pick<StatusItemContribution, "align" | "render"> & { id: string }
  > = [{ id: "position", align: "start", render: Position }];
  if (notes) {
    const { panel, shown } = notes;
    const Notes = () => {
      const strings = useStrings();
      const on = useLive(shown, subscribeOf).get();
      return (
        <button
          type="button"
          data-deck-status="notes"
          aria-pressed={on}
          className="pg-text-button"
          onClick={() =>
            on ? host.shell.closePanel(panel) : host.shell.openPanel(panel)
          }
          style={{
            height: 20,
            padding: "0 6px",
            font: "inherit",
            background: on ? "var(--pg-selected-ref)" : undefined,
            color: on ? "var(--pg-selected-ref-fg)" : "inherit",
          }}
        >
          {strings.t(M.notes)}
        </button>
      );
    };
    items.push({ id: "notes", align: "end", render: Notes });
  }
  items.push({ id: "zoom", align: "end", render: Zoom });
  const handles = items.map(({ id, ...item }, i) =>
    host.contribute.statusItem({
      ...item,
      id: `media.paged.slide.status.${id}`,
      scope: { editContext: DECK_CONTEXT },
      order: (i + 1) * 10,
    }),
  );
  return {
    dispose() {
      for (const h of handles.splice(0)) h.dispose();
    },
  };
}
