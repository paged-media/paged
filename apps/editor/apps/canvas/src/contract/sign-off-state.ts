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

// The sign-off waiting for its answer, if any: what the dialog shows and the
// sign-off (`sign-off.ts`) waits on. It is all the editor's start needs of a
// sign-off; the signing and the dialog's form load when one is asked for.

import type { ComponentType } from "react";
import type { PublicationBackend } from "@paged-media/plugin-sdk";
import {
  documentScoped,
  type EditorScope,
  type PagedEditor,
} from "@paged-media/shell";

/** What the person answers. `release` is null where there is no library. */
export interface SignOffAnswer {
  by: string;
  note: string;
  release: string | null;
}

/** A sign-off waiting for its answer, as the dialog renders it. */
export interface PendingSignOff {
  readonly id: number;
  /** What asks it. */
  readonly Form: ComponentType<{ pending: PendingSignOff }>;
  /** The plug-in that asks, or null when the person does. */
  readonly requester: string | null;
  readonly note: string;
  /** The release's suggested name; null: the editor keeps no library. */
  readonly release: string | null;
  /** The contract asks for a second person; who has signed these pages,
   *  as they are now. */
  readonly secondPerson: boolean;
  readonly signedBy: readonly string[];
  /** Who signed the pages as they were before a change: those signatures
   *  no longer count, and each must be given again (engine ADR 1388). */
  readonly retired: readonly string[];
  /** The document's revision the signature is for. */
  readonly revision: number;
  /** Errors the contract says nothing about: shown, they do not block. */
  readonly otherErrors: readonly string[];
  answer(answer: SignOffAnswer | null): void;
}

export interface SignOffState {
  seq: number;
  surfaces: number;
  /** A sign-off is under way: from the first check to its last step. */
  busy: boolean;
  pending: PendingSignOff | null;
  readonly listeners: Set<() => void>;
}

export const SIGN_OFF = documentScoped("signOff", (): SignOffState => ({
  seq: 0,
  surfaces: 0,
  busy: false,
  pending: null,
  listeners: new Set(),
}));

export const signOffChanged = (st: SignOffState): void => {
  for (const l of [...st.listeners]) l();
};

export function subscribeSignOff(
  scope: EditorScope,
  listener: () => void,
): () => void {
  const { listeners } = scope.get(SIGN_OFF);
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function pendingSignOff(scope: EditorScope): PendingSignOff | null {
  return scope.get(SIGN_OFF).pending;
}

/** The dialog mounts itself here; one that goes away declines. */
export function attachSignOffSurface(scope: EditorScope): () => void {
  const st = scope.get(SIGN_OFF);
  st.surfaces += 1;
  return () => {
    st.surfaces -= 1;
    if (st.surfaces === 0) st.pending?.answer(null);
  };
}

/** A release's name as the repository takes it: no spaces. */
export function releaseName(text: string): string {
  return text.trim().replace(/\s+/g, "-");
}

/** The editor's half of `host.publication` (extensions ADR 1114). */
export function editorPublication(
  getEditor: () => PagedEditor | null | undefined,
): PublicationBackend {
  return {
    async signOff(request, requester) {
      const paged = getEditor();
      if (!paged?.client) throw new Error("no document is open");
      const { askSignOff } = await import("./sign-off");
      return askSignOff(paged, request, requester.name);
    },
  };
}
