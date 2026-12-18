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

// Target identity (Direct Layout plan §3; the brief's §02, "Engineering
// detail"): WHAT an edit, a preview or a panel is about, held as data so
// that an answer that arrives late can be checked against it before it
// applies. An object is `{docId, elementId}`; a text range is `{docId,
// storyId, start, end, revision}`, the revision being the document's at
// the moment the range was read (a later edit may have moved its
// offsets).
//
// The rule: never apply a draft, a preview or an async answer to whatever
// happens to be selected when it arrives. Ask for it FOR a target
// (`requestFor`), and apply the answer only while that target is still
// the current one; otherwise drop it (the caller then says "Review
// selection" or "Target removed").

import type { ElementId } from "@paged-media/client";

/** An object of a document: a frame, a shape, a group, a page item. */
export interface ObjectIdentity {
  readonly kind: "object";
  readonly docId: string;
  readonly elementId: ElementId;
}

/** A range of a story, as it was at `revision`. */
export interface RangeIdentity {
  readonly kind: "range";
  readonly docId: string;
  readonly storyId: string;
  readonly start: number;
  readonly end: number;
  /** The document revision the offsets were read at. */
  readonly revision: number;
}

export type TargetIdentity = ObjectIdentity | RangeIdentity;

export function objectTarget(
  docId: string,
  elementId: ElementId,
): ObjectIdentity {
  return { kind: "object", docId, elementId };
}

export function rangeTarget(
  docId: string,
  storyId: string,
  start: number,
  end: number,
  revision: number,
): RangeIdentity {
  return {
    kind: "range",
    docId,
    storyId,
    start: Math.min(start, end),
    end: Math.max(start, end),
    revision,
  };
}

/** The ADR 131 address of an element (`textFrame:u1`): the form field
 *  drafts and the object model name targets by. */
export function elementAddress(id: ElementId): string {
  const raw = (id as { id: unknown }).id;
  return `${id.kind}:${typeof raw === "string" ? raw : JSON.stringify(raw)}`;
}

/** One string per target: equal keys, equal targets. */
export function targetKey(target: TargetIdentity): string {
  return target.kind === "object"
    ? `${target.docId}|${elementAddress(target.elementId)}`
    : `${target.docId}|story:${target.storyId}@${target.start}..${target.end}#${target.revision}`;
}

/** The same target: the same document and object, or the same document,
 *  story, offsets and revision. */
export function sameTarget(
  a: TargetIdentity | null | undefined,
  b: TargetIdentity | null | undefined,
): boolean {
  if (!a || !b) return false;
  return targetKey(a) === targetKey(b);
}

/** A request made for a target. Its answer applies only while `current()`
 *  still names the same target: a late answer for a target the user has
 *  left (another object selected, the lock released, the document
 *  replaced, the range edited) is dropped, never applied to what is
 *  current now. */
export interface TargetRequest {
  readonly target: TargetIdentity;
  /** The target is still the current one. */
  applies(): boolean;
  /** Wait for `answer`; apply it when it arrives for a target that is
   *  still current. Resolves true when it was applied, false when it was
   *  dropped (superseded, or the request failed). */
  settle<T>(answer: Promise<T>, apply: (value: T) => void): Promise<boolean>;
}

export function requestFor(
  target: TargetIdentity,
  current: () => TargetIdentity | null,
): TargetRequest {
  const applies = () => sameTarget(current(), target);
  return {
    target,
    applies,
    settle: (answer, apply) =>
      answer.then(
        (value) => {
          if (!applies()) return false;
          apply(value);
          return true;
        },
        () => false,
      ),
  };
}
