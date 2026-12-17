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

// Where a field's value comes from (Direct Layout §3, "Field semantics"):
// inherited from a style or the document's default, a local override of an
// inherited value, or locked by an owner. `withProvenance` lifts a field's
// plain `value` into the state that says so; `usePropertyProvenance` reads
// what the engine knows today.
//
// THE SEAM. Today the only read that knows a value's standing is the
// engine's X-Ray explanation (`client.explain`, engine ADR 1309): one
// object, or one text selection, at a time, every aspect at once. So the
// hook answers for a single target only (several targets answer null: the
// field shows its value, or Mixed, without a standing), shares one
// explanation per target between the fields that ask in the same document
// state, and maps the explanation's facts onto object-model paths through
// `EXPLAIN_PROPERTY`. The engine's batched provenance read (provenance in
// the object-model reads, by object path, with mixed ranges per run) will
// replace `readExplanation` and the table: `PropertyProvenance` and
// `withProvenance` are the contract the fields keep.

import { useEffect, useState } from "react";

import type {
  CanvasClient,
  ContentSelection,
  ElementId,
  Explanation,
  LockReason,
  PropertyFact,
  ValueSource,
} from "@paged-media/client";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import { useOptionalCanvasClient } from "../state/canvas-client-context";
import { useContentSelection } from "../state/content-selection-context";
import { useSelection } from "../state/selection-context";
import { useObjectModel } from "./object-model";
import type { FieldState } from "./property-field-model";

export const PROVENANCE = defineMessages("shell.provenance", {
  documentDefault: "Document default",
  lockedItem: "This object",
  lockedGroup: "Its group",
  lockedLayer: "Layer {name}",
  lockedRole: "Your role, {role}",
});

/** The explanation's fact for an object-model path: the text properties
 *  (per run, from the style cascade) and an item's appearance. */
export const EXPLAIN_PROPERTY: Readonly<
  Record<
    string,
    { readonly facts: "text" | "appearance"; readonly property: string }
  >
> = {
  characterFontFamily: { facts: "text", property: "font" },
  characterFontStyle: { facts: "text", property: "fontStyle" },
  characterFontSize: { facts: "text", property: "pointSize" },
  characterLeading: { facts: "text", property: "leading" },
  characterTracking: { facts: "text", property: "tracking" },
  characterBaselineShift: { facts: "text", property: "baselineShift" },
  characterCase: { facts: "text", property: "capitalization" },
  characterFillColor: { facts: "text", property: "fillColor" },
  paragraphLeftIndent: { facts: "text", property: "leftIndent" },
  paragraphRightIndent: { facts: "text", property: "rightIndent" },
  paragraphSpaceBefore: { facts: "text", property: "spaceBefore" },
  paragraphSpaceAfter: { facts: "text", property: "spaceAfter" },
  paragraphHyphenation: { facts: "text", property: "hyphenation" },
  paragraphHyphenationZone: { facts: "text", property: "hyphenationZone" },
  paragraphComposer: { facts: "text", property: "composer" },
  frameFillColor: { facts: "appearance", property: "fillColor" },
  frameStrokeColor: { facts: "appearance", property: "strokeColor" },
  frameStrokeWeight: { facts: "appearance", property: "strokeWeight" },
};

/** A value's standing: where it comes from, and who holds it locked. */
export interface PropertyProvenance {
  /** Null: the standing is not known (no fact for the path). */
  standing:
    | { kind: "inherited"; source: string }
    | { kind: "local"; inherited: unknown; source?: string }
    | null;
  /** Who holds the object locked (said as the owner); null: not locked. */
  lockedBy: string | null;
  /** The document revision the facts are of. */
  revision: number;
}

/** A source's name as the user reads it. */
function sourceName(source: ValueSource, strings: Strings): string | null {
  switch (source.kind) {
    case "style":
      return source.style.name;
    case "default":
      return strings.t(PROVENANCE.documentDefault);
    default:
      return null;
  }
}

/** The owner a lock names. */
function lockOwner(reason: LockReason, strings: Strings): string {
  switch (reason.kind) {
    case "item":
      return strings.t(PROVENANCE.lockedItem);
    case "container":
      return strings.t(PROVENANCE.lockedGroup);
    case "layer":
      return strings.t(PROVENANCE.lockedLayer, { name: reason.name });
    case "role":
      return strings.t(PROVENANCE.lockedRole, { role: reason.role });
  }
}

/** The standing of one fact: from a style or the default is inherited; set
 *  on the run, the paragraph or the item is local, over what it shadows. */
function standingOf(
  fact: PropertyFact,
  strings: Strings,
): PropertyProvenance["standing"] {
  const own = sourceName(fact.source, strings);
  if (own !== null) return { kind: "inherited", source: own };
  const under = fact.shadowed[0];
  if (!under) return { kind: "local", inherited: undefined };
  const from = sourceName(under.source, strings);
  return {
    kind: "local",
    inherited: under.value,
    ...(from !== null ? { source: from } : {}),
  };
}

/** What an explanation says about `path`; null when it says nothing. */
export function provenanceOf(
  explanation: Explanation,
  path: string,
  strings: Strings,
): PropertyProvenance | null {
  const reason = explanation.lock.locked ? explanation.lock.reasons[0] : null;
  const lockedBy = explanation.lock.locked
    ? reason
      ? lockOwner(reason, strings)
      : strings.t(PROVENANCE.lockedItem)
    : null;
  const where = EXPLAIN_PROPERTY[path];
  const facts =
    where?.facts === "text"
      ? (explanation.text?.properties ?? [])
      : where?.facts === "appearance"
        ? explanation.appearance
        : [];
  const fact = where ? facts.find((f) => f.property === where.property) : null;
  // A text selection whose runs differ has no one standing.
  const mixedText = where?.facts === "text" && explanation.text?.mixed === true;
  const standing = fact && !mixedText ? standingOf(fact, strings) : null;
  if (standing === null && lockedBy === null) return null;
  return { standing, lockedBy, revision: explanation.revision };
}

/** A field's state with its value's standing: a plain `value` becomes
 *  locked (a lock wins: it says why the field cannot edit), inherited or
 *  local. Every other state, and a value without provenance, stays. */
export function withProvenance(
  state: FieldState,
  provenance: PropertyProvenance | null,
): FieldState {
  if (state.state !== "value" || provenance === null) return state;
  if (provenance.lockedBy !== null)
    return { state: "locked", value: state.value, owner: provenance.lockedBy };
  const s = provenance.standing;
  if (s === null) return state;
  return s.kind === "inherited"
    ? { state: "inherited", value: state.value, source: s.source }
    : {
        state: "local",
        value: state.value,
        inherited: s.inherited,
        ...(s.source !== undefined ? { source: s.source } : {}),
      };
}

// ------------------------------------------------------------ the read

type Target =
  | { key: string; item: ElementId; selection: ContentSelection }
  | { key: string; item: ElementId; selection?: undefined };

/** The one target a standing is read for, or null (none, or several). */
function targetOf(
  scope: "element" | "content",
  content: ContentSelection | null,
  elements: readonly ElementId[],
): Target | null {
  if (scope === "content") {
    if (!content || content.cell) return null;
    return {
      key: `text:${content.storyId}@${content.start}..${content.end}`,
      item: {
        kind: "storyRange",
        id: { story_id: content.storyId, start: 0, end: 0 },
      } as ElementId,
      selection: content,
    };
  }
  if (elements.length !== 1) return null;
  const item = elements[0]!;
  return { key: `item:${item.kind}:${JSON.stringify(item.id)}`, item };
}

/** One explanation per target and document state, shared by the fields
 *  that ask: a panel of twenty fields reads once. */
const shared = new WeakMap<
  CanvasClient,
  { generation: number; reads: Map<string, Promise<Explanation | null>> }
>();

/** THE SEAM's read (see the head comment): replaced by the batched
 *  provenance read when the engine has it. */
function readExplanation(
  client: CanvasClient,
  target: Target,
  generation: number,
): Promise<Explanation | null> {
  let cache = shared.get(client);
  if (!cache || cache.generation !== generation) {
    cache = { generation, reads: new Map() };
    shared.set(client, cache);
  }
  const hit = cache.reads.get(target.key);
  if (hit) return hit;
  const read = (
    target.selection
      ? client.explain(target.item, { selection: target.selection })
      : client.explain(target.item)
  ).catch(() => null);
  cache.reads.set(target.key, read);
  return read;
}

/** Document changes seen per object model: a new count is a new document
 *  state, so the shared explanations are read again. */
const generations = new WeakMap<object, { count: number }>();

/**
 * The standing of `path`'s value on the field's one target (the selected
 * object, or the text selection for `scope: "content"`); null when there
 * is no single target, the engine says nothing about the path, or
 * `enabled` is false.
 */
export function usePropertyProvenance(
  path: string,
  options: { scope?: "element" | "content"; enabled?: boolean } = {},
): PropertyProvenance | null {
  const scope = options.scope ?? "element";
  const enabled = options.enabled !== false;
  const client = useOptionalCanvasClient();
  const model = useObjectModel();
  const strings = useStrings();
  const { elementSelection } = useSelection();
  const { contentSelection } = useContentSelection();
  const target = enabled
    ? targetOf(scope, contentSelection, elementSelection)
    : null;
  // The target as text: a new selection object naming the same target is
  // no new read.
  const targetJson = target ? JSON.stringify(target) : null;

  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!model) return;
    let generation = generations.get(model);
    if (!generation) {
      generation = { count: 0 };
      generations.set(model, generation);
    }
    const counter = generation;
    const d = model.objects.onDidChange(() => {
      counter.count += 1;
      setTick((n) => n + 1);
    });
    return () => d.dispose();
  }, [model]);

  // The last answer, with the target and path it answers: another
  // target's or path's answer is no answer; the same one's stays shown
  // while a document change is read again.
  const readKey =
    targetJson === null || !client ? null : `${targetJson}|${path}`;
  const [answer, setAnswer] = useState<{
    key: string;
    provenance: PropertyProvenance | null;
  } | null>(null);
  useEffect(() => {
    if (readKey === null || targetJson === null || !client) return;
    const target = JSON.parse(targetJson) as Target;
    let cancelled = false;
    const generation = model ? (generations.get(model)?.count ?? 0) : tick;
    void readExplanation(client, target, generation).then((explanation) => {
      if (!cancelled)
        setAnswer({
          key: readKey,
          provenance: explanation
            ? provenanceOf(explanation, path, strings)
            : null,
        });
    });
    return () => {
      cancelled = true;
    };
  }, [client, readKey, targetJson, path, tick, strings, model]);
  const provenance =
    answer !== null && answer.key === readKey ? answer.provenance : null;
  return provenance;
}
