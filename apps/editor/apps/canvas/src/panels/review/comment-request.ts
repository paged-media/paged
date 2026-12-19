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

// Direct Layout MN-3 — "Comment on text" and "Comment on page" open the
// Comments panel on their target with the new comment's field focused. A
// store in the editor's scope, like the comment focus (shell
// state/comment-focus.ts): the writer is a command, the reader the panel.
//
// The target the command named holds while the selection it was named
// under does: the panel uses it only as long as the element and content
// selections are the very ones the command saw, so a later click
// elsewhere is commented on as the panel always did.

import { documentScoped, type EditorScope } from "@paged-media/shell";

import type { NewTarget } from "./comments-model";

interface Pending {
  target: NonNullable<NewTarget>;
  elements: unknown;
  content: unknown;
}

const REQUEST = documentScoped("commentRequest", () => ({
  pending: null as Pending | null,
  /** Bumped by every request: the panel focuses its field on a change. */
  seq: 0,
  listeners: new Set<() => void>(),
}));

/** Ask the Comments panel to take a new comment on `target`, named while
 *  `elements` and `content` were the selections. */
export function requestComment(
  scope: EditorScope,
  target: NonNullable<NewTarget>,
  at: { elements: unknown; content: unknown },
): void {
  const s = scope.get(REQUEST);
  s.pending = { target, elements: at.elements, content: at.content };
  s.seq += 1;
  for (const l of [...s.listeners]) l();
}

/** The requested target while the selections are still the ones it was
 *  named under; null otherwise. */
export function requestedCommentTarget(
  scope: EditorScope,
  elements: unknown,
  content: unknown,
): NonNullable<NewTarget> | null {
  const p = scope.get(REQUEST).pending;
  return p && p.elements === elements && p.content === content
    ? p.target
    : null;
}

/** The request counter (a `useSyncExternalStore` snapshot). */
export function commentRequestSeq(scope: EditorScope): number {
  return scope.get(REQUEST).seq;
}

/** Drop the requested target (the comment was added). */
export function clearCommentRequest(scope: EditorScope): void {
  scope.get(REQUEST).pending = null;
}

export function subscribeCommentRequest(
  scope: EditorScope,
  listener: () => void,
): () => void {
  const { listeners } = scope.get(REQUEST);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
