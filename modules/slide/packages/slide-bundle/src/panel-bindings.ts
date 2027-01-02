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

// What the slide panels say beyond a property's own value (Direct Layout
// 28.03–28.06, schema v1.3), published as bindings the panels read:
//
//   · the slide — the one the selected objects sit on, else the one shown,
//     as in PowerPoint — its position and the deck's slide count: the Slide
//     panel's read-only position and its Move to position command (1 to the
//     count, refused outside it);
//   · the deck's layouts as named pictures — the Layout thumbnails;
//   · the placeholder — the selected one, else the one the caret is in —
//     its role, its source layout and what it holds (text, a picture): the
//     Placeholder panel leads with them and shows the text editor only for
//     a placeholder that holds text;
//   · the deck's name, exact size and aspect ratio — the Deck overview,
//     which a selection never changes.
//
// Lookups over `host.objects`, re-read when the selection, the slide shown
// or the model changes (coalesced, the latest read wins). No React.

import type {
  Address,
  BundleHost,
  Disposable,
  ElementId,
  ObjectValue,
} from "@paged-media/plugin-api";
import {
  fromElementId,
  parseAddress,
  toElementId,
} from "@paged-media/plugin-sdk";
import { t, formatFixed } from "@paged-media/strings";

import { PANEL_TEXT } from "./messages.js";
import type { DeckModel } from "./model.js";
import { layoutAddress, slideAddress } from "./object-model.js";
import type { SlidesStore } from "./slides-model.js";

const P = "plugin:media.paged.slide";

/** A slide master or a layout, as the model's `masters` lists them. */
interface ListedMaster {
  id: string;
  pageId: string;
  name: string;
  kind: string;
}

/** Move the selected slide to a 1-based position (payload `{ slide,
 *  position }`). */
export const MOVE_SLIDE_TO_COMMAND = "media.paged.slide.command.moveSlideTo";
/** Open the editor's Fonts panel (the deck's fonts). */
export const SHOW_FONTS_COMMAND = "media.paged.slide.command.showFonts";

export const SLIDE_BIND = {
  /** Whether a deck is open: the Deck panel's gate (outside a deck it says
   *  nothing). */
  deck: "slide.panel.deck",
  /** The slide's address: the Slide and Transition panels' target and
   *  gate. */
  slide: "slide.panel.slide",
  /** What is missing, one at most: no deck open; a deck without one slide;
   *  a deck without a placeholder. Each gates the row that says what to
   *  do. */
  noDeck: "slide.panel.noDeck",
  noSlide: "slide.panel.noSlide",
  noPlaceholder: "slide.panel.noPlaceholder",
  /** `{ slide }`: the Move command's payload, the position added. */
  move: "slide.panel.move",
  /** Its 1-based position. */
  position: "slide.panel.position",
  /** "Slide 4 of 12". */
  positionText: "slide.panel.positionText",
  /** The deck's slide count (the Move command's range). */
  count: "slide.panel.count",
  /** The layouts as `SchemaChoice`s. */
  layouts: "slide.panel.layouts",
  /** The placeholder's address: the Placeholder panel's target and gate. */
  placeholder: "slide.panel.placeholder",
  /** The selected placeholder: whether it holds text, a picture. */
  placeholderText: "slide.panel.placeholderText",
  placeholderPicture: "slide.panel.placeholderPicture",
  /** "Title", "Picture", … and the layout it comes from. */
  placeholderRole: "slide.panel.placeholderRole",
  placeholderLayout: "slide.panel.placeholderLayout",
  /** The selected placeholder's frame name ("Paper fold"). */
  placeholderName: "slide.panel.placeholderName",
  /** The deck: name, "900 × 600 pt", "3:2". */
  deckName: "slide.panel.deckName",
  deckSize: "slide.panel.deckSize",
  deckRatio: "slide.panel.deckRatio",
} as const;

const valueOf = (v: ObjectValue): unknown =>
  v.kind === "value" ? v.value : null;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** "3:2" for 900 × 600; a ratio of whole points, else to two places. */
export function aspectRatio(width: number, height: number): string {
  const w = Math.round(width);
  const h = Math.round(height);
  if (w <= 0 || h <= 0) return "";
  if (Math.abs(w - width) < 1e-6 && Math.abs(h - height) < 1e-6) {
    const g = gcd(w, h);
    if (w / g <= 64 && h / g <= 64) return `${w / g}:${h / g}`;
  }
  return `${formatFixed(width / height, 2)}:1`;
}

/** A length in points as the overview shows it: whole points, else two
 *  places. */
const pt = (n: number) =>
  Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);

/** The words for a placeholder type (PowerPoint's names). */
function roleOf(type: string | null): string {
  switch (type) {
    case "title":
    case "ctrTitle":
      return t(PANEL_TEXT.roleTitle);
    case "subTitle":
      return t(PANEL_TEXT.roleSubtitle);
    case "body":
      return t(PANEL_TEXT.roleBody);
    case "pic":
      return t(PANEL_TEXT.rolePicture);
    case "chart":
      return t(PANEL_TEXT.roleChart);
    case "tbl":
      return t(PANEL_TEXT.roleTable);
    default:
      return type ?? "";
  }
}

/** Placeholder types whose frame holds text. */
const TEXT_TYPES = new Set([
  "title",
  "subTitle",
  "body",
  "dt",
  "ftr",
  "sldNum",
  "hdr",
]);

/** Publish them. `pictures` draws the layouts' pages; without it they are
 *  their names. */
export function publishSlidePanelBindings(
  host: BundleHost,
  model: Pick<DeckModel, "run">,
  pictures: Pick<SlidesStore, "thumbnail" | "subscribe"> | null = null,
): Disposable {
  // Without the object model or the bindings door there is nothing to read
  // or to say.
  if (!host.objects || !host.bindings) return { dispose() {} };
  let disposed = false;
  let generation = 0;
  let lastIds: readonly ElementId[] | null = null;
  const objects = host.objects;
  const get = async (address: Address, path: string) =>
    valueOf(
      await objects
        .get(address, path)
        .catch((): ObjectValue => ({ kind: "absent" }) as ObjectValue),
    );
  const query = (selector: string) =>
    objects.query(selector).catch(() => [] as Address[]);

  let layouts: readonly ListedMaster[] = [];
  const publishLayouts = () =>
    host.bindings.publish(
      SLIDE_BIND.layouts,
      layouts.map((l) => {
        const image = pictures?.thumbnail(l.pageId);
        return {
          value: layoutAddress(l.id),
          label: l.name,
          ...(image ? { image } : {}),
        };
      }),
    );

  const shownSlide = (): Address | null => {
    const page = host.supports("viewport.pages@1")
      ? host.viewport.activePage()
      : null;
    return page ? slideAddress(page) : null;
  };
  const caretStory = (): string | null =>
    (host.supports("text.selection@1") && host.text.selection()?.storyId) ||
    null;
  /** The placeholder on `slide` the caret is in. */
  const placeholderOfCaret = async (slide: Address): Promise<Address[]> => {
    const story = caretStory();
    if (!story) return [];
    for (const ph of await query(`${slide} > ${P}/placeholder`)) {
      const target = parseAddress(String(await get(ph, "target")));
      const frame = target && toElementId(target);
      const [geometry] = frame
        ? await host.document.elementGeometry([frame]).catch(() => [])
        : [];
      if (geometry?.storyId === story) return [ph];
    }
    return [];
  };

  const read = async (ids?: readonly ElementId[]) => {
    const mine = ++generation;
    if (ids) lastIds = ids;
    const selection = (ids ?? lastIds ?? host.selection?.get() ?? []).map(
      (id) => fromElementId(id),
    );
    const out = new Map<string, unknown>();

    // The deck.
    const [deck] = await query(`${P}/deck`);
    const count = deck ? await get(deck, "slideCount") : null;
    out.set(SLIDE_BIND.deck, deck !== undefined);
    out.set(SLIDE_BIND.noDeck, deck === undefined);
    if (deck) {
      const w = await get(deck, "slideWidth");
      const h = await get(deck, "slideHeight");
      out.set(SLIDE_BIND.deckName, (await get(deck, "name")) ?? "");
      if (typeof w === "number" && typeof h === "number") {
        out.set(SLIDE_BIND.deckSize, `${pt(w)} × ${pt(h)} pt`);
        out.set(SLIDE_BIND.deckRatio, aspectRatio(w, h));
      }
    }
    out.set(SLIDE_BIND.count, typeof count === "number" ? count : null);

    // The layouts, in the deck's order; the slide masters they are based on
    // are of the same kind of object and no slide's layout.
    const listed = deck
      ? await model
          .run<{ masters: ListedMaster[] }>("masters", {}, host)
          .catch(() => null)
      : null;

    // The slide every selected object sits on, else the one shown.
    const slides = new Set<Address>();
    for (const a of selection)
      for (const s of await query(`${a} > ${P}/slide`)) slides.add(s);
    const shown = slides.size === 0 && deck ? shownSlide() : null;
    if (shown && (await get(shown, "index")) !== null) slides.add(shown);
    const slide = slides.size === 1 ? [...slides][0]! : null;
    const position = slide ? await get(slide, "index") : null;
    out.set(SLIDE_BIND.slide, slide);
    out.set(SLIDE_BIND.noSlide, deck !== undefined && slide === null);
    out.set(SLIDE_BIND.move, slide ? { slide } : null);
    out.set(
      SLIDE_BIND.position,
      typeof position === "number" ? position : null,
    );
    out.set(
      SLIDE_BIND.positionText,
      typeof position === "number" && typeof count === "number"
        ? t(PANEL_TEXT.positionOf, { position, count })
        : "",
    );

    const [ph] =
      selection.length === 1
        ? await query(`${selection[0]} > ${P}/placeholder`)
        : selection.length === 0 && slide
          ? await placeholderOfCaret(slide)
          : [];
    const type = ph ? ((await get(ph, "type")) as string | null) : null;
    out.set(SLIDE_BIND.placeholder, ph ?? null);
    out.set(SLIDE_BIND.noPlaceholder, deck !== undefined && ph === undefined);
    out.set(SLIDE_BIND.placeholderText, !!ph && TEXT_TYPES.has(type ?? ""));
    out.set(SLIDE_BIND.placeholderPicture, !!ph && type === "pic");
    out.set(SLIDE_BIND.placeholderRole, ph ? roleOf(type) : "");
    let layoutName = "";
    if (slide && ph) {
      const layout = await get(slide, "layout");
      if (typeof layout === "string")
        layoutName = String((await get(layout, "name")) ?? "");
    }
    out.set(
      SLIDE_BIND.placeholderLayout,
      layoutName ? t(PANEL_TEXT.fromLayout, { layout: layoutName }) : "",
    );
    const target = ph ? await get(ph, "target") : null;
    out.set(
      SLIDE_BIND.placeholderName,
      typeof target === "string"
        ? String((await get(target, "name")) ?? "")
        : "",
    );

    if (disposed || mine !== generation) return;
    layouts = (listed?.masters ?? []).filter((l) => l.kind === "layout");
    publishLayouts();
    for (const [name, v] of out) {
      if (v === null) host.bindings.delete(name);
      else host.bindings.publish(name, v);
    }
  };

  let story = caretStory();
  let pending: ReturnType<typeof setTimeout> | null = null;
  const schedule = (ids?: readonly ElementId[]) => {
    if (ids) lastIds = ids;
    if (pending !== null) return;
    pending = setTimeout(() => {
      pending = null;
      void read();
    }, 0);
  };
  // A host without a selection door (a script host) has no selected
  // slide: the deck's and the layouts' words still publish.
  const subs: Disposable[] = [
    ...(host.selection?.onDidChange
      ? [host.selection.onDidChange((ids) => schedule(ids))]
      : []),
    objects.onDidChange(() => schedule()),
    ...(host.supports("viewport.pages@1")
      ? [host.viewport.onDidChangeActivePage(() => schedule())]
      : []),
    ...(host.supports("text.selection@1")
      ? [
          // A caret moves with every key: only another text is news.
          host.text.onDidChangeSelection(() => {
            if (caretStory() !== story) schedule();
            story = caretStory();
          }),
        ]
      : []),
    // Another document: its own selection, not the last one heard.
    host.document.onDidOpen(() => {
      lastIds = null;
      schedule();
    }),
  ];
  // A picture drawn or changed since.
  const drawn = pictures?.subscribe(() => {
    if (layouts.length > 0) publishLayouts();
  });
  void read();
  return {
    dispose() {
      disposed = true;
      if (pending !== null) clearTimeout(pending);
      for (const s of subs) s.dispose();
      drawn?.();
    },
  };
}

/** The panels' two commands: Move to position (the Slide panel; payload
 *  `{ slide, position }`, refused outside 1 to the slide count, one undo
 *  step) and the deck's fonts in the editor's Fonts panel (the Deck
 *  panel; where the host opens panels). */
export function contributeSlidePanelCommands(
  host: BundleHost,
  // Whether a deck is open, where the bundle can say it synchronously (the
  // page doors): both commands are the deck's, offered only in one, as
  // the palette commands are. Without it the handlers decide.
  deckOpen?: () => boolean,
): Disposable {
  const when = deckOpen ? { when: () => deckOpen() } : {};
  const handles: Disposable[] = [
    host.contribute.command({
      id: MOVE_SLIDE_TO_COMMAND,
      title: t(PANEL_TEXT.moveSlideTo),
      category: "Slide",
      ...when,
      handler: async (_paged, payload) => {
        const p = payload as { slide?: unknown; position?: unknown } | null;
        const slide = typeof p?.slide === "string" ? p.slide : null;
        const position = p?.position;
        if (!slide || typeof position !== "number") return;
        const [deck] = await host.objects.query(`${P}/deck`);
        const count = deck ? await host.objects.get(deck, "slideCount") : null;
        const max = count?.kind === "value" ? Number(count.value) : 0;
        // Outside the deck the slide stays where it is (the panel says the
        // range before it runs).
        if (!Number.isInteger(position) || position < 1 || position > max)
          return;
        await host.objects.set(slide, "index", position);
      },
    }),
  ];
  if (host.supports("shell.openPanel@1"))
    handles.push(
      host.contribute.command({
        id: SHOW_FONTS_COMMAND,
        title: t(PANEL_TEXT.showFonts),
        category: "Slide",
        ...when,
        handler: () => host.shell.openPanel("paged.fonts"),
      }),
    );
  return {
    dispose() {
      for (const h of handles.splice(0)) h.dispose();
    },
  };
}
