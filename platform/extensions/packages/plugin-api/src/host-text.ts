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

// The text door, `host.text`.

import type { Disposable } from "./editor.js";
import type { BundleHost } from "./host.js";
import type { PropertyPath, Value } from "./wire.js";

/** Font advance + vertical metrics, in document points (pt). */
export interface TextMetrics {
  /** Total advance width of the run at `sizePt`. */
  advance: number;
  /** Face ascender at `sizePt`. */
  ascender: number;
  /** Face descender at `sizePt` (negative below the baseline). */
  descender: number;
}

/**
 * C-9 — the user's text caret: the story + insertion offset a
 * text-inserting plugin should target (paged.data first-insert
 * placement — without this door a freshly-placed variable field lands
 * at story start, offset 0).
 *
 * `offset` is a story-local content offset in the SAME convention the
 * engine's text mutations consume (`insertText.offset`,
 * `deleteRange.start/end` — the `ContentSelection` addressing: run
 * bytes plus one synthetic `\n` per inter-paragraph boundary), so the
 * value can be passed straight to `host.document.mutate`.
 *
 * The field operations (`insertField.offset`, `setFieldValue`,
 * `placeholders()`) count CHARACTERS with no paragraph separator; the two
 * units agree only inside the first paragraph of ASCII text. To place a
 * field at the caret, pass the caret as `insertField.contentOffset`
 * (protocol 69): the engine converts it against the story at apply time.
 */
export interface TextCaret {
  storyId: string;
  /** Insertion offset (see the offset-convention note above). */
  offset: number;
}

/**
 * Text measurement against the loaded document's fonts (S-13). A read
 * door — no capability gate (like {@link ViewportSurface}); it wraps the
 * engine's shaper (`paged-text::shape_run`) so a plugin can size grid
 * columns / lower content to widths the page surface will agree with
 * (the §8.3 cross-surface-consistency requirement). Resolves the face
 * from the document's font registry; falls back to the default face when
 * `family` is unknown.
 */
export interface TextSurface {
  measureString(
    family: string,
    style: string | null,
    text: string,
    sizePt: number,
  ): Promise<TextMetrics>;
  /**
   * C-9 — read the user's text caret (the active `ContentSelection`),
   * or `null` when no text caret is active OR the host injects no
   * caret reader (probe `supports("text.caret@1")` to tell the two
   * apart). For a collapsed selection this is the caret offset; for a
   * RANGE selection it answers the range START (where a replace
   * inserts). Honest v1 gap: a caret inside a TABLE CELL
   * (cell-qualified selection) answers `null` — cell-local offsets
   * would be misread as story-local body offsets.
   */
  caret(): TextCaret | null;
  /**
   * D-27 — measure MANY strings in one face + size in one host call: the
   * batched {@link measureString}. Resolves one {@link TextMetrics} per
   * input, in input order (an empty input answers `[]` without a host
   * call). Each entry is exactly what `measureString(family, style,
   * texts[i], sizePt)` would answer — same shaper, same fallback face —
   * so a bundle may switch between the two freely.
   *
   * Probe `supports("text.measureStrings@1")`: true when the host serves
   * the batch in ONE round-trip to its shaper. Without it the door still
   * answers (the host fans out to `measureString`, or to the estimate
   * when `text.measure@1` is false), only without the call saving.
   * Measuring once per word was 133 of the 148 host calls of a 57-record
   * paged.data merge.
   */
  measureStrings(
    family: string,
    style: string | null,
    texts: readonly string[],
    sizePt: number,
  ): Promise<TextMetrics[]>;
  /**
   * Extensions ADR 348 (C4) — the user's text SELECTION: the story and the
   * range the caret spans, in the same content-offset convention as
   * {@link caret} (`start == end` is a collapsed caret). `null` when no
   * text is selected, inside a table cell (the v1 gap `caret` documents),
   * or when the host injects no selection reader: probe
   * `supports("text.selection@1")`.
   */
  selection(): TextSelection | null;
  /** Called after the text selection changes (a click, a key, a find).
   *  Inert without a selection reader. */
  onDidChangeSelection(listener: () => void): Disposable;
  /**
   * The EFFECTIVE values the selected text is set with (what its runs and
   * paragraphs resolve to through their styles), one entry per asked path:
   * `{ value }`, `"mixed"` when the selection's runs or paragraphs disagree,
   * or `null` when the path does not read here. A collapsed caret reads the
   * character before it (the one after it at a paragraph start), as a
   * word processor shows the format it will type with. Gated on
   * `capabilities.document.read`. `null` without a selection.
   */
  properties(
    paths: readonly PropertyPath[],
  ): Promise<Partial<Record<PropertyPath, TextPropertyRead | null>> | null>;
  /**
   * Set character and paragraph properties on the selected text in ONE
   * undo step (one batch of the engine's `setElementProperty` on the
   * selection's story range). Paragraph paths apply to every paragraph the
   * selection touches (the caret's paragraph when collapsed); character
   * paths to the selected characters, and at a collapsed caret to the word
   * around it, as Word does. Between words the host holds them for the text
   * typed next, and {@link properties} reads them back; a host that holds
   * nothing answers `{ applied: false }`.
   * Gated on `capabilities.document.write`. Probe `supports("text.format@1")`.
   */
  format(properties: readonly TextPropertyWrite[]): Promise<TextFormatResult>;
  /**
   * Do `task` in turn with what is typed: after the keys pressed before this
   * call, and before those pressed after it. A command that reads the text
   * at the caret and then writes (bold on or off) belongs in one, or a quick
   * typist's next word comes between the two. Typing waits for `task`, so
   * ask nobody anything in it, and take no other turn in it. Runs at once
   * without `supports("text.inTurn@1")`.
   *
   * Use the host `task` is given: a task that waits some seconds for
   * anything but the document is let go, typing goes on, and that host
   * refuses what the task still asks of it. The answer is undefined for
   * such a task, and for one whose document is no longer on screen when its
   * turn comes: that one is not run.
   */
  inTurn<T>(task: (host: BundleHost) => Promise<T>): Promise<T | undefined>;
  /**
   * Apply a paragraph or character STYLE (its `Self` id) to the selected
   * text: the paragraph style to every paragraph the selection touches,
   * the character style to the selected characters (the word at a caret).
   * The same story-range write {@link format} makes, through
   * `appliedParagraphStyle` / `appliedCharacterStyle`; one undo step.
   */
  applyStyle(
    scope: "paragraph" | "character",
    styleId: string,
  ): Promise<TextFormatResult>;
  /**
   * Extensions ADR 348 amendment 1 — the selection in story CHARACTERS
   * (the offsets the story-range paths and the engine's paragraph
   * operations — `setListLevel`, `restartNumbering` — take), converted from
   * the content offsets {@link selection} carries. `null` without a
   * selection or when the story is not readable. Gated on
   * `capabilities.document.read`.
   */
  characterRange(): Promise<TextSelection | null>;
  /**
   * Extensions ADR 349 amendment 1 — the other way round: a range of
   * story CHARACTERS (what the engine's `trackedChanges` and `comments`
   * collections, `storyRange` addresses and find hits' `charStart` count)
   * as CONTENT offsets (what `viewport.revealText`, `selection` and a
   * margin-band anchor take). `null` when the story is not readable.
   * Gated on `capabilities.document.read`; probe
   * `supports("text.contentRange@1")`.
   */
  contentRange(range: TextSelection): Promise<TextSelection | null>;
  /**
   * Extensions ADR 348 amendment 1 (engine ADR 1021) — find text: every
   * hit of `spec` in story order (document story order across stories),
   * each in caret offsets (`start` / `end`, what {@link selection} and
   * `viewport.revealText` take) and in characters. Word's specials (`^p`
   * `^t` `^l` `^m` `^?` `^#` `^$` `^^`) work in every mode. A bad pattern
   * answers `error` and no hits. Gated on `capabilities.document.read`;
   * probe `supports("text.find@1")`.
   */
  find(spec: TextFindSpec): Promise<TextFindResult>;
  /**
   * Replace the first hit of `spec` (or every hit with `all: true`) with
   * `replace` (`^p` `^t` `^l` `^&` `^^`, `$1`… in regex mode, `\1`… with
   * wildcards), optionally styled: ONE undo step however many hits (the
   * engine's `findReplace`). `replaced` counts the hits replaced. Nothing
   * matching answers `{ applied: false }`. Gated on
   * `capabilities.document.write`.
   */
  replace(spec: TextReplaceSpec): Promise<TextReplaceResult>;
}

/** Amendment 1 — how a find pattern reads (engine ADR 1021). */
export type TextFindMode = "literal" | "wildcards" | "regex";

/** Amendment 1 — what {@link TextSurface.find} looks for. */
export interface TextFindSpec {
  find: string;
  /** One story; every story when absent. */
  storyId?: string;
  /** Default `"literal"`. */
  mode?: TextFindMode;
  /** Default false (Word's case-insensitive find). */
  matchCase?: boolean;
  wholeWord?: boolean;
  /** Only hits in paragraphs of this paragraph style (its `Self` id). */
  paragraphStyle?: string;
  /** Only hits whose runs all carry this character style. */
  characterStyle?: string;
  /** At most this many hits. */
  limit?: number;
}

/** Amendment 1 — one find hit. */
export interface TextFindHit {
  storyId: string;
  /** `[start, end)` in caret (content) offsets. */
  start: number;
  end: number;
  /** The same hit in story characters. */
  charStart: number;
  charEnd: number;
  /** The paragraph the hit starts in. */
  paragraph: number;
  /** The matched text. */
  text: string;
  /** Up to 30 characters either side, within the paragraph. */
  context: string;
  /** Where the hit starts in `context`, in UTF-8 bytes. */
  contextOffset: number;
}

/** Amendment 1 — what a find answered. */
export interface TextFindResult {
  hits: TextFindHit[];
  /** A pattern the engine could not read. */
  error?: string;
}

/** Amendment 1 — what {@link TextSurface.replace} does. */
export interface TextReplaceSpec extends TextFindSpec {
  replace: string;
  /** Every hit (Replace All); the first only when absent. */
  all?: boolean;
  /** Apply this paragraph style to the replacement's paragraphs. */
  replaceParagraphStyle?: string;
  /** Apply this character style to the replacement. */
  replaceCharacterStyle?: string;
}

/** Amendment 1 — what a replace did. */
export interface TextReplaceResult {
  applied: boolean;
  /** The hits replaced (0 when not applied). */
  replaced: number;
  error?: string;
}

/** C4 — the text selection {@link TextSurface.selection} reads. */
export interface TextSelection {
  storyId: string;
  /** Content offsets (see {@link TextCaret}); `start <= end`. */
  start: number;
  end: number;
}

/** C4 — one effective value of the selected text. */
export type TextPropertyRead = { value: Value["value"] } | "mixed";

/** C4 — one property to set on the selected text. `value` is the wire
 *  `Value` the engine's `setElementProperty` takes for `path`. */
export interface TextPropertyWrite {
  path: PropertyPath;
  value: Value;
  /** `"paragraphs"` sets a CHARACTER path on every character of the
   *  paragraphs the selection touches (a word processor's line spacing,
   *  which the engine holds per character as `characterLeading`). Absent:
   *  a character path covers the selection (the word at a caret). */
  extent?: "paragraphs";
}

/** C4 — what a text format write did. */
export interface TextFormatResult {
  applied: boolean;
  /** Why not, when `applied` is false (no selection, a caret between
   *  words, the engine's refusal). */
  error?: string;
}
