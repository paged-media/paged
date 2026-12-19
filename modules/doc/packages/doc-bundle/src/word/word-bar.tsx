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

// Doc ADR 613, amendment (Direct Layout 09.60) — the Word bar's Save and
// Return groups inside a Word document. Save says where edited Word content
// goes: the publication keeps it, and "Export Word file…" writes it into the
// original .docx through the save-back splice (doc ADR 602), so only the
// edited paragraphs change. Return leaves a placed Word document for the
// layout; a Word document opened as the whole document has no layout to
// return to, and the control says so.

import type {
  BundleHost,
  ControlContribution,
  ControlGroupContribution,
  ControlProps,
} from "@paged-media/plugin-api";
import { subscribeOf, useLive } from "@paged-media/react-live";
import { t, useStrings } from "@paged-media/strings";
import type { CSSProperties } from "react";

import { WORD_BAR } from "../messages.js";

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export interface WordBarDeps {
  /** The Word document with the edits written back (the exporter's
   *  bytes), or null when there is none to write. */
  saveDocx?(): Promise<{ bytes: Uint8Array; fileName: string } | null>;
}

/** Whether the Word document is the whole document (the document context,
 *  Open mode), which the bar reads to say Return has nowhere to go. */
export interface WordBarStore {
  get(): { documentContext: boolean };
  set(on: boolean): void;
  subscribe(listener: () => void): () => void;
}

export function createWordBarStore(): WordBarStore {
  let state = { documentContext: false };
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(on) {
      if (on === state.documentContext) return;
      state = { documentContext: on };
      for (const l of [...listeners]) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The Save and Return groups and their controls. */
export function wordBarContributions(
  host: BundleHost,
  store: WordBarStore,
  deps: WordBarDeps,
  editContext: string,
): { groups: ControlGroupContribution[]; controls: ControlContribution[] } {
  const canExport = () =>
    deps.saveDocx !== undefined && host.supports("shell.saveFile@1");
  const exportWord = async () => {
    const out = await deps.saveDocx?.().catch(() => null);
    const written = out
      ? await host.shell
          .saveFile({
            suggestedName: out.fileName,
            bytes: out.bytes,
            mimeType: DOCX_MIME,
          })
          .catch(() => false)
      : false;
    if (!written)
      host.notify({
        action: t(WORD_BAR.exportWord),
        outcome: "recoverable-failure",
        reason: t(WORD_BAR.exportFailed),
        documentChanged: false,
      });
  };

  function Save(_props: ControlProps) {
    const strings = useStrings();
    return (
      <button
        type="button"
        data-word-bar="save"
        title={strings.t(WORD_BAR.saveRoute)}
        disabled={!canExport()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void exportWord()}
        style={button}
      >
        {strings.t(WORD_BAR.exportWord)}
      </button>
    );
  }

  function Return(_props: ControlProps) {
    const strings = useStrings();
    const open = useLive(store, subscribeOf).get().documentContext;
    const can = !open && host.supports("shell.exitEditContext@1");
    return (
      <button
        type="button"
        data-word-bar="return"
        title={strings.t(open ? WORD_BAR.returnOpen : WORD_BAR.returnTitle)}
        disabled={!can}
        onClick={() => void host.shell.exitEditContext({ commit: true })}
        style={button}
      >
        {strings.t(WORD_BAR.layout)}
      </button>
    );
  }

  const SAVE = "media.paged.doc.bar.save";
  const RETURN = "media.paged.doc.bar.return";
  return {
    groups: [
      {
        id: SAVE,
        label: t(WORD_BAR.save),
        contexts: [editContext],
        order: 800,
        priority: 30,
      },
      {
        id: RETURN,
        label: t(WORD_BAR.returnLabel),
        contexts: [editContext],
        order: 900,
        priority: 95,
        collapse: "never",
      },
    ],
    controls: [
      {
        id: `${SAVE}.export`,
        label: t(WORD_BAR.save),
        contexts: [editContext],
        group: SAVE,
        type: "custom",
        render: Save,
        minWidth: 130,
      },
      {
        id: `${RETURN}.layout`,
        label: t(WORD_BAR.returnLabel),
        contexts: [editContext],
        group: RETURN,
        type: "custom",
        render: Return,
        minWidth: 64,
      },
    ],
  };
}

/** Register the Save and Return groups (probed: a host without controls
 *  keeps the rest of the Word chrome). Hand back the switch the document
 *  context flips, and the teardown. */
export function contributeWordBar(
  host: BundleHost,
  deps: WordBarDeps,
  editContext: string,
): { setDocumentContext(on: boolean): void; dispose(): void } {
  const store = createWordBarStore();
  if (!host.supports("contribute.control@1"))
    return { setDocumentContext: store.set, dispose() {} };
  const { groups, controls } = wordBarContributions(
    host,
    store,
    deps,
    editContext,
  );
  const handles = [
    ...groups.map((g) => host.contribute.controlGroup(g)),
    ...controls.map((c) => host.contribute.control(c)),
  ];
  return {
    setDocumentContext: store.set,
    dispose() {
      for (const h of handles) h.dispose();
    },
  };
}

const button: CSSProperties = {
  height: "var(--bar-control-h, 32px)",
  minWidth: "var(--bar-control-h, 32px)",
  padding: "0 10px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  font: "inherit",
  fontSize: 14,
  cursor: "pointer",
  whiteSpace: "nowrap",
};
