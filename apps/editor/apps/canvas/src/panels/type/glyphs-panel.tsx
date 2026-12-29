/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// Type → Characters (`paged.glyphs`; the brief's 17.08). The grid is a
// curated subset and says so: Common characters, found by name, by code
// point or by the character itself. The focused character shows large,
// with its Unicode name and code point. Insert puts it at the text caret
// through the real `insertText` (undoable, the op typing rides: it
// replaces a selected range and moves the caret past itself, PN-210 /
// PN-211); Copy works with no caret at all. The arrow keys move through
// the grid; Enter inserts.
//
// Not shown: whether the chosen font has the character. The engine does
// not report glyph coverage in this version, so the panel claims none.

import { useState } from "react";

import {
  useCanvasClient,
  useCollectionRead,
  useContentSelection,
} from "@paged-media/shell";
import { KitSelect } from "@paged-media/ui";
import { LoadFailed, StatusLine } from "@paged-media/panel-kit";
import type { FontSummary } from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import { insertAt } from "../../ui/text-editing/text-edits";
import {
  COMMON_CHARACTERS,
  codePointOf,
  findCharacters,
  type CommonCharacter,
} from "./common-characters";

const M = defineMessages("app.conceptGlyphsPanel", {
  insertGlyph: "Insert {glyph}",
  font: "Font",
  documentFont: "Document font",
  find: "Find character or Unicode value",
  common: "Common characters",
  matches: "{count, plural, one {# match} other {# matches}}",
  noMatch: "No common character matches “{query}”.",
  recentlyUsed: "Recently used",
  insertNote: "Insert places the character at the current caret.",
  placeCaretHint:
    "Insert needs a text caret: click into text with the Type tool. Copy works without one.",
  copy: "Copy",
  copied: "Copied {glyph}.",
  copyFailed: "The character could not be copied.",
  fontsFailed: "The document's fonts could not be read.",
});

const COLUMNS = 8;

export function GlyphsPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  const { contentSelection, setContentSelection } = useContentSelection();
  const fonts = useCollectionRead<FontSummary>("fonts");
  const [recent, setRecent] = useState<string[]>([]);
  const [family, setFamily] = useState<string>("");
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState<string>(COMMON_CHARACTERS[0]!.char);
  const [copy, setCopy] = useState<{ ok: boolean; glyph: string } | null>(null);
  const caret = contentSelection != null;
  const previewFont = family
    ? `"${family}", var(--font-serif, serif)`
    : "var(--font-serif, serif)";

  const shown = findCharacters(query);
  const entryOf = (char: string): CommonCharacter =>
    COMMON_CHARACTERS.find((c) => c.char === char) ?? {
      char,
      name: codePointOf(char),
    };
  const current = entryOf(
    shown.some((c) => c.char === focused) || recent.includes(focused)
      ? focused
      : (shown[0]?.char ?? focused),
  );

  const insert = (glyph: string) => {
    if (!contentSelection) return;
    void insertAt(client, contentSelection, glyph, setContentSelection);
    setRecent((prev) =>
      [glyph, ...prev.filter((g) => g !== glyph)].slice(0, 8),
    );
  };
  const copyGlyph = (glyph: string) => {
    const clip = typeof navigator === "undefined" ? null : navigator.clipboard;
    if (!clip) {
      setCopy({ ok: false, glyph });
      return;
    }
    void clip.writeText(glyph).then(
      () => setCopy({ ok: true, glyph }),
      () => setCopy({ ok: false, glyph }),
    );
  };

  const onGridKey = (e: React.KeyboardEvent, list: readonly string[]) => {
    const at = list.indexOf(current.char);
    const step =
      e.key === "ArrowRight"
        ? 1
        : e.key === "ArrowLeft"
          ? -1
          : e.key === "ArrowDown"
            ? COLUMNS
            : e.key === "ArrowUp"
              ? -COLUMNS
              : 0;
    if (step !== 0) {
      e.preventDefault();
      const next = list[Math.min(list.length - 1, Math.max(0, at + step))];
      if (next === undefined) return;
      setFocused(next);
      const grid = e.currentTarget as HTMLElement;
      grid
        .querySelector<HTMLButtonElement>(`[data-glyph="${CSS.escape(next)}"]`)
        ?.focus();
    } else if (e.key === "Enter" && caret) {
      e.preventDefault();
      insert(current.char);
    }
  };

  const grid = (glyphs: readonly string[], testId: string) => (
    <div
      role="grid"
      aria-label={
        testId === "all" ? strings.t(M.common) : strings.t(M.recentlyUsed)
      }
      className="grid grid-cols-8 gap-[3px]"
      data-glyph-grid={testId}
      data-caret={caret ? "true" : "false"}
      onKeyDown={(e) => onGridKey(e, glyphs)}
    >
      {glyphs.map((g) => (
        <button
          key={g}
          type="button"
          role="gridcell"
          aria-selected={g === current.char}
          tabIndex={g === current.char ? 0 : -1}
          data-glyph={g}
          title={`${entryOf(g).name} · ${codePointOf(g)}`}
          onClick={() => setFocused(g)}
          onFocus={() => setFocused(g)}
          onDoubleClick={() => insert(g)}
          className="aspect-square rounded-[5px] border border-input bg-background text-[15px] leading-none flex items-center justify-center cursor-pointer hover:bg-muted/60"
          style={{
            fontFamily: previewFont,
            outline:
              g === current.char ? "2px solid var(--pg-primary)" : undefined,
            outlineOffset: -1,
          }}
        >
          {g}
        </button>
      ))}
    </div>
  );

  const at = contentSelection
    ? `${contentSelection.storyId}@${contentSelection.start}..${contentSelection.end}`
    : "";

  return (
    <div
      className="flex flex-col gap-2 p-3"
      data-glyphs-panel="ready"
      data-glyphs-caret={at}
    >
      <label className="flex items-center gap-2 text-xs">
        <span className="w-[44px] text-muted-foreground">
          {strings.t(M.font)}
        </span>
        {fonts.error !== null ? (
          <div className="flex-1">
            <LoadFailed
              message={strings.t(M.fontsFailed)}
              detail={fonts.error}
              onRetry={fonts.retry}
            />
          </div>
        ) : (
          <KitSelect
            soft={family === ""}
            value={family}
            data-glyphs-font
            onChange={(e) => setFamily(e.target.value)}
          >
            <option value="">{strings.t(M.documentFont)}</option>
            {(fonts.items ?? []).map((f) => (
              <option key={f.family} value={f.family}>
                {f.family}
              </option>
            ))}
          </KitSelect>
        )}
      </label>
      <input
        type="search"
        className="h-[26px] w-full rounded-[6px] border border-input bg-transparent px-2 text-xs"
        placeholder={strings.t(M.find)}
        aria-label={strings.t(M.find)}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        data-glyphs-find=""
      />
      <div
        className="flex items-center gap-3 rounded-[6px] p-2"
        style={{ background: "var(--pg-muted)" }}
        data-glyph-focused={current.char}
      >
        <div
          aria-hidden
          className="flex h-[56px] w-[56px] shrink-0 items-center justify-center rounded-[6px] bg-background text-[34px] leading-none"
          style={{ fontFamily: previewFont }}
        >
          {current.char}
        </div>
        <div className="flex min-w-0 flex-col gap-0.5 text-xs">
          <span data-glyph-name="">{current.name}</span>
          <span className="pg-value text-muted-foreground" data-glyph-code="">
            {codePointOf(current.char)}
          </span>
        </div>
      </div>
      {recent.length > 0 && (
        <>
          <div className="pg-label">{strings.t(M.recentlyUsed)}</div>
          {grid(recent, "recent")}
        </>
      )}
      <div className="flex items-baseline justify-between">
        <div className="pg-label">{strings.t(M.common)}</div>
        {query.trim() !== "" && (
          <span className="text-[11px] text-muted-foreground">
            {strings.t(M.matches, { count: shown.length })}
          </span>
        )}
      </div>
      {shown.length === 0 ? (
        <div className="text-xs text-muted-foreground" data-glyphs-no-match="">
          {strings.t(M.noMatch, { query })}
        </div>
      ) : (
        grid(
          shown.map((c) => c.char),
          "all",
        )
      )}
      <div
        className="text-xs text-muted-foreground"
        data-glyphs-hint={caret ? undefined : ""}
      >
        {strings.t(caret ? M.insertNote : M.placeCaretHint)}
      </div>
      {copy && (
        <StatusLine tone={copy.ok ? "ok" : "error"} attr="data-glyphs-copied">
          {copy.ok
            ? strings.t(M.copied, { glyph: copy.glyph })
            : strings.t(M.copyFailed)}
        </StatusLine>
      )}
      <div className="flex justify-end gap-1.5">
        <button
          type="button"
          className="h-[26px] rounded-[6px] border border-input bg-transparent px-3 text-xs font-semibold"
          onClick={() => copyGlyph(current.char)}
          data-glyphs-copy=""
        >
          {strings.t(M.copy)}
        </button>
        <button
          type="button"
          disabled={!caret}
          title={caret ? undefined : strings.t(M.placeCaretHint)}
          className="h-[26px] rounded-[6px] border-0 px-3 text-xs font-semibold disabled:opacity-45"
          style={{
            background: "var(--pg-primary)",
            color: "var(--pg-primary-fg)",
          }}
          onClick={() => insert(current.char)}
          data-glyphs-insert=""
        >
          {strings.t(M.insertGlyph, { glyph: current.char })}
        </button>
      </div>
    </div>
  );
}
