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

// Switching between the open documents (editor ADR 1250): Window ▸
// Documents names each of them, the one on screen checked, under Next
// document and Previous document, which go round in the order of the tabs
// (Cmd/Ctrl+F6, with Shift backwards; a browser keeps Ctrl+Tab for its own
// tabs). Each document is a command too, so search finds it ("Show
// Spring brochure.paged").
//
// Registered while the document row is mounted and the profile allows
// several documents; an editor that holds one has none of these.

import { t } from "@paged-media/strings";
import { useEffect } from "react";

import { placed } from "../../chrome/menu/placement";
import {
  documentSessionsOf,
  type DocumentSessions,
} from "../../state/documents/sessions";
import type { EditorScope } from "../../state/editor-scope";
import { useRegistries } from "../../state/registries-context";
import { DL } from "./messages";

export const NEXT_DOCUMENT_COMMAND = "paged.document.next";
export const PREVIOUS_DOCUMENT_COMMAND = "paged.document.previous";
/** The prefix of a document's own command: `paged.document.show.<key>`. */
export const SHOW_DOCUMENT_PREFIX = "paged.document.show.";

const several = (sessions: DocumentSessions) =>
  sessions.snapshot().open.length > 1;

/** Show the document `by` places on from the one on screen, round and
 *  round. */
export function stepDocument(
  sessions: DocumentSessions,
  by: 1 | -1,
): Promise<boolean> {
  const { open, active } = sessions.snapshot();
  const at = open.findIndex((s) => s.key === active.key);
  const next = open[(at + by + open.length) % open.length];
  return next ? sessions.activate(next.key) : Promise.resolve(false);
}

/** A menu label holds no "/" (the path separator). */
const asLabel = (name: string) => name.replaceAll("/", "∕");

export function useDocumentCommands(
  editor: EditorScope,
  /** May several documents be open? */
  enabled: boolean,
  /** The open documents' names, in the order of their tabs. */
  names: readonly (readonly [key: string, name: string])[],
): void {
  const registries = useRegistries();
  useEffect(() => {
    if (!enabled) return;
    const sessions = documentSessionsOf(editor);
    const disposables = [
      ...(
        [
          [NEXT_DOCUMENT_COMMAND, DL.nextDocument, 1],
          [PREVIOUS_DOCUMENT_COMMAND, DL.previousDocument, -1],
        ] as const
      ).flatMap(([id, title, by]) => [
        registries.commands.register({
          id,
          title: t(title),
          category: "Window",
          when: () => several(sessions),
          handler: () => stepDocument(sessions, by),
        }),
        registries.menus.register(
          placed(id, { when: () => several(sessions) }),
        ),
      ]),
      ...(
        [
          ["cmd+f6", NEXT_DOCUMENT_COMMAND],
          ["ctrl+f6", NEXT_DOCUMENT_COMMAND],
          ["cmd+shift+f6", PREVIOUS_DOCUMENT_COMMAND],
          ["ctrl+shift+f6", PREVIOUS_DOCUMENT_COMMAND],
        ] as const
      ).map(([key, command]) =>
        registries.keybindings.register({
          key,
          command,
          when: () => several(sessions),
        }),
      ),
    ];
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries, editor, enabled]);

  const signature = JSON.stringify(enabled && names.length > 1 ? names : []);
  useEffect(() => {
    const sessions = documentSessionsOf(editor);
    const rows = JSON.parse(signature) as [string, string][];
    const disposables = rows.flatMap(([key, name], i) => {
      const command = `${SHOW_DOCUMENT_PREFIX}${key}`;
      return [
        registries.commands.register({
          id: command,
          title: t(DL.showDocument, { name }),
          category: "Window",
          handler: () => sessions.activate(key),
        }),
        registries.menus.register({
          command,
          route: "window",
          path: "Window/Documents",
          label: asLabel(name),
          order: 10 + i / 1000,
          group: "Open documents",
          groupLabel: "Open documents",
          checked: () => sessions.snapshot().active.key === key,
        }),
      ];
    });
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries, editor, signature]);
}
