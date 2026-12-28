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

// What the open documents are called (editor ADR 1250): the file's name, as
// the document chip and the browser tab say it. Two open documents of one
// name are told apart by a number, the one opened first keeping the bare
// name; the number follows the order they were opened in, so moving a tab
// renames nothing.

import { t, useStrings, type Strings } from "@paged-media/strings";
import { useSyncExternalStore } from "react";

import { HEADER } from "../../chrome/messages";
import { documentRecordOf } from "../document-context";
import { editorScopeOf, scoped, type EditorScope } from "../editor-scope";
import { documentSessionsOf, type DocumentSession } from "./sessions";

/** A document's own name: its file's, the one that is loading, else
 *  "Untitled". */
export function documentNameOf(scope: EditorScope, strings: Strings): string {
  const record = documentRecordOf(scope);
  if (record.handle() === null && record.loading())
    return record.loading()!.name || strings.t(HEADER.untitled);
  return record.sourceName() || strings.t(HEADER.untitled);
}

/** A file's type at the end of a name: the source names of opened pictures
 *  keep theirs. Only known types, so "Report v1.2" stays whole. */
const FILE_TYPE =
  /\.(paged|idml|idms|indd|pdf|docx?|xlsx?|pptx?|csv|svg|png|jpe?g|gif|webp|bmp|tiff?|psd|psb)$/i;

/** The title a document's files are named after (a save, an export), with
 *  no file type: its own name, else its file's, else "Untitled document",
 *  as the document chip says it. */
export function documentTitleOf(
  documentName: string | null | undefined,
  sourceName: string | null | undefined,
): string {
  const bare = (name: string | null | undefined) =>
    (name ?? "").replace(FILE_TYPE, "").trim();
  return bare(documentName) || bare(sourceName) || t(HEADER.untitled);
}

/** Names that tell the documents apart, by session key. */
export function distinctNames(
  sessions: readonly Pick<DocumentSession, "key" | "opened">[],
  nameOf: (key: string) => string,
): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  const taken = new Set(sessions.map((s) => nameOf(s.key)));
  const seen = new Set<string>();
  for (const { key } of [...sessions].sort((a, b) => a.opened - b.opened)) {
    const name = nameOf(key);
    let shown = name;
    // A number that is another document's whole name is not free.
    for (let n = 2; seen.has(shown) || (n > 2 && taken.has(shown)); n++)
      shown = `${name} (${n})`;
    seen.add(shown);
    out.set(key, shown);
  }
  return out;
}

/** The open documents' names now, by session key. */
export function documentNames(
  editor: EditorScope,
  strings: Strings,
): ReadonlyMap<string, string> {
  const { open } = documentSessionsOf(editorScopeOf(editor)).snapshot();
  const own = new Map(
    open.map((s) => [s.key, documentNameOf(s.scope, strings)]),
  );
  return distinctNames(open, (key) => own.get(key)!);
}

/** Hears the documents that open and go, and every change of a name. */
const CHANGES = scoped("documentNameChanges", (editor) => {
  const listeners = new Set<() => void>();
  const followed = new Map<string, () => void>();
  let version = 0;
  let off: (() => void) | null = null;
  const tell = () => {
    version += 1;
    for (const l of [...listeners]) l();
  };
  const follow = () => {
    const { open } = documentSessionsOf(editor).snapshot();
    const keys = new Set(open.map((s) => s.key));
    for (const [key, stop] of followed)
      if (!keys.has(key)) {
        stop();
        followed.delete(key);
      }
    for (const s of open)
      if (!followed.has(s.key))
        followed.set(s.key, documentRecordOf(s.scope).subscribe(tell));
    tell();
  };
  return {
    version: () => version,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) {
        off = documentSessionsOf(editor).subscribe(follow);
        follow();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        off?.();
        off = null;
        for (const stop of followed.values()) stop();
        followed.clear();
      };
    },
  };
});

/** Hear every change of which documents are open, which is on screen and
 *  what they are called. Returns the unsubscribe. */
export function onDocumentNames(
  editor: EditorScope,
  listener: () => void,
): () => void {
  return editorScopeOf(editor).get(CHANGES).subscribe(listener);
}

/** The open documents' names, by session key, drawn again when one opens,
 *  goes or is renamed (Save a copy as…, a load that names its file). */
export function useDocumentNames(
  editor: EditorScope,
): ReadonlyMap<string, string> {
  const strings = useStrings();
  const names = useSyncExternalStore(
    editor.get(CHANGES).subscribe,
    () => JSON.stringify([...documentNames(editor, strings)]),
    () => "[]",
  );
  return new Map(JSON.parse(names) as [string, string][]);
}
