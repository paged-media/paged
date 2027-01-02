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

// The Word chrome's live state (doc ADR 608): what the Home group shows for
// the selection (its effective format), the document's styles, fonts and
// swatches, and what the status items read (page X of Y, and in an
// application of Word files its words; elsewhere the Info panel has them).
// One store per activation; `refresh*` re-reads from the host and the
// components subscribe (`useLive(store, subscribeOf)`).

import { countWords } from "@paged-media/helpers";
import type { BundleHost, PropertyPath } from "@paged-media/plugin-api";

import type { Read, StyleRow } from "./format.js";
/** A story as the engine reports it (`host.document.storyContent`). */
export interface StoryText {
  paragraphs: ReadonlyArray<{ runs: ReadonlyArray<{ text: string }> }>;
}

/** The paths the Home group shows. */
export const SHOWN_PATHS = [
  "appliedParagraphStyle",
  "characterFontFamily",
  "characterFontStyle",
  "characterFontSize",
  "characterLeading",
  "characterUnderline",
  "characterStrikethru",
  "characterPosition",
  "characterCase",
  "characterFillColor",
  "paragraphJustification",
  "paragraphListType",
  // Doc ADR 608 amendment 1 (engine ADR 1018).
  "characterHighlightColor",
  "characterHidden",
  "characterUnderlineType",
  "paragraphShadingOn",
  "paragraphBorderOn",
  "paragraphRuleBelow",
] as const satisfies readonly PropertyPath[];

export type ShownPath = (typeof SHOWN_PATHS)[number];

export interface WordSnapshot {
  /** The selection's effective values (absent: no selection). */
  format: Partial<Record<ShownPath, Read<unknown>>>;
  hasSelection: boolean;
  /** Tab is a list level here (Word): a range, or a caret at the start of
   *  its paragraph. */
  tabIsListLevel: boolean;
  /** The session shows hidden text (`hiddenTextShown`: its own view, else
   *  the document's preference). */
  showHidden: boolean;
  /** Bumped to put the focus in the style box (Apply Styles). */
  focusStyleBox: number;
  styles: StyleRow[];
  fonts: string[];
  swatches: Array<{ selfId: string; name: string }>;
  page: { index: number; count: number } | null;
  /** The document's words; null: not counted. */
  words: number | null;
}

export interface WordStore {
  get(): WordSnapshot;
  subscribe(listener: () => void): () => void;
  refreshFormat(): Promise<void>;
  refreshDocument(): Promise<void>;
  refreshPage(): Promise<void>;
  /** Count the words of these stories. */
  refreshWords(stories: readonly string[]): Promise<void>;
  /** Read whether the document shows hidden text. */
  refreshShowHidden(): Promise<void>;
  /** Ask the style box for the focus. */
  requestStyleBoxFocus(): void;
  /** Another document came on screen: what is shown, and what is still
   *  being read, is the one's before. */
  forget(): void;
}

const EMPTY: WordSnapshot = {
  format: {},
  hasSelection: false,
  tabIsListLevel: false,
  showHidden: false,
  focusStyleBox: 0,
  styles: [],
  fonts: [],
  swatches: [],
  page: null,
  words: null,
};

/**
 * The store over `host`.
 */
export function createWordStore(host: BundleHost): WordStore {
  let snap: WordSnapshot = EMPTY;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<WordSnapshot>) => {
    snap = { ...snap, ...patch };
    for (const fn of [...listeners]) fn();
  };
  // Answers arrive out of order; only the newest request of each kind lands.
  const latest = { format: 0, words: 0 };
  let opened = 0;

  const story = async (id: string): Promise<StoryText | null> => {
    try {
      return (await host.document.storyContent(id)) as StoryText | null;
    } catch {
      return null;
    }
  };

  return {
    get: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async refreshFormat() {
      const ask = ++latest.format;
      const sel = host.text.selection();
      if (!sel) {
        set({ format: {}, hasSelection: false, tabIsListLevel: false });
        return;
      }
      const [props, content] = await Promise.all([
        host.text.properties([...SHOWN_PATHS]),
        sel.start === sel.end ? story(sel.storyId) : Promise.resolve(null),
      ]);
      if (ask !== latest.format) return;
      const format: Partial<Record<ShownPath, Read<unknown>>> = {};
      for (const p of SHOWN_PATHS) {
        const r = props?.[p];
        format[p] = r === "mixed" ? "mixed" : r ? r.value : null;
      }
      set({
        format,
        hasSelection: true,
        tabIsListLevel:
          sel.start !== sel.end ||
          (content !== null && atParagraphStart(content, sel.start)),
      });
    },
    async refreshDocument() {
      const mine = opened;
      const [styles, fonts, swatches] = await Promise.all([
        host.document.collection("paragraphStyles").catch(() => []),
        host.document.collection("fonts").catch(() => []),
        host.document.collection("swatches").catch(() => []),
      ]);
      if (mine !== opened) return;
      set({
        styles: (styles as unknown as StyleRow[]).map((s) => ({
          selfId: s.selfId,
          name: s.name,
        })),
        fonts: (fonts as unknown as Array<{ family: string }>)
          .map((f) => f.family)
          .sort((a, b) => a.localeCompare(b)),
        swatches: (
          swatches as unknown as Array<{ selfId: string; name: string }>
        ).map((s) => ({ selfId: s.selfId, name: s.name })),
      });
    },
    async refreshPage() {
      if (!host.supports("viewport.pages@1")) return;
      const mine = opened;
      const pages = (await host.document
        .collection("pages")
        .catch(() => [])) as unknown as Array<{ selfId?: string; id?: string }>;
      if (mine !== opened) return;
      const active = host.viewport.activePage();
      const id = active == null ? null : String(active);
      const index = pages.findIndex((p) => (p.selfId ?? p.id) === id);
      set({
        page:
          pages.length === 0
            ? null
            : { index: index < 0 ? 0 : index, count: pages.length },
      });
    },
    async refreshWords(stories) {
      const mine = opened;
      const ask = ++latest.words;
      const texts = await Promise.all(stories.map(story));
      if (mine !== opened || ask !== latest.words) return;
      let words = 0;
      for (const text of texts)
        for (const p of text?.paragraphs ?? [])
          words += countWords(p.runs.map((r) => r.text).join(""));
      set({ words });
    },
    async refreshShowHidden() {
      const mine = opened;
      try {
        const showHidden = await readShowHidden(host);
        if (mine === opened) set({ showHidden });
      } catch {
        // No object model here: the toggle shows off.
      }
    },
    forget() {
      opened++;
      latest.format++;
      set({ ...EMPTY, focusStyleBox: snap.focusStyleBox });
    },
    requestStyleBoxFocus() {
      set({ focusStyleBox: snap.focusStyleBox + 1 });
    },
  };
}

const utf8 = new TextEncoder();

/** Whether content offset `offset` is the start of a paragraph of
 *  `content` (offsets count UTF-8 bytes and one per paragraph break). */
export function atParagraphStart(content: StoryText, offset: number): boolean {
  let at = 0;
  for (const p of content.paragraphs) {
    if (offset === at) return true;
    at += utf8.encode(p.runs.map((r) => r.text).join("")).length + 1;
    if (at > offset) return false;
  }
  return false;
}

/** Whether the session shows hidden text (`hiddenTextShown` on the `doc`
 *  address: the session's view, else the document's preference); false
 *  when the object model cannot say. */
export async function readShowHidden(host: BundleHost): Promise<boolean> {
  const v = await host.objects.get("doc", "hiddenTextShown");
  if (v.kind !== "value") return false;
  const raw = v.value as boolean | { value?: unknown } | null;
  return raw === true || (typeof raw === "object" && raw?.value === true);
}
