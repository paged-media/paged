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

// The questions an application's own files ask (editor ADR 1266), per
// editor: what the file is called and in which format, where the browser
// has no save picker to ask it with; whether a format may leave something
// out; and what a new document is to be (ADR 1268). `KindSaveDialog` renders
// them, one at a time.

import type {
  DocumentFormat,
  NewDocumentAnswers,
  NewDocumentForm,
} from "@paged-media/plugin-api";

import { createEmitter, scoped, type EditorScope } from "./editor-scope";
import type { WritableFileHandle } from "./open-file-handle";

export type KindSavePurpose = "save" | "save-as" | "copy";

export interface NameRequest {
  readonly question: "name";
  readonly purpose: KindSavePurpose;
  /** The file's name without its extension. */
  readonly baseName: string;
  readonly formats: readonly DocumentFormat[];
  readonly format: DocumentFormat;
}

/** Where the document goes, and in which format. */
export interface KindDestination {
  readonly format: DocumentFormat;
  readonly fileName: string;
  /** The file chosen; absent: a download. */
  readonly handle?: WritableFileHandle;
}

export interface LossRequest {
  readonly question: "losses";
  readonly fileName: string;
  readonly format: DocumentFormat;
  readonly losses: readonly string[];
}

export type LossAnswer = "write" | "other-format" | "cancel";

export interface NewRequest {
  readonly question: "new";
  /** The kind that asks. */
  readonly kindId: string;
  readonly form: NewDocumentForm;
}

interface Pending<Q, A> {
  readonly id: number;
  readonly request: Q;
  answer(answer: A): void;
}

export type PendingKindQuestion =
  | Pending<NameRequest, KindDestination | null>
  | Pending<LossRequest, LossAnswer>
  | Pending<NewRequest, NewDocumentAnswers | null>;

const QUESTIONS = scoped("kindSaveQuestions", () => ({
  seq: 0,
  queue: [] as PendingKindQuestion[],
  changed: createEmitter<void>(),
}));

function ask<Q extends NameRequest | LossRequest | NewRequest, A>(
  scope: EditorScope,
  request: Q,
): Promise<A> {
  const state = scope.get(QUESTIONS);
  return new Promise<A>((resolve) => {
    const id = ++state.seq;
    const pending: Pending<Q, A> = {
      id,
      request,
      answer(answer) {
        const at = state.queue.findIndex((p) => p.id === id);
        if (at === -1) return;
        state.queue.splice(at, 1);
        resolve(answer);
        state.changed.emit();
      },
    };
    state.queue.push(pending as unknown as PendingKindQuestion);
    state.changed.emit();
  });
}

/** Ask what the file is called; null: called off. */
export const askKindName = (
  scope: EditorScope,
  request: Omit<NameRequest, "question">,
) =>
  ask<NameRequest, KindDestination | null>(scope, {
    question: "name",
    ...request,
  });

/** Ask whether `losses` may be left out of the file. */
export const askKindLosses = (
  scope: EditorScope,
  request: Omit<LossRequest, "question">,
) => ask<LossRequest, LossAnswer>(scope, { question: "losses", ...request });

/** Ask what the new document is to be; null: called off. */
export const askKindNew = (
  scope: EditorScope,
  request: Omit<NewRequest, "question">,
) =>
  ask<NewRequest, NewDocumentAnswers | null>(scope, {
    question: "new",
    ...request,
  });

export const kindQuestions = (scope: EditorScope) => {
  const state = scope.get(QUESTIONS);
  return {
    subscribe: (listener: () => void) => state.changed.subscribe(listener),
    current: (): PendingKindQuestion | null => state.queue[0] ?? null,
  };
};
