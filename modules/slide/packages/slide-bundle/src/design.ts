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

// Slide ADRs 713 and 719 — Presentations ▸ Themes and the deck's document
// styles. The importer made the theme document resources: a "Theme" swatch
// group whose swatches are theme colours by key (`Color/accent1`,
// `Color/accent1 lumMod60000 lumOff40000`), the root paragraph styles
// `Title` and `Body` in the theme's fonts, and the theme-font character
// styles. Items refer to those swatches and styles, so a theme or a variant
// is applied by ONE engine operation (`applySlideTheme`, engine ADR 1580);
// one undo step puts all of it back.
//
// The theme the deck shows is in the deck label (`theme`, `deckTheme`,
// `remap`), so it undoes with the swatches. A reference the theme binds that
// the document no longer has (a deleted slot swatch or root style) is
// listed as missing, with a remap to one the document has, the sheet
// module's "N references missing · Remap" (sheet ADR 524). The deck's model
// reads all of that and plans it (slide ADR 729); this file is what the
// panel shows of it, and the commands.

import type {
  BundleHost,
  Disposable,
  MutationInput,
  TypedCommandContribution,
} from "@paged-media/plugin-api";
import { base64ToBytes, hostHere } from "@paged-media/helpers";
import { ModelRefusal } from "@paged-media/helpers/module-model";
import { t } from "@paged-media/strings";

import type { GalleryTheme, SlideEngine, ThemeIr } from "./engine.js";
import { DESIGN } from "./messages.js";
import { routeExtras, type SlideMenuRow } from "./menu-routes.js";
import type { DeckModel } from "./model.js";
import { modelled, typed } from "./typed.js";

import emptyStruct from "../schema/empty.json" with { type: "json" };
import presentedResult from "../schema/presented.result.json" with { type: "json" };
import appliedResult from "../schema/applied.result.json" with { type: "json" };
import themesResult from "../schema/themes.result.json" with { type: "json" };
import applyThemeArgs from "../schema/apply-theme.args.json" with { type: "json" };
import remapArgs from "../schema/remap-theme-reference.args.json" with { type: "json" };
import browseArgs from "../schema/browse-themes.args.json" with { type: "json" };

/** The Design panel. */
export const DESIGN_PANEL_ID = "media.paged.slide.panel.design";

const P = "media.paged.slide";
const C = `${P}.command`;

/** The palette commands (each with a typed twin of the same id). */
export const DESIGN_CMD = {
  design: `${C}.design`,
  browseThemes: `${C}.browseThemes`,
} as const;

/** The typed commands only scripts run. */
export const DESIGN_TYPED = {
  themes: `${P}.themes`,
  applyTheme: `${P}.applyTheme`,
  remapThemeReference: `${P}.remapThemeReference`,
} as const;

/** `[path, command, group, order, formerPaths]`: Presentations' Themes
 *  section (menu-routes.ts); it was the Design menu. */
export const DESIGN_MENU: SlideMenuRow[] = [
  ["Presentations/Themes", DESIGN_CMD.design, "themes", 210, ["Design/Themes"]],
  [
    "Presentations/Browse for Themes…",
    DESIGN_CMD.browseThemes,
    "themes",
    220,
    ["Design/Browse for Themes…"],
  ],
];

/** What Browse for Themes takes. */
export const THEME_ACCEPT: readonly string[] = [".thmx", ".potx", ".pptx"];

/** The twelve theme colour slots. */
export const THEME_SLOTS = [
  "dk1",
  "lt1",
  "dk2",
  "lt2",
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
  "hlink",
  "folHlink",
] as const;

/** The deck's own theme's gallery id. */
export const DECK_THEME_ID = "deck";

export type ReferenceKind = "swatch" | "paragraph" | "character";

/** A document resource the theme binds. */
export interface ThemeReference {
  kind: ReferenceKind;
  id: string;
  /** `major`, `minor`, or the slot. */
  role: string;
}

/** One document resource: id and the name the panels show. */
export interface DocRow {
  id: string;
  name: string;
}

/** The document's swatches and paragraph and character styles. */
export interface DocLists {
  swatch: DocRow[];
  paragraph: DocRow[];
  character: DocRow[];
}

/** Read the document's swatches and styles (null when the read failed). */
export async function readDocLists(host: BundleHost): Promise<DocLists | null> {
  try {
    type Row = { selfId: string; name?: string };
    const rows = (r: readonly Row[]) =>
      r.map((x) => ({ id: x.selfId, name: x.name || x.selfId }));
    const [sw, p, c] = await Promise.all([
      host.document.collection<Row>("swatches"),
      host.document.collection<Row>("paragraphStyles"),
      host.document.collection<Row>("characterStyles"),
    ]);
    return { swatch: rows(sw), paragraph: rows(p), character: rows(c) };
  } catch (err) {
    host.log.warn(
      "paged.slide design: the document's styles could not be read",
      err,
    );
    return null;
  }
}

/** The swatch colours of a theme for its card (the slots in order). */
export function themeColor(theme: ThemeIr, slot: string): string {
  return `#${theme.colors.find(([s]) => s === slot)?.[1] ?? "000000"}`;
}

/** Whether two themes look the same (colours and fonts). */
export function sameLook(a: ThemeIr | null, b: ThemeIr | null): boolean {
  if (!a || !b) return false;
  return (
    a.major === b.major &&
    a.minor === b.minor &&
    THEME_SLOTS.every(
      (s) => themeColor(a, s).toUpperCase() === themeColor(b, s).toUpperCase(),
    )
  );
}

/** What the Design panel shows: the gallery, the theme the deck shows and
 *  what is missing. Re-read when the document changes while it listens. */
export interface DesignSnapshot {
  deck: boolean;
  gallery: GalleryTheme[];
  current: ThemeIr | null;
  missing: ThemeReference[];
  lists: DocLists | null;
  /** The deck's slides, which a theme recolors all of. */
  slides: number;
  /** The font families the document asks for and has none of (they are
   *  drawn in another face). */
  substituted: string[];
}

const EMPTY: DesignSnapshot = {
  deck: false,
  gallery: [],
  current: null,
  missing: [],
  lists: null,
  slides: 0,
  substituted: [],
};

/** What the deck's model says of its themes. */
interface Themes {
  gallery: GalleryTheme[];
  current: ThemeIr | null;
  missing: ThemeReference[];
}

/** The Design panel's model. */
export class DesignStore implements Disposable {
  private snap: DesignSnapshot = EMPTY;
  private listeners = new Set<() => void>();
  private subs: Disposable[] = [];
  private seq = 0;
  /** Themes read with Browse for Themes, this session. */
  readonly browsed: GalleryTheme[] = [];

  constructor(
    private readonly host: BundleHost,
    private readonly engine: () => Promise<SlideEngine>,
    private readonly model: DeckModel,
  ) {}

  current(): DesignSnapshot {
    return this.snap;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    if (this.subs.length === 0) {
      const again = () => void this.refresh();
      this.subs.push(this.host.document.onDidChange(again));
      this.subs.push(this.host.document.onDidOpen(again));
      again();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0)
        for (const s of this.subs.splice(0)) s.dispose();
    };
  }

  /** The deck's themes: its own first, then the built-in ones, then those
   *  read from files. None in a document that is no deck. */
  private async themes(): Promise<Themes | null> {
    try {
      const all = await this.model.run<Themes>("design", {}, this.host);
      for (const g of all.gallery)
        if (g.id === DECK_THEME_ID) g.name = t(DESIGN.thisPresentation);
      return all.current ? all : null;
    } catch (err) {
      if (!(err instanceof ModelRefusal))
        this.host.log.warn(`paged.slide design: ${String(err)}`);
      return null;
    }
  }

  async refresh(): Promise<void> {
    const n = ++this.seq;
    let next: DesignSnapshot = EMPTY;
    const themes = await this.themes();
    if (themes) {
      const [lists, pages, fonts] = await Promise.all([
        readDocLists(this.host),
        this.host.document.collection("pages").catch(() => []),
        this.host.document
          .collection<{ family: string; isMissing?: boolean }>("fonts")
          .catch(() => []),
      ]);
      next = {
        ...themes,
        deck: true,
        lists,
        slides: pages.length,
        substituted: fonts.filter((f) => f.isMissing).map((f) => f.family),
      };
    }
    if (n !== this.seq) return;
    this.snap = next;
    for (const l of this.listeners) l();
  }

  /** Apply gallery theme `theme` (its variant `variant`, by name), in one
   *  undo step. */
  async apply(theme: string, variant?: string, here?: BundleHost) {
    await this.model.run("applyTheme", { theme, variant }, here);
    await this.refresh();
  }

  /** Direct Layout 28.12 — page `pageId` as it would look under `theme`, a
   *  PNG `widthPx` wide, drawn from a copy (the document, its undo history
   *  and its revision stay as they are). Null where the host cannot. */
  async preview(
    theme: ThemeIr,
    pageId: string,
    widthPx: number,
  ): Promise<Uint8Array | null> {
    if (!this.host.supports("document.dryRun@1")) return null;
    const mutation = { op: "applySlideTheme", args: { theme } };
    const out = await this.host.document.dryRun({
      mutation: mutation as MutationInput,
      snapshot: { pageId, targetWidthPx: widthPx },
    });
    return out.applied && out.snapshot
      ? Uint8Array.from(out.snapshot.pngBytes)
      : null;
  }

  /** Remap the missing reference `from` to the document resource `to`. */
  async remap(from: string, to: string): Promise<void> {
    await this.model.attempt("remapThemeReference", { from, to });
    await this.refresh();
  }

  /** Read the themes of a file and add them to the gallery; the first is
   *  applied. Whether one was. */
  async browse(
    bytes: Uint8Array,
    here = hostHere(this.host),
  ): Promise<boolean> {
    const themes = (await this.engine()).readThemes(bytes);
    if (themes.length === 0) return false;
    const base = this.browsed.length;
    this.browsed.push(
      ...themes.map((g, i) => ({ ...g, id: `file:${base + i + 1}` })),
    );
    await this.apply(this.browsed[base]!.id, undefined, here);
    return true;
  }

  dispose(): void {
    for (const s of this.subs.splice(0)) s.dispose();
    this.listeners.clear();
  }
}

/** What the Design commands need of the bundle. */
export interface DesignDeps {
  store: DesignStore;
  /** Raise the Design panel; false where there is no panel door. */
  openPanel(): boolean;
}

/** Pick a theme file and apply it. Null when cancelled. */
export async function pickTheme(
  host: BundleHost,
  store: DesignStore,
): Promise<boolean | null> {
  if (!host.supports("shell.pickFile@1"))
    throw new Error("unavailable: this host has no file picker");
  // The deck on screen when the theme was asked for, whichever is when the
  // file is chosen.
  const here = hostHere(host);
  const [file] = await host.shell.pickFile({
    accept: [...THEME_ACCEPT],
    multiple: false,
  });
  if (!file) return null;
  return store.browse(file.bytes, here);
}

/** The Design typed commands. */
export function designTypedCommands(
  host: BundleHost,
  deps: DesignDeps,
  model: DeckModel,
): TypedCommandContribution[] {
  return [
    typed(
      DESIGN_CMD.design,
      t(DESIGN.openDesign),
      emptyStruct,
      presentedResult,
      () => ({ presented: deps.openPanel() }),
    ),
    typed(
      DESIGN_CMD.browseThemes,
      t(DESIGN.browse),
      browseArgs,
      appliedResult,
      async (a: { data?: string }) => {
        if (a.data)
          return { applied: await deps.store.browse(base64ToBytes(a.data)) };
        const r = await pickTheme(host, deps.store);
        if (r === null) throw new Error("cancelled: no file was chosen");
        return { applied: r };
      },
    ),
    modelled(
      model,
      DESIGN_TYPED.themes,
      t(DESIGN.listThemes),
      emptyStruct,
      themesResult,
    ),
    modelled(
      model,
      DESIGN_TYPED.applyTheme,
      t(DESIGN.applyTheme),
      applyThemeArgs,
      appliedResult,
    ),
    modelled(
      model,
      DESIGN_TYPED.remapThemeReference,
      t(DESIGN.remapReference),
      remapArgs,
      appliedResult,
    ),
  ];
}

/** The Design palette commands and their menu entries. */
export function contributeDesignCommands(
  host: BundleHost,
  deps: DesignDeps,
  deckOpen: () => boolean,
): Disposable & { ids: ReadonlySet<string> } {
  const handles: Disposable[] = [];
  const ids = new Set<string>();
  const add = (
    id: string,
    title: string,
    handler: () => Promise<unknown> | unknown,
  ) => {
    ids.add(id);
    handles.push(
      host.contribute.command({
        id,
        title,
        category: "Slide",
        when: deckOpen,
        handler: async () => {
          try {
            await handler();
          } catch (e) {
            host.log.warn(
              `paged.slide ${id}: ${e instanceof Error ? e.message : String(e)}`,
            );
          }
        },
      }),
    );
  };
  add(DESIGN_CMD.design, t(DESIGN.openDesign), () => {
    if (!deps.openPanel())
      host.log.info("paged.slide design: this host cannot raise a panel");
  });
  add(DESIGN_CMD.browseThemes, t(DESIGN.browse), () =>
    pickTheme(host, deps.store),
  );
  for (const [path, command, group, order, formerPaths] of DESIGN_MENU) {
    if (ids.has(command))
      handles.push(
        host.contribute.menu({
          path,
          command,
          group,
          order,
          formerPaths,
          ...routeExtras(path, group, formerPaths),
        }),
      );
  }
  return {
    ids,
    dispose() {
      for (const h of handles.splice(0).reverse()) h.dispose();
      ids.clear();
    },
  };
}
