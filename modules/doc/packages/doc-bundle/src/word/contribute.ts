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

// Word inside paged (doc ADR 608): the editing chrome a Word document gets
// in the `wordDocument` context — the Home control-bar group, the
// shortcuts, the status items — and the document context that makes the
// same context apply to a Word document opened as the whole document
// (Open mode), where there is no frame to enter. Open mode and Insert mode
// share the context, so they share every contribution here.

import type { BundleHost } from "@paged-media/plugin-api";
import { documentStays, IS_MAC, perDocument } from "@paged-media/helpers";
import { t } from "@paged-media/strings";

import { documentHere } from "../document-here.js";
import { WORD } from "../messages.js";
import type { WordModel } from "../model.js";
import {
  HEADER_BAR,
  runWordCommand,
  WORD_COMMAND,
  WORD_CONTEXT,
  WORD_HOST_KEYS,
  WORD_KEYS,
  type WordCommandName,
  type WordCommandState,
} from "./commands.js";
import { setTextColor } from "./colors.js";
import { makeHomeGroups } from "./home-group.js";
import {
  makePageStatus,
  makeWordsStatus,
  makeZoomStatus,
} from "./status-items.js";
import { makeControlPanel } from "../panels/control-panel.js";
import { makeReferencesPanel } from "../panels/references-panel.js";
import {
  applyControlAction,
  visitControl,
  controlAtCaret,
  createControlStore,
} from "./controls.js";
import { createReferencesRequest } from "../panels/references-request.js";
import { referencesActions } from "./references.js";
import {
  CONTROL_PANEL,
  REFERENCES_PANEL,
  resolveHeaderFooter,
} from "./structure.js";
import { contributeWordBar } from "./word-bar.js";
import { createWordStore, type WordStore } from "./word-state.js";
import {
  contributeReview,
  type ReviewArgs,
  type ReviewContribution,
  type ReviewResult,
} from "./review.js";

export interface WordDeps {
  model: WordModel;
  /** The stories that are the open Word document(s). */
  docStories(): Promise<string[]>;
  /** The editor is an application of Word files (doc ADR 633): the chrome is
   *  a word processor's, with no layout around it. */
  application?: boolean;
  /** Is the open document a Word document opened as the document (its
   *  standalone label)? Asked on every document open. */
  isWordDocument(): Promise<boolean>;
  /** The Word document with the edits written back, for the bar's
   *  "Export Word file…" (Direct Layout 09.60). */
  saveDocx?(): Promise<{ bytes: Uint8Array; fileName: string }>;
}

/** The command titles, by command name. */
const TITLES: Record<WordCommandName, () => string> = {
  bold: () => t(WORD.bold),
  italic: () => t(WORD.italic),
  underline: () => t(WORD.underline),
  strikethrough: () => t(WORD.strikethrough),
  subscript: () => t(WORD.subscript),
  superscript: () => t(WORD.superscript),
  allCaps: () => t(WORD.allCaps),
  smallCaps: () => t(WORD.smallCaps),
  clearCharacter: () => t(WORD.clearCharacter),
  growFont: () => t(WORD.growFont),
  shrinkFont: () => t(WORD.shrinkFont),
  alignLeft: () => t(WORD.alignLeft),
  alignCenter: () => t(WORD.center),
  alignRight: () => t(WORD.alignRight),
  justify: () => t(WORD.justify),
  spaceBefore: () => t(WORD.spaceBefore),
  increaseIndent: () => t(WORD.increaseIndent),
  decreaseIndent: () => t(WORD.decreaseIndent),
  heading1: () => t(WORD.heading, { level: 1 }),
  heading2: () => t(WORD.heading, { level: 2 }),
  heading3: () => t(WORD.heading, { level: 3 }),
  normal: () => t(WORD.normal),
  bullets: () => t(WORD.bullets),
  numbering: () => t(WORD.numbering),
  listLevelDown: () => t(WORD.listLevelDown),
  listLevelUp: () => t(WORD.listLevelUp),
  copyFormat: () => t(WORD.copyFormat),
  pasteFormat: () => t(WORD.pasteFormat),
  lineSpacing1: () => `${t(WORD.lineSpacing)}: ${t(WORD.single)}`,
  lineSpacing15: () => `${t(WORD.lineSpacing)}: ${t(WORD.oneAndHalf)}`,
  lineSpacing2: () => `${t(WORD.lineSpacing)}: ${t(WORD.double)}`,
  doubleUnderline: () => t(WORD.doubleUnderline),
  hidden: () => t(WORD.hidden),
  highlight: () => t(WORD.highlight),
  shading: () => t(WORD.shading),
  borderBottom: () => t(WORD.borderBottom),
  borderBox: () => t(WORD.borderBox),
  borderNone: () => t(WORD.borderNone),
  showHidden: () => t(WORD.showHidden),
  clearParagraph: () => t(WORD.clearParagraph),
  restartNumbering: () => t(WORD.restartNumbering),
  continueNumbering: () => t(WORD.continueNumbering),
  listOutline: () => `${t(WORD.multilevelList)}: 1. a. i.`,
  listLegal: () => `${t(WORD.multilevelList)}: 1. 1.1. 1.1.1.`,
  listBullets: () => `${t(WORD.multilevelList)}: • ◦ ▪`,
  styleUpdate: () => t(WORD.styleUpdate),
  styleModify: () => t(WORD.styleModify),
  styleNew: () => t(WORD.styleNew),
  applyStyles: () => t(WORD.applyStyles),
  pageBreak: () => t(WORD.pageBreak),
  sectionNextPage: () => t(WORD.sectionNextPage),
  sectionOddPage: () => t(WORD.sectionOddPage),
  sectionEvenPage: () => t(WORD.sectionEvenPage),
  sectionContinuous: () => t(WORD.sectionContinuous),
  footnote: () => t(WORD.footnote),
  endnote: () => t(WORD.endnote),
  updateFields: () => t(WORD.updateFields),
  toggleFieldCodes: () => t(WORD.toggleFieldCodes),
  insertToc: () => t(WORD.insertToc),
  updateToc: () => t(WORD.updateToc),
  insertPageNumber: () => t(WORD.insertPageNumber),
  insertPageCount: () => t(WORD.insertPageCount),
  insertDate: () => t(WORD.insertDate),
  editHeader: () => t(WORD.editHeader),
  editFooter: () => t(WORD.editFooter),
  closeHeaderFooter: () => t(WORD.closeHeaderFooter),
  differentFirstPage: () => t(WORD.differentFirstPage),
  differentOddEven: () => t(WORD.differentOddEven),
  linkToPrevious: () => t(WORD.linkToPrevious),
  crossReference: () => t(WORD.crossReference),
  field: () => t(WORD.field),
  bookmark: () => t(WORD.bookmark),
  indexEntry: () => t(WORD.indexEntry),
  pageSetup: () => t(WORD.pageSetup),
};

/** What `contributeWord` hands back: its teardown, the store (tests read
 *  it) and the document-context switch the importer calls after an open. */
export interface WordContribution {
  dispose(): void;
  store: WordStore;
  /** Hold (true) or drop (false) the document context. */
  setDocumentContext(on: boolean): void;
  /** Run a Word command by id (the typed twins of ADR 323 call this);
   *  false for an id that is not a Word command. */
  run(id: string): Promise<boolean>;
  /** Doc ADR 613 — the review chrome (Track Changes, comments). */
  review: ReviewContribution;
  /** Run a review command by id with its typed arguments; false for an id
   *  that is not one. */
  runReview(id: string, args?: ReviewArgs): Promise<ReviewResult | false>;
}

/**
 * Contribute the Word chrome. The `wordDocument` edit context must already
 * be registered (every door here borrows it). Each door is probed: a host
 * without one keeps the rest.
 */
export function contributeWord(
  host: BundleHost,
  deps: WordDeps,
): WordContribution {
  const disposers: Array<() => void> = [];
  // Counts the documents that came on screen: what was read from the one
  // before does not land. First, so that the listeners below are counted.
  let opened = 0;
  disposers.push(host.document.onDidOpen(() => opened++).dispose);
  const store = createWordStore(host);
  // Direct Layout 26.03 — what the References panel was asked to show.
  const refRequest = createReferencesRequest();
  const state: WordCommandState = {
    copied: null,
    highlight: null,
    shading: null,
    focusStyleBox: () => store.requestStyleBoxFocus(),
    openReferences: (type) => {
      if (!host.supports("shell.openPanel@1")) return false;
      const sel = host.text?.selection() ?? null;
      refRequest.request(
        type,
        type === "footnote" || type === "endnote"
          ? sel && { storyId: sel.storyId, start: sel.end, end: sel.end }
          : undefined,
      );
      host.shell.openPanel(REFERENCES_PANEL, { target: type });
      return true;
    },
  };
  const hasText = () => host.text?.selection() != null;
  // What formats the text takes its turn among the keys.
  const command = (name: WordCommandName) => {
    const here = documentHere(host);
    return host.text.inTurn(() => runWordCommand(here, name, state));
  };
  const run = (name: WordCommandName) =>
    command(name).catch((err: unknown) =>
      host.log.warn(`paged.doc: ${name} failed: ${String(err)}`),
    );

  for (const name of Object.keys(WORD_COMMAND) as WordCommandName[]) {
    disposers.push(
      host.contribute.command({
        id: WORD_COMMAND[name],
        title: TITLES[name](),
        category: "Word",
        handler: () => run(name),
      }).dispose,
    );
  }

  for (const k of WORD_KEYS) {
    if (k.on && (k.on === "mac") !== IS_MAC) continue;
    disposers.push(
      host.contribute.keybinding({
        key: k.key,
        command: k.command,
        scope: { editContext: WORD_CONTEXT },
        // A shortcut acts on text: with no text selected the key stays
        // the host's. Tab and Shift+Tab are a list level only in a list
        // paragraph, at its start or over a range (Word); elsewhere they
        // stay a tab and focus.
        when: k.list
          ? () => hasText() && isList(store) && store.get().tabIsListLevel
          : () => hasText(),
      }).dispose,
    );
  }
  // Find, Replace and Go To are the host's (editor ADR 303); inside a
  // Word document Word's keys reach them.
  for (const k of WORD_HOST_KEYS) {
    disposers.push(
      host.contribute.keybinding({
        key: k.key,
        command: k.command,
        scope: { editContext: WORD_CONTEXT },
      }).dispose,
    );
  }

  const inTurn = (task: () => Promise<unknown>) =>
    void host.text.inTurn(task).then(() => store.refreshFormat());
  const write = (
    path:
      "characterFontFamily" | "characterFontSize" | "characterHighlightColor",
    value:
      | { type: "text"; value: string }
      | { type: "length"; value: number }
      | { type: "colorRef"; value: string },
  ) => inTurn(() => host.text.format([{ path, value }]));
  const home = makeHomeGroups(
    store,
    {
      run: (name) => void run(name).then(() => store.refreshFormat()),
      applyParagraphStyle: (id) =>
        inTurn(() => host.text.applyStyle("paragraph", id)),
      setFontFamily: (family) =>
        write("characterFontFamily", { type: "text", value: family }),
      setFontSize: (size) =>
        write("characterFontSize", { type: "length", value: size }),
      setTextColor: (swatch) =>
        inTurn(() => setTextColor(host, store.get().swatches, swatch)),
      setHighlight: (swatch) => {
        if (swatch !== "Swatch/None") state.highlight = swatch;
        write("characterHighlightColor", {
          type: "colorRef",
          value: swatch,
        });
      },
      setShading: (swatch) => {
        state.shading = swatch;
        inTurn(() =>
          host.text.format([
            {
              path: "paragraphShadingOn",
              value: { type: "bool", value: true },
            },
            {
              path: "paragraphShadingColor",
              value: { type: "colorRef", value: swatch },
            },
            {
              path: "paragraphShadingTint",
              value: { type: "length", value: 100 },
            },
          ]),
        );
      },
    },
    deps.application,
  );
  for (const [order, { key, title, priority, Group }] of home.entries())
    disposers.push(
      host.contribute.controlBarGroup({
        id: `media.paged.doc.controlBar.${key}`,
        title,
        scope: { editContext: WORD_CONTEXT },
        order: (order + 1) * 10,
        priority,
        render: Group,
      }).dispose,
    );

  const items = [
    { id: "page", align: "start" as const, render: makePageStatus(store) },
    ...(deps.application
      ? [
          {
            id: "words",
            align: "start" as const,
            render: makeWordsStatus(store),
          },
        ]
      : []),
    { id: "zoom", align: "end" as const, render: makeZoomStatus(host) },
  ];
  for (const [order, item] of items.entries()) {
    disposers.push(
      host.contribute.statusItem({
        id: `media.paged.doc.status.${item.id}`,
        scope: { editContext: WORD_CONTEXT },
        align: item.align,
        order: (order + 1) * 10,
        render: item.render,
      }).dispose,
    );
  }

  // Doc ADR 614 — the content control at the caret, edited from a panel
  // the caret opens (the host has no anchored popover door).
  const controls = createControlStore();
  disposers.push(
    host.contribute.panel({
      id: CONTROL_PANEL,
      ...makeControlPanel(
        controls,
        async (at, action) => {
          const stays = documentStays(host);
          const ok = await applyControlAction(host, at, action);
          const now = await controlAtCaret(host);
          if (stays()) controls.set(now);
          return ok;
        },
        host.supports("viewport.revealText@1")
          ? (dir) => visitControl(documentHere(host), dir)
          : undefined,
      ),
    }).dispose,
  );
  if (host.supports("text.selection@1")) {
    const shownFor = perDocument(host, (): { id: string | null } => ({
      id: null,
    }));
    const readControl = () => {
      const mine = opened;
      void controlAtCaret(host).then((at) => {
        if (mine !== opened) return;
        controls.set(at);
        const id = at ? `${at.storyId}/${at.control.id}` : null;
        const last = shownFor.current;
        if (at && id !== last.id) host.shell.openPanel(CONTROL_PANEL);
        last.id = id;
      });
    };
    disposers.push(
      host.text.onDidChangeSelection(readControl).dispose,
      host.document.onDidOpen(() => {
        controls.set(null);
        readControl();
      }).dispose,
      () => shownFor.dispose(),
    );
  }

  // Doc ADR 612 — Word's References and Insert dialogs, as a panel.
  disposers.push(
    host.contribute.panel({
      id: REFERENCES_PANEL,
      ...makeReferencesPanel(
        referencesActions(host, deps.docStories),
        host.widgets,
        refRequest,
      ),
    }).dispose,
  );

  // Editor ADR 301 / contract C6 — a double-click in a page's header or
  // footer band edits its master's story in place.
  disposers.push(
    host.contribute.subContextProvider({
      editContext: WORD_CONTEXT,
      resolve: (hit) => resolveHeaderFooter(host, hit, HEADER_BAR),
    }).dispose,
  );

  // Doc ADR 613 — Word's Review: Track Changes, the markup views, the
  // changes and the comment threads (margin band, panel, status item).
  const review = contributeReview(host, {
    model: deps.model,
    docStories: deps.docStories,
    editContext: WORD_CONTEXT,
    application: deps.application,
  });
  disposers.push(() => review.dispose());

  // Keep the store current: the selection's format on every selection
  // change, the styles on every document change.
  if (host.supports("text.selection@1")) {
    disposers.push(
      host.text.onDidChangeSelection(() => {
        void store.refreshFormat();
      }).dispose,
    );
  }
  disposers.push(
    host.document.onDidChange(() => {
      void store.refreshFormat();
      void store.refreshDocument();
      void store.refreshPage();
      void store.refreshShowHidden();
    }).dispose,
  );
  if (host.supports("viewport.pages@1")) {
    disposers.push(
      host.viewport.onDidChangeActivePage(() => void store.refreshPage())
        .dispose,
    );
  }

  // Direct Layout 09.60 — the bar's Save and Return groups. An application
  // saves its file as every one does, and has no layout to return to.
  const bar = deps.application
    ? null
    : contributeWordBar(
        host,
        deps.saveDocx ? { saveDocx: deps.saveDocx } : {},
        WORD_CONTEXT,
      );
  if (bar) disposers.push(() => bar.dispose());

  // Once the typing pauses: a count reads the whole text.
  let counting: ReturnType<typeof setTimeout> | undefined;
  const countWords = (delay = 0) => {
    if (!deps.application) return;
    clearTimeout(counting);
    counting = setTimeout(() => {
      const mine = opened;
      void deps.docStories().then((stories) => {
        if (mine === opened) return store.refreshWords(stories);
      });
    }, delay);
  };
  disposers.push(host.document.onDidChange(() => countWords(400)).dispose, () =>
    clearTimeout(counting),
  );

  // The document context: a Word document opened as the document IS Word
  // content on every page. The importer holds it after an open; a document
  // opened later (a saved .paged of a Word document) is recognised by its
  // label. Each open is answered once, newest wins.
  let asked = 0;
  const setDocumentContext = (on: boolean) => {
    asked++;
    if (!host.supports("shell.documentContext@1")) return;
    host.shell.setDocumentContext(on ? WORD_CONTEXT : null);
    bar?.setDocumentContext(on);
    if (on) {
      refreshDocument();
      void review.store.refresh();
    }
  };
  const refreshDocument = () => {
    void store.refreshDocument();
    void store.refreshPage();
    void store.refreshShowHidden();
    countWords();
  };
  disposers.push(
    host.document.onDidOpen(() => {
      const mine = ++asked;
      const here = opened;
      store.forget();
      refRequest.setPin(null);
      // Swatches are named by the ids of the document they were picked in.
      state.highlight = null;
      state.shading = null;
      state.copied =
        state.copied?.filter((w) => w.value?.type !== "colorRef") ?? null;
      void deps.isWordDocument().then(async (word) => {
        if (mine !== asked) return;
        setDocumentContext(word);
        // A Word document placed in a layout has the same bar.
        if (!word && (await deps.docStories()).length > 0 && here === opened)
          refreshDocument();
      });
    }).dispose,
  );

  const byId = new Map(
    (Object.keys(WORD_COMMAND) as WordCommandName[]).map((n) => [
      WORD_COMMAND[n] as string,
      n,
    ]),
  );
  return {
    store,
    setDocumentContext,
    review,
    runReview: (id, args) => review.runId(id, args),
    async run(id) {
      const name = byId.get(id);
      if (!name) {
        const out = await review.runId(id);
        return out !== false;
      }
      await command(name);
      return true;
    },
    dispose() {
      for (const d of disposers) d();
    },
  };
}

function isList(store: WordStore): boolean {
  const list = store.get().format.paragraphListType;
  return list === "BulletList" || list === "NumberedList";
}
