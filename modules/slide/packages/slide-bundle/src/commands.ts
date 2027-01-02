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

// The palette commands of paged.slide: the user's verbs on a deck, for the
// command palette and the menu bar (menu.ts). Before these the deck's only
// front door was File ▸ Open of a .pptx; the typed commands (object-model.ts)
// were reachable from scripts and the CLI, not from the editor's chrome.
//
// Each command is offered only where it applies (`when`): the slide verbs
// while a deck is open and a slide is active, Delete while more than one
// slide is left, Move up / down where the slide has a neighbour. A palette
// or menu invoke carries no payload, so every handler reads the active
// slide itself, and a handler that cannot act LOGS why and does nothing: a
// bare invoke never throws.
//
// New slide and Duplicate slide run the typed commands through
// `host.objects`, so the palette, a script and the Node CLI make the same
// slide (the layout's placeholders, emptied; the copy right after its
// source), each one undo step.

import type { BundleHost, Disposable } from "@paged-media/plugin-api";
import { documentStays, hostHere } from "@paged-media/helpers";
import { parseAddress } from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import { PPTX_MIME } from "./deck-export.js";
import { edit } from "./edit.js";
import { editSelectedText, selectedTextFrame } from "./edit-text.js";
import type { ImportReport } from "./engine.js";
import { goToSlide } from "./go-to-slide.js";
import { COMMANDS } from "./messages.js";
import type { DeckModel } from "./model.js";
import { DUPLICATE_SLIDE_COMMAND, NEW_SLIDE_COMMAND } from "./object-model.js";
import type { Slide, SlidesStore } from "./slides-model.js";

export const COMMAND_PREFIX = "media.paged.slide.command";
export const CMD = {
  newSlide: `${COMMAND_PREFIX}.newSlide`,
  duplicateSlide: `${COMMAND_PREFIX}.duplicateSlide`,
  deleteSlide: `${COMMAND_PREFIX}.deleteSlide`,
  moveSlideUp: `${COMMAND_PREFIX}.moveSlideUp`,
  moveSlideDown: `${COMMAND_PREFIX}.moveSlideDown`,
  importPptx: `${COMMAND_PREFIX}.importPptx`,
  exportPptx: `${COMMAND_PREFIX}.exportPptx`,
  previousSlide: `${COMMAND_PREFIX}.previousSlide`,
  nextSlide: `${COMMAND_PREFIX}.nextSlide`,
  addComment: `${COMMAND_PREFIX}.addComment`,
  insertShapes: `${COMMAND_PREFIX}.insertShapes`,
  editText: `${COMMAND_PREFIX}.editText`,
} as const;

/** The edit context a deck holds as its document context (editor ADR 307):
 *  the Normal-view keys below exist only inside it. */
export const DECK_CONTEXT = "slideDeck";

/** The host's Duplicate, for the selected objects; its own key there is not
 *  PowerPoint's. */
const HOST_DUPLICATE = "paged.edit.duplicate";

/**
 * PowerPoint's Normal-view keys, scoped to the deck (extensions ADR 348,
 * editor ADR 299): inside a deck they outrank the host's binding on the
 * same key; outside one they do not exist. Each is a Cmd chord with its
 * Ctrl twin, as the registry has no `mod`.
 *
 * - Cmd/Ctrl+M: New slide, in text too (PowerPoint's Ctrl+M is New slide
 *   wherever the caret is). A browser keeps Cmd+M on macOS (minimise) and
 *   never hands it to the page, so there Ctrl+M is the key that arrives,
 *   as PowerPoint for Windows has it.
 * - Cmd/Ctrl+D: Duplicate slide while nothing is selected on the slide.
 *   For a selected object it is the host's Duplicate in the Slide
 *   application, where it does nothing in a text; elsewhere it stays the
 *   host's key (Place).
 * - PageUp / PageDown: the previous / next slide. In the application in
 *   text too, where the caret stays behind; elsewhere they move the caret
 *   in text.
 * - Enter and F2, in the application: the selected placeholder's or text
 *   box's text, as PowerPoint enters it (slide ADR 730).
 */
export const SLIDE_NORMAL_VIEW_KEYS: ReadonlyArray<{
  key: string;
  command: string;
  /** Bound only while nothing is selected. */
  noSelection?: true;
  /** Bound only while no text caret is active. */
  noCaret?: true;
  /** Bound only while an object is selected or a text caret is active. */
  busy?: true;
  /** Bound only in the application of decks (true), or only outside it. */
  application?: boolean;
}> = [
  { key: "cmd+m", command: CMD.newSlide },
  { key: "ctrl+m", command: CMD.newSlide },
  {
    key: "cmd+d",
    command: CMD.duplicateSlide,
    noSelection: true,
    noCaret: true,
  },
  {
    key: "ctrl+d",
    command: CMD.duplicateSlide,
    noSelection: true,
    noCaret: true,
  },
  {
    key: "pageup",
    command: CMD.previousSlide,
    noCaret: true,
    application: false,
  },
  {
    key: "pagedown",
    command: CMD.nextSlide,
    noCaret: true,
    application: false,
  },
  { key: "cmd+d", command: HOST_DUPLICATE, busy: true, application: true },
  { key: "ctrl+d", command: HOST_DUPLICATE, busy: true, application: true },
  { key: "pageup", command: CMD.previousSlide, application: true },
  { key: "pagedown", command: CMD.nextSlide, application: true },
  { key: "enter", command: CMD.editText, noCaret: true, application: true },
  { key: "f2", command: CMD.editText, noCaret: true, application: true },
];

/**
 * The slide verbs' keys, each a Cmd chord with its Ctrl twin (the registry
 * has no `mod`). PowerPoint's own where the editor leaves them free: Cmd+Up
 * and Cmd+Down move the slide. Its New slide (Cmd+Shift+N, Ctrl+M) and
 * Duplicate slide (Cmd+D) are the browser's new window and the editor's
 * Place, so New slide is Option+Cmd+N and Duplicate slide adds Shift to
 * it. Delete slide takes Option with Backspace, so the Backspace that
 * deletes the selected object never deletes a slide. None of these chords
 * is bound by the editor (its keybinding test holds them free), and each
 * is offered only where its command applies and no text caret is active,
 * where Cmd+Up and the rest move or edit text.
 */
export const SLIDE_KEYBINDINGS = [
  ["alt+cmd+n", CMD.newSlide],
  ["alt+ctrl+n", CMD.newSlide],
  ["alt+shift+cmd+n", CMD.duplicateSlide],
  ["alt+shift+ctrl+n", CMD.duplicateSlide],
  ["alt+cmd+backspace", CMD.deleteSlide],
  ["alt+ctrl+backspace", CMD.deleteSlide],
  ["cmd+arrowup", CMD.moveSlideUp],
  ["ctrl+arrowup", CMD.moveSlideUp],
  ["cmd+arrowdown", CMD.moveSlideDown],
  ["ctrl+arrowdown", CMD.moveSlideDown],
] as const;

/** The palette category (an identity, labelled through the shell). */
const CATEGORY = "Slide";

/** What Open a PowerPoint deck asks the picker for: the importer's types. */
export const PPTX_ACCEPT = [".pptx", ".ppsx", ".potx", PPTX_MIME];

export interface SlideCommandDeps {
  /** The deck's slides and the active one; null on a host without the
   *  page doors, where only the file verbs are contributed. */
  store: SlidesStore | null;
  model: DeckModel;
  /** The typed commands are live (`host.objects` routes to them). */
  objectModel: boolean;
  /** The Shapes panel's id, where it is contributed (Insert ▸ Shapes…). */
  shapesPanel?: string;
  /** The importer's path. */
  openDeck(name: string, bytes: Uint8Array): Promise<ImportReport | null>;
  /** The exporter's path; null when there is no deck to write. */
  exportDeck(): Promise<{
    bytes: Uint8Array;
    fileName: string;
    diagnostics: string[];
  } | null>;
  /** The deck holds the `slideDeck` document context: the Normal-view
   *  keys are bound, scoped to it. */
  scopedKeys?: boolean;
  /** This editor is the application of decks (slide ADR 730). */
  application?: boolean;
  /** Raise the Comments panel (New comment from the palette or the menu). */
  openComments?: () => void;
}

/** Register the commands; one Disposable drops them all, and `ids` names
 *  the ones this host got (the menu offers only those). */
export function contributeSlideCommands(
  host: BundleHost,
  deps: SlideCommandDeps,
): Disposable & { ids: ReadonlySet<string> } {
  const handles: Disposable[] = [];
  const ids = new Set<string>();
  /** Each registered command's `when`, for its keys. */
  const whens = new Map<string, (state: unknown) => boolean>();
  const command = (c: Parameters<BundleHost["contribute"]["command"]>[0]) => {
    ids.add(c.id);
    const w = c.when;
    whens.set(c.id, typeof w === "function" ? w : () => w === undefined);
    return host.contribute.command(c);
  };
  const log = (verb: string, why: string) =>
    host.log.info(`paged.slide ${verb}: ${why}`);

  /** Run `body`, logging (never throwing) what made it fail. */
  const guarded =
    (verb: string, body: () => Promise<void> | void) => async () => {
      try {
        await body();
      } catch (err) {
        host.log.warn(
          `paged.slide ${verb}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    };

  handles.push(
    command({
      id: CMD.importPptx,
      title: t(COMMANDS.importPptx),
      category: CATEGORY,
      handler: guarded("importPptx", async () => {
        if (!host.supports("shell.pickFile@1")) {
          log("importPptx", "this host has no file picker");
          return;
        }
        const [file] = await host.shell.pickFile({
          accept: PPTX_ACCEPT,
          multiple: false,
        });
        if (!file) return; // cancelled
        await deps.openDeck(file.name, file.bytes);
      }),
    }),
  );

  const store = deps.store;
  const deckOpen = () => store?.isDeck() ?? false;

  handles.push(
    command({
      id: CMD.exportPptx,
      title: t(COMMANDS.exportPptx),
      category: CATEGORY,
      // Without the page doors there is no synchronous view of the
      // document, so the command stays offered and its handler decides.
      ...(store ? { when: deckOpen } : {}),
      handler: guarded("exportPptx", async () => {
        if (!host.supports("shell.saveFile@1")) {
          log("exportPptx", "this host has no file saver");
          return;
        }
        // Null: not a deck; exportDeck has said why on the diagnostics.
        const out = await deps.exportDeck();
        if (!out) return;
        const saved = await host.shell.saveFile({
          suggestedName: out.fileName,
          bytes: out.bytes,
          mimeType: PPTX_MIME,
        });
        if (!saved) log("exportPptx", "the host did not save the file");
      }),
    }),
  );

  if (store && host.supports("viewport.revealText@2"))
    handles.push(
      command({
        id: CMD.editText,
        title: t(COMMANDS.editText),
        category: CATEGORY,
        when: () => deckOpen() && selectedTextFrame(host) !== null,
        handler: guarded("editText", async () => {
          if (!(await editSelectedText(host)))
            log("editText", "no placeholder or text box is selected");
        }),
      }),
    );

  if (store) {
    const active = (): Slide | null =>
      store.isDeck() ? store.activeSlide() : null;
    const position = () => {
      const slide = active();
      return slide
        ? { slide, index: slide.number - 1, count: store.list().length }
        : null;
    };
    /** The active slide, or null after logging why there is none. */
    const need = (verb: string): Slide | null => {
      if (!store.isDeck()) {
        log(verb, "the open document is not a slide deck");
        return null;
      }
      const slide = store.activeSlide();
      if (!slide) log(verb, "no slide is active");
      return slide;
    };
    /** The page order as the document has it now (the store re-reads it
     *  after a change, so it can trail an edit that just landed). */
    const order = async (of: BundleHost) =>
      (await of.document.collection<{ selfId: string }>("pages")).map(
        (p) => p.selfId,
      );
    /** Run a typed command on the active slide and go to the slide it made. */
    const typed = (verb: string, command: string, args: (s: Slide) => object) =>
      guarded(verb, async () => {
        const slide = need(verb);
        if (!slide) return;
        if (!deps.objectModel) {
          log(verb, "this host has no object model");
          return;
        }
        const stays = documentStays(host);
        const out = (await host.objects.invoke(command, args(slide))) as {
          slide?: string;
        } | null;
        if (!stays()) return;
        const made = out?.slide ? parseAddress(out.slide) : null;
        if (made && "id" in made) await goToSlide(host, made.id);
      });

    handles.push(
      command({
        id: CMD.newSlide,
        title: t(COMMANDS.newSlide),
        category: CATEGORY,
        when: () => active() !== null,
        // After the active slide, from its layout (the typed command's
        // default), as the Slides panel's button makes one.
        handler: typed("newSlide", NEW_SLIDE_COMMAND, (s) => ({
          after: s.pageId,
        })),
      }),
      command({
        id: CMD.duplicateSlide,
        title: t(COMMANDS.duplicateSlide),
        category: CATEGORY,
        when: () => active() !== null,
        handler: typed("duplicateSlide", DUPLICATE_SLIDE_COMMAND, (s) => ({
          slide: s.pageId,
        })),
      }),
      command({
        id: CMD.deleteSlide,
        title: t(COMMANDS.deleteSlide),
        category: CATEGORY,
        // The last slide stays: a deck of none is no document.
        when: () => (position()?.count ?? 0) > 1,
        handler: guarded("deleteSlide", async () => {
          const slide = need("deleteSlide");
          if (!slide) return;
          const here = hostHere(host);
          if ((await order(here)).length < 2) {
            log("deleteSlide", "the last slide cannot be deleted");
            return;
          }
          const slides = [slide.pageId];
          await edit(here, { op: "deleteSlides", args: { slides } });
        }),
      }),
    );

    // Previous / next slide: the viewport goes there (PageUp / PageDown).
    const step = (verb: string, by: -1 | 1) =>
      guarded(verb, async () => {
        const slide = need(verb);
        if (!slide) return;
        const target = store.list()[slide.number - 1 + by];
        if (!target) {
          log(
            verb,
            `slide ${slide.number} is the ${by < 0 ? "first" : "last"}`,
          );
          return;
        }
        await goToSlide(host, target.pageId);
      });
    handles.push(
      command({
        id: CMD.previousSlide,
        title: t(COMMANDS.previousSlide),
        category: CATEGORY,
        when: () => (position()?.index ?? 0) > 0,
        handler: step("previousSlide", -1),
      }),
      command({
        id: CMD.nextSlide,
        title: t(COMMANDS.nextSlide),
        category: CATEGORY,
        when: () => {
          const p = position();
          return p !== null && p.index < p.count - 1;
        },
        handler: step("nextSlide", 1),
      }),
    );
    handles.push(
      command({
        id: CMD.addComment,
        title: t(COMMANDS.addComment),
        category: CATEGORY,
        when: () => active() !== null,
        // The Comments panel's new-comment box is where the text is
        // written; a script adds one with the typed twin.
        handler: guarded("addComment", () => {
          if (!need("addComment")) return;
          if (deps.openComments) deps.openComments();
          else
            log(
              "addComment",
              "this host keeps no comments or cannot raise a panel",
            );
        }),
      }),
    );

    const move = (verb: string, by: -1 | 1) =>
      guarded(verb, async () => {
        const slide = need(verb);
        if (!slide) return;
        const here = hostHere(host);
        const stays = documentStays(host);
        const now = await order(here);
        const from = now.indexOf(slide.pageId);
        const to = from + by;
        if (from < 0 || to < 0 || to >= now.length) {
          log(verb, `slide ${slide.number} has no slide to pass`);
          return;
        }
        // The viewport follows the slide to its new place.
        const place = { slide: slide.pageId, path: "index", value: to + 1 };
        const moved = await deps.model.write([place], here);
        if (moved && stays() && host.supports("viewport.pages@1"))
          await host.viewport.goToPage(slide.pageId);
      });
    handles.push(
      command({
        id: CMD.moveSlideUp,
        title: t(COMMANDS.moveSlideUp),
        category: CATEGORY,
        when: () => (position()?.index ?? 0) > 0,
        handler: move("moveSlideUp", -1),
      }),
      command({
        id: CMD.moveSlideDown,
        title: t(COMMANDS.moveSlideDown),
        category: CATEGORY,
        when: () => {
          const p = position();
          return p !== null && p.index < p.count - 1;
        },
        handler: move("moveSlideDown", 1),
      }),
    );
    // Insert ▸ Shapes…: the Shapes panel, where a click inserts a preset
    // on the active slide (ADR 717).
    if (deps.shapesPanel && host.supports("shell.openPanel@1")) {
      const panel = deps.shapesPanel;
      handles.push(
        command({
          id: CMD.insertShapes,
          title: t(COMMANDS.insertShapes),
          category: CATEGORY,
          when: () => active() !== null,
          handler: guarded("insertShapes", () => host.shell.openPanel(panel)),
        }),
      );
    }
  }

  // The keys of the slide verbs this host got, offered where the command
  // is and no text caret is active.
  const caretActive = () =>
    host.supports("text.caret@1") && host.text.caret() !== null;
  for (const [key, command] of SLIDE_KEYBINDINGS) {
    const when = whens.get(command);
    if (!when) continue;
    handles.push(
      host.contribute.keybinding({
        key,
        command,
        when: (state) => !caretActive() && when(state),
      }),
    );
  }

  // The Normal-view keys, scoped to the deck's document context.
  if (deps.scopedKeys) {
    const caretActive = () =>
      host.supports("text.caret@1") && host.text.caret() !== null;
    const nothingSelected = () => {
      try {
        return host.selection.get().length === 0;
      } catch {
        return true;
      }
    };
    const application = deps.application === true;
    for (const k of SLIDE_NORMAL_VIEW_KEYS) {
      if ((k.application ?? application) !== application) continue;
      const when =
        k.command === HOST_DUPLICATE ? deckOpen : whens.get(k.command);
      if (!when) continue;
      handles.push(
        host.contribute.keybinding({
          key: k.key,
          command: k.command,
          scope: { editContext: DECK_CONTEXT },
          when: (state) =>
            (!k.noCaret || !caretActive()) &&
            (!k.noSelection || nothingSelected()) &&
            (!k.busy || caretActive() || !nothingSelected()) &&
            when(state),
        }),
      );
    }
  }

  return {
    ids,
    dispose() {
      for (const h of handles.splice(0)) h.dispose();
      ids.clear();
    },
  };
}
