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
// What stands above the thumbnails (panels/slides-panel.tsx): New slide, and
// the layouts. In the full editor the layout is chosen first, for a new slide
// or for the slide in view; an application of decks (slide ADR 730) has a
// button with a menu, and the slide's layout in the Slide panel alone.

import { documentStays } from "@paged-media/helpers";
import type { BundleHost } from "@paged-media/plugin-api";
import { FieldSelect, MenuButton } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";
import * as React from "react";

import { goToSlide } from "../go-to-slide.js";
import { MASTERS, SLIDES } from "../messages.js";
import { pageOfSlide, type DeckModel } from "../model.js";
import type { Slide, SlidesStore } from "../slides-model.js";

/** A slide master or a layout, as the `layouts` command lists them. */
interface Layout {
  layout: string;
  name: string;
  kind: "master" | "layout";
}

type NewSlide = React.FC<{ slides: readonly Slide[] }>;

export function makeNewSlide(
  host: BundleHost,
  store: SlidesStore,
  model: DeckModel,
  application: boolean,
): NewSlide {
  /** The deck's layouts, read again when the slides or their layouts change,
   *  not when the list is handed again with the same ones. */
  function useLayouts(slides: readonly Slide[]): readonly Layout[] {
    const [layouts, setLayouts] = React.useState<readonly Layout[]>([]);
    const key = slides
      .map((s) => `${s.pageId}:${s.state.layout ?? ""}`)
      .join(",");
    React.useEffect(() => {
      let live = true;
      void model
        .run<{ layouts: Layout[] }>("layouts", {}, host)
        .then((read) => {
          if (live) setLayouts(read.layouts.filter((l) => l.kind === "layout"));
        })
        .catch(() => {}); // no deck
      return () => {
        live = false;
      };
    }, [key]);
    return layouts;
  }

  /** Run a command on the slide in view; busy until it is done. */
  function useCommand() {
    const [busy, setBusy] = React.useState(false);
    const run = async (command: string, args: object) => {
      setBusy(true);
      const out = await model.attempt<{ slide?: string }>(command, args);
      setBusy(false);
      return out;
    };
    return {
      busy,
      run,
      /** A new slide after the one in view, and the view goes there. */
      make: async (layout?: string) => {
        const stays = documentStays(host);
        const after = store.activePage() ?? undefined;
        const made = await run("newSlide", {
          after,
          ...(layout ? { layout } : {}),
        });
        if (made?.slide && stays())
          void goToSlide(host, pageOfSlide(made.slide));
      },
    };
  }

  const WithMenu: NewSlide = ({ slides }) => {
    const { t } = useStrings();
    const layouts = useLayouts(slides);
    const { busy, make } = useCommand();
    if (layouts.length === 0) return null;
    return (
      <div style={{ display: "flex", gap: 6 }} data-new-slide>
        <button
          type="button"
          disabled={busy}
          onClick={() => void make()}
          style={{ flex: 1 }}
        >
          {t(SLIDES.newSlide)}
        </button>
        <MenuButton
          label={t(MASTERS.newSlideFrom)}
          triggerData={{ "data-new-slide-layouts": "" }}
          items={layouts.map((l) => ({
            id: l.layout,
            label: l.name,
            disabled: busy,
            onSelect: () => void make(l.layout),
          }))}
        >
          ▾
        </MenuButton>
      </div>
    );
  };

  const WithLayout: NewSlide = ({ slides }) => {
    const { t } = useStrings();
    const layouts = useLayouts(slides);
    const { busy, run, make } = useCommand();
    const [chosen, setChosen] = React.useState("");
    const now = layouts.find((l) => l.layout === chosen) ?? layouts[0];
    if (!now) return null;
    const { layout } = now;
    return (
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 6,
          alignItems: "center",
        }}
        data-new-slide
      >
        <FieldSelect
          aria-label={t(SLIDES.layout)}
          value={layout}
          onChange={(e) => setChosen(e.target.value)}
          // A line of its own: beside three buttons it had no width left.
          className="pg-select"
          style={{ flex: "1 1 100%", minWidth: 0 }}
        >
          {layouts.map((l) => (
            <option key={l.layout} value={l.layout}>
              {l.name}
            </option>
          ))}
        </FieldSelect>
        <button type="button" disabled={busy} onClick={() => void make(layout)}>
          {t(SLIDES.newSlide)}
        </button>
        <button
          type="button"
          data-change-layout
          disabled={busy || !store.activePage()}
          title={t(MASTERS.changeLayout)}
          onClick={() => void run("changeLayout", { layout })}
        >
          {t(MASTERS.changeLayout)}
        </button>
        <button
          type="button"
          data-reset-slide
          disabled={busy || !store.activePage()}
          title={t(MASTERS.resetSlide)}
          onClick={() => void run("resetSlide", {})}
        >
          ↺
        </button>
      </div>
    );
  };

  return application ? WithMenu : WithLayout;
}
