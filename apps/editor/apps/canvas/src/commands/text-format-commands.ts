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

// `paged.text.*` — the text-format verbs as host commands.
//
// WHY THIS LIVES IN THE EDITOR. Bold, the size steps, the four alignments,
// the indent steps and line spacing are verbs on whatever text is selected;
// nothing about them is Word's. Doc carried them (and a slide would need the
// same), so the verbs and their arithmetic are one implementation in
// `@paged-media/helpers` (`runTextVerb`), which doc's Word keys and control
// bar run through `host.text` as well. This file is the host's door for
// them: the content selection, the engine's story-range reads and the
// story-range write, the same ones `host.text.properties` / `format` make.
//
//  1. A COLLAPSED CARET reads the character before it and formats the word
//     it stands inside (the character paths). At a word's edge or between
//     words the format is held for the text typed next (editor ADR 1262).
//  2. ONE OPERATION per verb, `formatText` (engine ADR 1530): the engine
//     knows which characters and which paragraphs a selection covers.
//  3. A SELECTION IN A TABLE CELL formats the cell's own text.
//  4. THE ENGINE'S REFUSAL is reported in words.

import {
  heldTypingStyle,
  scopeOf,
  type CommandContribution,
  type HeldFormat,
  type KeybindingContribution,
  type PagedEditor,
  type TypingStyle,
} from "@paged-media/shell";
import type {
  CanvasClient,
  ContentSelection,
  FormatText,
  PropertyPath,
  Value,
} from "@paged-media/client";
import {
  TEXT_VERBS,
  runTextVerb,
  type TextDoor,
  type TextVerb,
  type TextVerbWrite,
} from "@paged-media/helpers";
import { fromElementId } from "@paged-media/plugin-sdk";
import { refusalText } from "@paged-media/panel-kit";
import { defineMessages, t } from "@paged-media/strings";

import { readTexts, storyRangeIn } from "../document/story-range";
import { TEXT_TURNS } from "../ui/text-editing/text-turns";
import { rawClient } from "../ui/typing-coalescer";

const M = defineMessages("app.textFormatCommands", {
  bold: "Text: Bold",
  italic: "Text: Italic",
  underline: "Text: Underline",
  strikethrough: "Text: Strikethrough",
  subscript: "Text: Subscript",
  superscript: "Text: Superscript",
  allCaps: "Text: All caps",
  smallCaps: "Text: Small caps",
  growFont: "Text: Increase font size",
  shrinkFont: "Text: Decrease font size",
  alignLeft: "Text: Align left",
  alignCenter: "Text: Align center",
  alignRight: "Text: Align right",
  justify: "Text: Justify",
  increaseIndent: "Text: Increase indent",
  decreaseIndent: "Text: Decrease indent",
  lineSpacing1: "Text: Line spacing 1",
  lineSpacing15: "Text: Line spacing 1.5",
  lineSpacing2: "Text: Line spacing 2",
  bullets: "Text: Bullets",
  numbering: "Text: Numbering",
  increaseLeading: "Text: Increase leading",
  decreaseLeading: "Text: Decrease leading",
  increaseTracking: "Text: Increase tracking",
  decreaseTracking: "Text: Decrease tracking",
});

// The menu leaves (`menu.<label>`).
defineMessages("menu", {
  Format: "Format",
  Bold: "Bold",
  Italic: "Italic",
  Underline: "Underline",
  Strikethrough: "Strikethrough",
  Subscript: "Subscript",
  Superscript: "Superscript",
  "All caps": "All caps",
  "Small caps": "Small caps",
  "Increase font size": "Increase font size",
  "Decrease font size": "Decrease font size",
  "Align left": "Align left",
  "Align center": "Align center",
  "Align right": "Align right",
  Justify: "Justify",
  "Increase indent": "Increase indent",
  "Decrease indent": "Decrease indent",
  "Line spacing 1": "Line spacing 1",
  "Line spacing 1.5": "Line spacing 1.5",
  "Line spacing 2": "Line spacing 2",
  Bullets: "Bullets",
  Numbering: "Numbering",
  "Increase leading": "Increase leading",
  "Decrease leading": "Decrease leading",
  "Increase tracking": "Increase tracking",
  "Decrease tracking": "Decrease tracking",
});

/** The Problems panel's source id for these commands. */
export const TEXT_FORMAT_DIAGNOSTIC_SOURCE = "paged.text";

/** The command id of a verb. */
export const textCommandId = (verb: TextVerb): string => `paged.text.${verb}`;

interface Entry {
  verb: TextVerb;
  title: string;
}

const ENTRIES: readonly Entry[] = [
  { verb: "bold", title: M.bold },
  { verb: "italic", title: M.italic },
  { verb: "underline", title: M.underline },
  { verb: "strikethrough", title: M.strikethrough },
  { verb: "subscript", title: M.subscript },
  { verb: "superscript", title: M.superscript },
  { verb: "allCaps", title: M.allCaps },
  { verb: "smallCaps", title: M.smallCaps },
  { verb: "growFont", title: M.growFont },
  { verb: "shrinkFont", title: M.shrinkFont },
  { verb: "alignLeft", title: M.alignLeft },
  { verb: "alignCenter", title: M.alignCenter },
  { verb: "alignRight", title: M.alignRight },
  { verb: "justify", title: M.justify },
  { verb: "increaseIndent", title: M.increaseIndent },
  { verb: "decreaseIndent", title: M.decreaseIndent },
  { verb: "lineSpacing1", title: M.lineSpacing1 },
  { verb: "lineSpacing15", title: M.lineSpacing15 },
  { verb: "lineSpacing2", title: M.lineSpacing2 },
  { verb: "bullets", title: M.bullets },
  { verb: "numbering", title: M.numbering },
  {
    verb: "increaseLeading",
    title: M.increaseLeading,
  },
  {
    verb: "decreaseLeading",
    title: M.decreaseLeading,
  },
  {
    verb: "increaseTracking",
    title: M.increaseTracking,
  },
  {
    verb: "decreaseTracking",
    title: M.decreaseTracking,
  },
];

/** What a run needs of the app: the client, the live content selection, and
 *  the caret's hold on formatting for the text typed next. */
export interface TextFormatDeps {
  client: Pick<CanvasClient, "send" | "mutate">;
  getSelection: () =>
    | (Pick<ContentSelection, "storyId" | "start" | "cell"> & {
        end?: number;
      })
    | null;
  /** Keep `style` for the caret it names (`setTypingStyle`). Without it a
   *  caret outside a word has nothing to format. */
  hold?: (style: TypingStyle) => void;
}

/** The characters a character path applies to; the rest apply per paragraph. */
const isCharacterPath = (path: string): boolean =>
  path.startsWith("character") || path === "appliedCharacterStyle";

/** Whether a caret stands inside a word. At a word's edge it does not: what
 *  is chosen there is for the text typed next, as in InDesign. */
async function insideWord(
  client: TextFormatDeps["client"],
  sel: ContentSelection,
): Promise<boolean> {
  const reply = await client.send({
    kind: "requestWordBounds",
    payload: {
      storyId: sel.storyId,
      offset: sel.start,
      cell: sel.cell ?? null,
    },
  });
  const at = reply.kind === "wordBoundsResult" ? reply.payload.bounds : null;
  return !!at?.word && at.start < sel.start && sel.start < at.end;
}

/** A write on the selected text: a verb's, or a module's. */
type CaretWrite = Pick<TextVerbWrite, "path" | "extent"> & { value: unknown };

/** `writes` over what the caret already holds, the newer of a path. */
function heldWith(
  held: TypingStyle | null,
  writes: readonly CaretWrite[],
): HeldFormat[] {
  const byPath = new Map((held?.formats ?? []).map((f) => [f.path, f]));
  for (const w of writes)
    byPath.set(w.path as PropertyPath, {
      path: w.path as PropertyPath,
      value: w.value as Value,
    });
  return [...byPath.values()];
}

/** Holds, of `writes`, what is for the text typed next: a caret outside a
 *  word has no characters to format. Answers the writes that are left to
 *  make now. */
export async function holdForNext<W extends CaretWrite>(
  deps: TextFormatDeps & { hold: (style: TypingStyle) => void },
  writes: readonly W[],
): Promise<readonly W[]> {
  const sel = deps.getSelection();
  const { forNext, now } = await splitAtCaret(deps.client, sel, writes);
  if (!sel || forNext.length === 0) return now;
  const held = heldTypingStyle(rawClient(deps.client), atCaret(sel));
  deps.hold({
    ...held,
    storyId: sel.storyId,
    offset: sel.start,
    ...(sel.cell ? { cell: sel.cell } : {}),
    formats: heldWith(held, forNext),
  });
  return now;
}

const atCaret = (
  sel: NonNullable<ReturnType<TextFormatDeps["getSelection"]>>,
): ContentSelection => ({
  ...sel,
  end: sel.end ?? sel.start,
  affinity: false,
});

async function splitAtCaret<W extends CaretWrite>(
  client: TextFormatDeps["client"],
  at: ReturnType<TextFormatDeps["getSelection"]>,
  writes: readonly W[],
): Promise<{ forNext: readonly W[]; now: readonly W[] }> {
  const typedNext = (w: CaretWrite) =>
    isCharacterPath(w.path) && w.extent !== "paragraphs";
  const sel = at ? atCaret(at) : null;
  const holds =
    sel !== null &&
    sel.start === sel.end &&
    writes.some(typedNext) &&
    !(await insideWord(client, sel));
  return holds
    ? {
        forNext: writes.filter(typedNext),
        now: writes.filter((w) => !typedNext(w)),
      }
    : { forNext: [], now: writes };
}

/** The verbs' door over the live text selection: a story's body, or a table
 *  cell's own text. */
export function textDoorOf(deps: TextFormatDeps): TextDoor {
  const selection = (): ContentSelection | null => {
    const sel = deps.getSelection();
    return sel ? atCaret(sel) : null;
  };
  const heldAt = (sel: ContentSelection) =>
    heldTypingStyle(rawClient(deps.client), sel);
  return {
    async read(path) {
      const sel = selection();
      if (!sel) return null;
      const held = heldAt(sel)?.formats?.find((f) => f.path === path);
      if (held) return (held.value as { value: unknown }).value;
      const paras = await readTexts(deps.client, sel);
      if (!paras) return null;
      const address = fromElementId(storyRangeIn(paras, sel));
      if (!address) return null;
      try {
        const reply = await deps.client.send({
          kind: "requestGet",
          payload: { address, path },
        });
        const r = reply as {
          kind: string;
          payload?: {
            value: { value: unknown } | null;
            error: string | null;
            mixed?: boolean;
          };
        };
        if (r.kind !== "propertyValue" || !r.payload || r.payload.error)
          return null;
        if (r.payload.mixed) return "mixed";
        return r.payload.value?.value ?? null;
      } catch {
        // A property the engine cannot read reads as no value (the verb's
        // toggle state is then unknown, not wrong).
        return null;
      }
    },
    async format(writes: readonly TextVerbWrite[]) {
      const sel = selection();
      if (!sel) return { applied: false, error: "no text selection" };
      const { hold } = deps;
      const now = hold
        ? await holdForNext({ ...deps, hold }, writes)
        : (await splitAtCaret(deps.client, sel, writes)).now;
      if (!hold && now.length < writes.length)
        return {
          applied: false,
          error: "the caret stands between words: select the text to format",
        };
      if (now.length === 0) return { applied: true };
      const reply = await deps.client.mutate({
        op: "formatText",
        args: {
          storyId: sel.storyId,
          start: sel.start,
          end: sel.end,
          ...(sel.cell ? { cell: sel.cell } : {}),
          writes: now as FormatText["writes"],
        },
      });
      return reply.kind === "mutationFailed"
        ? { applied: false, error: refusalText(reply.payload.error, "Text") }
        : { applied: true };
    },
  };
}

/** Run one verb on the live selection. Answers the refusal in words, or null. */
export async function applyTextVerb(
  deps: TextFormatDeps,
  verb: TextVerb,
): Promise<string | null> {
  const out = await runTextVerb(textDoorOf(deps), verb);
  return out.applied ? null : (out.error ?? null);
}

/** The commands. `report` lands a refusal in the Problems panel. */
export function buildTextFormatCommands(
  deps: TextFormatDeps,
  report: (message: string) => void,
  clear: () => void,
): CommandContribution[] {
  return ENTRIES.map((e) => ({
    id: textCommandId(e.verb),
    title: t(e.title),
    category: "Text",
    handler: async (paged) => {
      clear();
      const turns = scopeOf(paged).get(TEXT_TURNS);
      const hold = (paged as Partial<PagedEditor> | undefined)?.contentSelection
        ?.setTypingStyle;
      const refusal = await turns.takeWithText(() =>
        applyTextVerb(hold ? { ...deps, hold } : deps, e.verb),
      );
      if (refusal) report(refusal);
    },
  }));
}

/** The verbs, for tests. */
export const TEXT_FORMAT_VERBS = TEXT_VERBS;

// ---------------------------------------------------------------- keys

/** A text selection to format: a document at its root with a caret or a
 *  range in a story, and no form field (a panel's input, the command
 *  palette) holding the keyboard. The canvas's own text surface is not a form
 *  field: it is where the text is typed, and it leaves these chords alone
 *  (it handles Cmd+Z, Cmd+A, Cmd+C/X and the arrows, none of these).
 *
 *  Guarded on purpose: a guarded binding beats an unguarded one on the same
 *  chord, so Cmd+U underlines while a text selection exists and is still
 *  Smart Guides everywhere else. */
export const textVerbKeysApply = (state: unknown): boolean => {
  const s = state as {
    document?: { handle?: { pageCount?: number } | null } | null;
    editContext?: unknown;
    contentSelection?: { contentSelection?: unknown } | null;
  } | null;
  if (!s?.document?.handle || (s.document.handle.pageCount ?? 0) === 0) {
    return false;
  }
  if (s.editContext) return false;
  if (!s.contentSelection?.contentSelection) return false;
  return !formFieldHasFocus();
};

/** Does a form field outside the canvas's text surface hold focus? */
function formFieldHasFocus(): boolean {
  const el = typeof document === "undefined" ? null : document.activeElement;
  if (!(el instanceof HTMLElement)) return false;
  // The canvas text surface (`data-canvas-surface="text"`) is the canvas.
  if (el.hasAttribute("data-canvas-surface")) return false;
  return (
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    el.isContentEditable
  );
}

/** Every chord with the verb it runs, written out (the surface gate reads the
 *  table statically), each with its Cmd (macOS) and Ctrl (Linux, Windows)
 *  twin: the registry has no `mod`. Bold, italic and underline are the word
 *  processors'; the rest are InDesign's (Shift+L / C / R / J align, K all
 *  caps, H small caps, / strikethrough, = superscript, Alt+= subscript, . and
 *  , the size steps, Alt+Up / Down leading, Alt+Left / Right tracking — UX
 *  audit F-34). A shifted punctuation key reports the shifted glyph on some
 *  layouts, so those register both spellings (the bracket pair's rule,
 *  `OBJECT_KEYBINDINGS`). The Alt arrows need no twin: Alt is Option on a
 *  Mac and Alt elsewhere. Not bound, as there is no convention to follow:
 *  the indents and the line spacings. */
const TEXT_CHORDS: ReadonlyArray<readonly [string, string]> = [
  ["cmd+b", "paged.text.bold"],
  ["ctrl+b", "paged.text.bold"],
  ["cmd+i", "paged.text.italic"],
  ["ctrl+i", "paged.text.italic"],
  ["cmd+u", "paged.text.underline"],
  ["ctrl+u", "paged.text.underline"],
  ["shift+cmd+/", "paged.text.strikethrough"],
  ["shift+ctrl+/", "paged.text.strikethrough"],
  ["shift+cmd+?", "paged.text.strikethrough"],
  ["shift+ctrl+?", "paged.text.strikethrough"],
  ["shift+cmd+k", "paged.text.allCaps"],
  ["shift+ctrl+k", "paged.text.allCaps"],
  ["shift+cmd+h", "paged.text.smallCaps"],
  ["shift+ctrl+h", "paged.text.smallCaps"],
  ["shift+cmd+=", "paged.text.superscript"],
  ["shift+ctrl+=", "paged.text.superscript"],
  ["alt+shift+cmd+=", "paged.text.subscript"],
  ["alt+shift+ctrl+=", "paged.text.subscript"],
  ["shift+cmd+l", "paged.text.alignLeft"],
  ["shift+ctrl+l", "paged.text.alignLeft"],
  ["shift+cmd+c", "paged.text.alignCenter"],
  ["shift+ctrl+c", "paged.text.alignCenter"],
  ["shift+cmd+r", "paged.text.alignRight"],
  ["shift+ctrl+r", "paged.text.alignRight"],
  ["shift+cmd+j", "paged.text.justify"],
  ["shift+ctrl+j", "paged.text.justify"],
  ["shift+cmd+.", "paged.text.growFont"],
  ["shift+ctrl+.", "paged.text.growFont"],
  ["shift+cmd+>", "paged.text.growFont"],
  ["shift+ctrl+>", "paged.text.growFont"],
  ["shift+cmd+,", "paged.text.shrinkFont"],
  ["shift+ctrl+,", "paged.text.shrinkFont"],
  ["shift+cmd+<", "paged.text.shrinkFont"],
  ["shift+ctrl+<", "paged.text.shrinkFont"],
  // InDesign: Alt+Up tightens the leading, Alt+Down opens it.
  ["alt+arrowup", "paged.text.decreaseLeading"],
  ["alt+arrowdown", "paged.text.increaseLeading"],
  ["alt+arrowleft", "paged.text.decreaseTracking"],
  ["alt+arrowright", "paged.text.increaseTracking"],
];

export const TEXT_FORMAT_KEYBINDINGS: KeybindingContribution[] =
  TEXT_CHORDS.map(([key, command]) => ({
    key,
    command,
    when: textVerbKeysApply,
  }));
