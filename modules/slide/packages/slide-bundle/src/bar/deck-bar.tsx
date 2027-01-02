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

// The deck's control bar (Direct Layout 09.67; slide ADR 727): the controls
// the host's bar draws while a deck is the document (`slideDeck`), each one
// scoped to the slide in view. Slide n of N with the previous and next
// slide; the slide's layout; Insert (pictures, shapes); its transition and
// duration, written to this slide alone, and a preview of it that starts on
// the slide before and comes back to this one; Notes; and the show from
// this slide. The host lays them out, moves them into More and lets the
// user pin them (editor ADR 1254).

import type {
  BundleHost,
  ControlAvailability,
  ControlContribution,
  ControlGroupContribution,
  ControlProps,
  Disposable,
  PropertySchema,
} from "@paged-media/plugin-api";
import { enumMemberLabel } from "@paged-media/panel-kit";
import { onDidChangeOf, subscribeOf, useLive } from "@paged-media/react-live";
import { t, useStrings } from "@paged-media/strings";
import { useEffect, useState, type CSSProperties } from "react";

import { CMD, DECK_CONTEXT } from "../commands.js";
import { CONTENT_CMD } from "../content-commands.js";
import { goToSlide } from "../go-to-slide.js";
import { DECK_BAR as M } from "../messages.js";
import { layoutAddress, SLIDE_SCHEMA, slideAddress } from "../object-model.js";
import { SLIDE_BIND } from "../panel-bindings.js";
import type { SlidesStore } from "../slides-model.js";
import { placeholderBar } from "./placeholder-bar.js";

const NS = "media.paged.slide.bar";

/** What the bar runs: the show's doors, the notes panel. */
export interface DeckBarDeps {
  store: SlidesStore;
  /** Preview the transition into the active slide (the show's). */
  previewTransition(): Promise<boolean>;
  /** The show from the active slide (Shift+F5's command). */
  showFromCurrent(): Promise<boolean>;
  /** The Notes panel's id, when the host has panels. */
  notesPanel: string | null;
  /** In an application of decks (slide ADR 730): the presenter's bar, with
   *  nothing of the slide on it while a text or an object is selected. */
  application?: boolean;
}

const SELECTED = [
  "paged.layout.text",
  "paged.layout.cell",
  "paged.layout.object",
];

/** With nothing selected and no caret, the bar is the slide's. */
const atRest = ({
  contexts,
}: {
  contexts: readonly string[];
}): ControlAvailability =>
  contexts.some((c) => SELECTED.includes(c))
    ? { available: false, reason: t(M.needsNothing) }
    : { available: true };

/** The effects the transition list offers, PowerPoint's names. */
const EFFECTS: readonly string[] = (() => {
  const row = SLIDE_SCHEMA.find(
    (r: PropertySchema) => r.path === "transitionKind",
  );
  const type = row?.type as { kind?: string; members?: string[] } | undefined;
  return type?.kind === "enum" && type.members ? type.members : ["none"];
})();

/** The groups and controls of the deck bar, for `contribute`. */
export function deckBar(
  host: BundleHost,
  deps: DeckBarDeps,
): { groups: ControlGroupContribution[]; controls: ControlContribution[] } {
  const { store } = deps;
  const contexts = [DECK_CONTEXT];

  function SlidePosition(_props: ControlProps) {
    const strings = useStrings();
    const live = useLive(store, subscribeOf);
    const slides = live.list();
    const active = live.activeSlide();
    const at = active ? active.number : null;
    const go = (by: number) => {
      if (at === null) return;
      const next = slides[at - 1 + by];
      if (next) void goToSlide(host, next.pageId);
    };
    return (
      <span style={row} data-deck-bar="position">
        <button
          type="button"
          aria-label={strings.t(M.previous)}
          title={strings.t(M.previous)}
          disabled={at === null || at <= 1}
          onClick={() => go(-1)}
          className="pg-outline-button"
          style={{ width: "var(--bar-control-h, 32px)" }}
        >
          ‹
        </button>
        <span style={readout} data-deck-bar-slide={at ?? ""}>
          {at === null ? "—" : strings.t(M.slideOf, { at, of: slides.length })}
        </span>
        <button
          type="button"
          aria-label={strings.t(M.next)}
          title={strings.t(M.next)}
          disabled={at === null || at >= slides.length}
          onClick={() => go(1)}
          className="pg-outline-button"
          style={{ width: "var(--bar-control-h, 32px)" }}
        >
          ›
        </button>
      </span>
    );
  }

  function LayoutName(_props: ControlProps) {
    const live = useLive(store, subscribeOf);
    const page = live.activePage();
    const layout = live.activeSlide()?.state.layout ?? null;
    const key = `${page ?? ""}|${layout ?? ""}`;
    const [name, setName] = useState<{ key: string; name: string | null }>({
      key: "",
      name: null,
    });
    useEffect(() => {
      if (!page) return;
      let live = true;
      void layoutNameOf(host, page).then((n) => {
        if (live) setName({ key, name: n });
      });
      return () => {
        live = false;
      };
    }, [page, key]);
    return (
      <span style={readout} data-deck-bar="layout">
        {name.key === key && name.name ? name.name : "—"}
      </span>
    );
  }

  function TransitionEffect(_props: ControlProps) {
    const strings = useStrings();
    const live = useLive(store, subscribeOf);
    const active = live.activeSlide();
    const kind = active?.state.transition?.kind ?? "none";
    const Select = host.widgets.Select;
    return (
      <span data-deck-bar="transition" style={row}>
        <Select
          value={kind}
          disabled={!active}
          ariaLabel={strings.t(M.transition)}
          options={EFFECTS.map((e) => ({
            value: e,
            label: e === "none" ? strings.t(M.none) : enumMemberLabel(e),
          }))}
          onChange={(next) => {
            if (active)
              void host.objects.set(
                slideAddress(active.pageId),
                "transitionKind",
                next,
              );
          }}
        />
      </span>
    );
  }

  function TransitionDuration(_props: ControlProps) {
    const strings = useStrings();
    const live = useLive(store, subscribeOf);
    const active = live.activeSlide();
    const ms = active?.state.transition?.durationMs ?? null;
    const Field = host.widgets.NumericField;
    return (
      <span data-deck-bar="duration" style={row}>
        <Field
          value={ms === null ? null : ms / 1000}
          suffix="s"
          precision={3}
          min={0}
          max={60}
          step={0.05}
          disabled={!active}
          ariaLabel={strings.t(M.duration)}
          onCommit={(seconds) => {
            if (active)
              void host.objects.set(
                slideAddress(active.pageId),
                "transitionDuration",
                Math.round(seconds * 1000),
              );
          }}
        />
      </span>
    );
  }

  function PreviewTransition(_props: ControlProps) {
    const strings = useStrings();
    const live = useLive(store, subscribeOf);
    const active = live.activeSlide();
    const first = !active || active.number < 2;
    const title = first
      ? strings.t(M.previewFirst)
      : strings.t(M.previewTitle, { at: active.number - 1, of: active.number });
    return (
      <button
        type="button"
        data-deck-bar="preview"
        title={title}
        aria-label={title}
        disabled={first}
        onClick={() => void deps.previewTransition()}
        className="pg-outline-button"
      >
        {strings.t(M.preview)}
      </button>
    );
  }

  function OpenNotes(_props: ControlProps) {
    const strings = useStrings();
    const panel = deps.notesPanel;
    return (
      <button
        type="button"
        data-deck-bar="notes"
        disabled={panel === null}
        onClick={() => {
          if (panel) host.shell.openPanel(panel);
        }}
        className="pg-outline-button"
      >
        {strings.t(M.openNotes)}
      </button>
    );
  }

  function ShowFromSlide(_props: ControlProps) {
    const strings = useStrings();
    const live = useLive(store, subscribeOf);
    const active = live.activeSlide();
    return (
      <button
        type="button"
        data-deck-bar="show"
        title={strings.t(M.showTitle)}
        disabled={!active}
        onClick={() => void deps.showFromCurrent()}
        className="pg-outline-button"
      >
        {active
          ? strings.t(M.fromSlide, { at: active.number })
          : strings.t(M.fromSlide, { at: 1 })}
      </button>
    );
  }

  /** The slide's layout, to choose: the Slide panel's row on the bar. */
  function LayoutChoice(_props: ControlProps) {
    const strings = useStrings();
    const live = useLive(store, subscribeOf);
    const bindings = useLive(host.bindings, onDidChangeOf);
    const choices = (bindings.get(SLIDE_BIND.layouts) ?? []) as readonly {
      value: string;
      label: string;
    }[];
    const active = live.activeSlide();
    const now = active?.state.layout;
    const Select = host.widgets.Select;
    return (
      <span data-deck-bar="layout" style={row}>
        <Select
          value={now ? layoutAddress(now) : ""}
          disabled={!active || choices.length === 0}
          ariaLabel={strings.t(M.layout)}
          options={choices.map(({ value, label }) => ({ value, label }))}
          onChange={(next) => {
            if (active)
              void host.objects.set(
                slideAddress(active.pageId),
                "layout",
                next,
              );
          }}
        />
      </span>
    );
  }

  const group = (
    id: string,
    label: string,
    order: number,
    rest: Partial<ControlGroupContribution> = {},
  ): ControlGroupContribution => ({
    id: `${NS}.${id}`,
    label,
    contexts,
    order,
    ...rest,
  });
  const custom = (
    groupId: string,
    id: string,
    label: string,
    render: ControlContribution["render"],
    rest: Partial<ControlContribution> = {},
  ): ControlContribution => ({
    id: `${NS}.${groupId}.${id}`,
    label,
    contexts,
    group: `${NS}.${groupId}`,
    type: "custom",
    render,
    ...rest,
  });

  // Direct Layout 09.68 — the selected placeholder, after the slide.
  const placeholder = placeholderBar(host);
  if (deps.application) {
    const controls: ControlContribution[] = [
      {
        id: `${NS}.slide.new`,
        label: t(M.newSlide),
        contexts,
        group: `${NS}.slide`,
        type: "action",
        command: CMD.newSlide,
        priority: 90,
      },
      custom("layout", "choice", t(M.layout), LayoutChoice, { minWidth: 160 }),
      custom("transition", "effect", t(M.transition), TransitionEffect, {
        minWidth: 120,
      }),
      custom("transition", "duration", t(M.duration), TransitionDuration, {
        minWidth: 80,
      }),
    ];
    return {
      groups: [
        group("slide", t(M.slide), 10, { priority: 90 }),
        group("layout", t(M.layout), 20, {
          priority: 80,
          detail: { panel: "media.paged.slide.panel.slide" },
        }),
        group("transition", t(M.transition), 40, {
          priority: 70,
          detail: { panel: "media.paged.slide.panel.transition" },
        }),
        placeholder.group,
      ],
      controls: [
        ...controls.map((c) => ({ ...c, availability: atRest })),
        // A picture's: what it is a placeholder of is not a presenter's.
        ...placeholder.controls.filter((c) => c.availability),
      ],
    };
  }

  return {
    groups: [
      group("slide", t(M.slide), 10, { priority: 90, collapse: "never" }),
      group("layout", t(M.layout), 20, {
        priority: 40,
        detail: { panel: "media.paged.slide.panel.design" },
      }),
      group("insert", t(M.insert), 30, { priority: 45 }),
      group("transition", t(M.transition), 40, {
        priority: 60,
        collapse: "label",
        detail: { panel: "media.paged.slide.panel.transition" },
      }),
      group("notes", t(M.notes), 50, { priority: 30 }),
      group("show", t(M.show), 60, { priority: 70 }),
      placeholder.group,
    ],
    controls: [
      custom("slide", "position", t(M.slide), SlidePosition, {
        minWidth: 112,
        priority: 90,
        aliases: [t(M.previous), t(M.next)],
      }),
      custom("layout", "name", t(M.layout), LayoutName, { minWidth: 96 }),
      {
        id: `${NS}.insert.picture`,
        label: t(M.picture),
        contexts,
        group: `${NS}.insert`,
        type: "action",
        command: CONTENT_CMD.insertPicture,
      },
      {
        id: `${NS}.insert.shapes`,
        label: t(M.shapes),
        contexts,
        group: `${NS}.insert`,
        type: "action",
        command: CMD.insertShapes,
      },
      custom("transition", "effect", t(M.transition), TransitionEffect, {
        minWidth: 120,
        priority: 60,
        expandedSurface: { panel: "media.paged.slide.panel.transition" },
      }),
      custom("transition", "duration", t(M.duration), TransitionDuration, {
        minWidth: 80,
        priority: 50,
      }),
      custom("transition", "preview", t(M.preview), PreviewTransition, {
        minWidth: 64,
        priority: 55,
      }),
      custom("notes", "open", t(M.notes), OpenNotes, { minWidth: 88 }),
      custom("show", "fromSlide", t(M.show), ShowFromSlide, {
        minWidth: 96,
        priority: 70,
      }),
      ...placeholder.controls,
    ],
  };
}

/** Register the deck bar; nothing on a host that draws no controls. */
export function contributeDeckBar(
  host: BundleHost,
  deps: DeckBarDeps,
): Disposable {
  if (!host.supports("contribute.control@1")) return { dispose() {} };
  const bar = deckBar(host, deps);
  const handles: Disposable[] = [
    ...bar.groups.map((g) => host.contribute.controlGroup(g)),
    ...bar.controls.map((c) => host.contribute.control(c)),
  ];
  return {
    dispose() {
      for (const h of handles.splice(0).reverse()) h.dispose();
    },
  };
}

/** The name of the layout a slide was made from, or null. */
async function layoutNameOf(
  host: BundleHost,
  pageId: string,
): Promise<string | null> {
  try {
    const ref = await host.objects.get(slideAddress(pageId), "layout");
    if (ref.kind !== "value" || typeof ref.value !== "string") return null;
    const name = await host.objects.get(ref.value, "name");
    return name.kind === "value" && typeof name.value === "string"
      ? name.value
      : null;
  } catch {
    return null;
  }
}

const row: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
};

const readout: CSSProperties = {
  fontSize: "var(--dock-text, 14px)",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
  color: "var(--pg-text-primary)",
};
