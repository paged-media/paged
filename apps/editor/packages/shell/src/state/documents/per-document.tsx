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

// What the shell mounts around the open documents (editor ADR 1250):
//
// · `DocumentSessionsProvider` puts the document on screen in front of the
//   tree: its scope and its engine client. A switch changes both, and
//   nothing above them renders again.
// · `PerDocument` starts its children over for another document. What a
//   component keeps in its own state or a ref (a half-typed row, the last
//   answer of a check, a list's scroll) belongs to the document it was
//   drawn for, and a promise it still waits for lands in the instance that
//   is gone, never on the next document (R05, R07). The canvas element
//   is not inside one: the worker has its surface for good.
// · `OpenDocumentServices` mounts a service once for EVERY open document,
//   on screen or not: its save state follows it, its recovery copies are
//   written, and the page asks before it unloads while one is unsaved.

import { CanvasClientProvider } from "@paged-media/ui";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from "react";

import type { CanvasClient } from "@paged-media/client";

import { DocumentProvider } from "../document-context";
import {
  EditorScopeProvider,
  useEditorScope,
  useOwnEditorScope,
  type EditorScope,
} from "../editor-scope";
import { endDocumentRecovery } from "../recovery";
import {
  attachDocumentSessions,
  documentSessionsOf,
  useDocumentSessions,
} from "./sessions";

export function DocumentSessionsProvider({
  scope,
  client,
  multiple,
  children,
}: PropsWithChildren<{
  /** The editor's own scope. */
  scope: EditorScope;
  /** The editor's own engine client: the first document's. */
  client: CanvasClient;
  /** May several documents be open? */
  multiple: boolean;
}>) {
  // Before anything below reads a session; once more when a host hands the
  // shell another client.
  useState(() => attachDocumentSessions(scope, client, multiple));
  useLayoutEffect(() => {
    attachDocumentSessions(scope, client, multiple);
  }, [scope, client, multiple]);
  const { active } = useDocumentSessions(scope);
  // A document on the editor's own client is drawn with the one this shell
  // was handed.
  const own = active.client === documentSessionsOf(scope).root();
  return (
    <EditorScopeProvider scope={active.scope}>
      <CanvasClientProvider client={own ? client : active.client}>
        {children}
      </CanvasClientProvider>
    </EditorScopeProvider>
  );
}

/** Starts `children` over when another document comes on screen. */
export function PerDocument({ children }: PropsWithChildren) {
  const { active } = useDocumentSessions(useEditorScope());
  return <Fragment key={active.key}>{children}</Fragment>;
}

/** Mounts `children` once for each open document, in its scope. */
export function OpenDocumentServices({ children }: { children: ReactNode }) {
  const editor = useOwnEditorScope();
  const { open } = useDocumentSessions(editor);
  // A document that closed takes its recovery session along.
  useEffect(
    () =>
      documentSessionsOf(editor).ended.subscribe((session) => {
        void endDocumentRecovery(session.scope);
      }),
    [editor],
  );
  return open.map((session) => (
    <EditorScopeProvider key={session.key} scope={session.scope}>
      <CanvasClientProvider client={session.client}>
        <DocumentProvider headless>{children}</DocumentProvider>
      </CanvasClientProvider>
    </EditorScopeProvider>
  ));
}
