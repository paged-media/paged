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

// File ▸ New document… (editor ADR 1220; UX audit F-04; the UX strategy's
// §6.5). Purpose presets first (Print, Digital, Structured), every field
// at once beside them (Custom is any change), and a miniature of the page
// with its bleed, margins and columns that follows each change. Create
// remembers the setup, makes its unit the editor's (ADR 245) and runs the
// one New path (`paged.file.new` with the setup: the replace question,
// then the blank document and its setup as one undo step). A field that
// cannot be created says why beside it, and Create waits (UXI-FBK-001).
// Facing pages are a switch (engine ADR 1307): the engine lays the pages
// out as facing spreads, and the miniature shows the spread.

import { useEffect, useState } from "react";

import { isRecord } from "../lib/stored-settings";
import {
  createEmitter,
  scoped,
  useScoped,
  type EditorScope,
} from "../state/editor-scope";
import {
  defaultSetup,
  paperFamilyOf,
  readStoredSetup,
  type NewDocumentSetup,
  type PaperFamily,
} from "../state/new-document-presets";
import { bindStoredSetting, storedSetting } from "../state/stored-setting";

import { Deferred } from "./ContainedError";
import { lazyPart, useWarm } from "./lazy-part";

/** The setting the dialog remembers its last setup under (ADR 247). */
export const NEW_DOCUMENT_KEY = "paged.newDocument.v1";

/** The last setup, read field by field against the locale's default
 *  (`readStoredSetup`). */
export const NEW_DOCUMENT_SETTING = storedSetting<Record<string, unknown>>(
  NEW_DOCUMENT_KEY,
  {},
  isRecord,
);

// Settings ▸ Stored choices lists it; a reset forgets it, and the next New
// document starts from the locale's paper.
bindStoredSetting(NEW_DOCUMENT_SETTING);

type DialogAction = "open" | "close";
const DIALOG = scoped("newDocumentDialog", () => createEmitter<DialogAction>());

/** Open (or close) `scope`'s New document dialog. */
export function notifyNewDocumentDialog(
  scope: EditorScope,
  action: DialogAction = "open",
): void {
  scope.get(DIALOG).emit(action);
}

/** The reader's paper family, from the browser's locale. */
export function readerPaper(): PaperFamily {
  return paperFamilyOf(globalThis.navigator?.language);
}

/** The setup the dialog opens with: the remembered one, else the
 *  locale's default (ADR 247: a stored value is read field by field). */
export function initialSetup(
  scope: EditorScope,
  family: PaperFamily = readerPaper(),
): NewDocumentSetup {
  const fallback = defaultSetup(family);
  return (
    readStoredSetup(NEW_DOCUMENT_SETTING.peek(scope), fallback) ?? fallback
  );
}

/** Whether a setup that can be created is remembered. */
export function hasRememberedSetup(scope: EditorScope): boolean {
  return (
    readStoredSetup(
      NEW_DOCUMENT_SETTING.peek(scope),
      defaultSetup(readerPaper()),
    ) !== null
  );
}

/** Remember the setup (quota or a refused storage: remembering is a
 *  convenience only). */
export function remember(scope: EditorScope, setup: NewDocumentSetup): void {
  NEW_DOCUMENT_SETTING.write(
    scope,
    setup as unknown as Record<string, unknown>,
  );
}

const loadForm = () => import("./NewDocumentForm");
const NewDocumentForm = lazyPart(loadForm);

export function NewDocumentDialog() {
  const dialog = useScoped(DIALOG);
  const [open, setOpen] = useState(false);
  // Each opening starts from the remembered setup: a form of its own.
  const [opening, setOpening] = useState(0);
  useEffect(
    () =>
      dialog.subscribe((action) => {
        if (action === "open") setOpening((n) => n + 1);
        setOpen(action === "open");
      }),
    [dialog],
  );
  useWarm(loadForm);
  if (!open) return null;
  const close = () => setOpen(false);
  return (
    <Deferred onFailed={close}>
      <NewDocumentForm key={opening} onClose={close} />
    </Deferred>
  );
}
