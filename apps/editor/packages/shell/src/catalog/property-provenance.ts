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
// it; `useResetProperty` takes a local value off (Direct Layout 11.21).
//
// THE READ is the engine's batched provenance read (protocol 91, engine
// ADR 1389): per object-model address, the X-Ray facts of the asked paths,
// each naming the path that writes it, and for a mixed range each run's
// facts. The fields of one panel ask in the same commit; their questions
// are gathered and go as ONE request (every address, the union of its
// paths), and the answers are kept per document state, so a panel of
// twenty fields reads once per selection and change.
//
// THE LOCK is not a provenance fact: who holds an object locked (an item,
// its group, its layer, the session's role) is X-Ray's lock facts, read
// with the overview explanation for a single target only, and shared like
// the facts.
//
// THE RESET is `clearProperty {address, path}` on each address whose value
// is local, as ONE write (one undo step): the override goes, and later
// changes of the style reach the text again. It never writes a copy of the
// inherited value.
//
// THE REVEAL shows where an inherited value is defined (the style's
// definition, Direct Layout ch32 "Inherited") without applying it: the
// field offers "Show Feature title", and the editor's source door
// (`setSourceReveal`, the app's: the style options panel) decides where it
// leads. Without a door the field offers nothing.

import { useEffect, useState, useSyncExternalStore } from "react";

import type {
  CanvasClient,
  ContentSelection,
  ElementId,
  Explanation,
  LockReason,
  Mutation,
  PropertyFact,
  PropertyProvenance as ProvenanceAnswer,
  StyleRef,
  ValueSource,
} from "@paged-media/client";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import { useOptionalCanvasClient } from "../state/canvas-client-context";
import { useContentSelection } from "../state/content-selection-context";
import {
  createValueStore,
  documentScoped,
  useEditorScope,
  useScoped,
  type EditorScope,
  type ValueStore,
} from "../state/editor-scope";
import { applicationOf } from "../state/documents/document-kind";
import { mutateReported } from "../state/mutate-reported";
import { useSelection } from "../state/selection-context";
import { useObjectModel } from "./object-model";
import type { FieldState } from "./property-field-model";

export const PROVENANCE = defineMessages("shell.provenance", {
  documentDefault: "Document default",
  lockedItem: "This object",
  lockedGroup: "Its group",
  lockedLayer: "Layer {name}",
  lockedRole: "Your role, {role}",
  lockedMaster: "Master {name}",
  resetAction: "take off the local value",
});

/** A value's standing: where it comes from, and who holds it locked. */
export interface PropertyProvenance {
  /** Null: the standing is not known (no fact for the path, or the
   *  targets disagree about it). */
  standing:
    | { kind: "inherited"; source: string; style?: StyleRef }
    | { kind: "local"; inherited: unknown; source?: string }
    | null;
  /** Who holds the object locked (said as the owner); null: not locked. */
  lockedBy: string | null;
  /** The document revision the facts are of. */
  revision: number;
  /** The document they are of (null from an answer that does not say). */
  docId?: string | null;
  /** The path a reset clears: the one the engine says writes the value
   *  (`PropertyFact.path`); absent where no path writes it. */
  clearPath?: string;
  /** The addresses whose value is local: what a reset clears. */
  localAt?: readonly string[];
  /** Shows the definition an inherited value comes from (its style),
   *  applying nothing; absent where the editor has no door to it. */
  reveal?: () => void;
}

// ------------------------------------------------------------ the reveal

/** What shows a source's definition: true when it did. */
export type SourceRevealDoor = (source: StyleRef) => boolean;

const SOURCE_REVEAL = documentScoped(
  "sourceReveal",
  (): ValueStore<SourceRevealDoor | null> =>
    createValueStore<SourceRevealDoor | null>(null),
);

/** Give `scope`'s fields a door to the definitions their values come from
 *  (the app's: a style's options); returns the removal. */
export function setSourceReveal(
  scope: EditorScope,
  door: SourceRevealDoor,
): () => void {
  const store = scope.get(SOURCE_REVEAL);
  store.set(door);
  return () => {
    if (store.get() === door) store.set(null);
  };
}

/** The editor's source door, read as a view (null: none). */
function useSourceReveal(): SourceRevealDoor | null {
  const store = useScoped(SOURCE_REVEAL);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** `provenance` with the reveal of its inherited style, when the editor
 *  has a door. */
function withReveal(
  provenance: PropertyProvenance | null,
  door: SourceRevealDoor | null,
): PropertyProvenance | null {
  const style =
    provenance?.standing?.kind === "inherited"
      ? provenance.standing.style
      : undefined;
  if (!provenance || !door || !style) return provenance;
  return { ...provenance, reveal: () => void door(style) };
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
    // Engine ADR 1393 — an item of a master is held by the master.
    case "master":
      return strings.t(PROVENANCE.lockedMaster, { name: reason.name });
  }
}

/** Who an explanation says holds the object locked; null: nobody. */
export function lockOwnerOf(
  explanation: Pick<Explanation, "lock">,
  strings: Strings,
): string | null {
  if (!explanation.lock.locked) return null;
  const reason = explanation.lock.reasons[0];
  return reason ? lockOwner(reason, strings) : strings.t(PROVENANCE.lockedItem);
}

type Standing = PropertyProvenance["standing"];

/** The standing of one fact: from a style or the default is inherited; set
 *  on the run, the paragraph or the item is local, over what it shadows. */
function standingOf(fact: PropertyFact, strings: Strings): Standing {
  const own = sourceName(fact.source, strings);
  if (own !== null)
    return fact.source.kind === "style"
      ? { kind: "inherited", source: own, style: fact.source.style }
      : { kind: "inherited", source: own };
  const under = fact.shadowed[0];
  if (!under) return { kind: "local", inherited: undefined };
  const from = sourceName(under.source, strings);
  return {
    kind: "local",
    inherited: under.value,
    ...(from !== null ? { source: from } : {}),
  };
}

const same = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** One standing for several: kept where they all say the same thing; a
 *  local one keeps the inherited value only where they all shadow the
 *  same. Null as soon as two differ in kind or source. */
function agree(standings: readonly Standing[]): Standing {
  const first = standings[0];
  if (!first) return null;
  for (const s of standings) {
    if (s === null || s.kind !== first.kind) return null;
    if (s.kind === "inherited" && first.kind === "inherited") {
      if (s.source !== first.source) return null;
    }
  }
  if (first.kind === "inherited") return first;
  const locals = standings as readonly Extract<Standing, { kind: "local" }>[];
  const inherited = locals.every((l) => same(l.inherited, first.inherited))
    ? first.inherited
    : undefined;
  const source = locals.every((l) => l.source === first.source)
    ? first.source
    : undefined;
  return {
    kind: "local",
    inherited,
    ...(source !== undefined ? { source } : {}),
  };
}

/** The fact that answers `path` in a list of facts: the one whose writing
 *  path it is (or, from an engine that names none, X-Ray's own name). */
function factFor(
  facts: readonly PropertyFact[],
  path: string,
): PropertyFact | null {
  return facts.find((f) => f.path === path || f.property === path) ?? null;
}

/** What one address's answer says about `path`: its standing, and whether
 *  the value is local there (a mixed range: on any of its runs). */
function answerFor(
  item: ProvenanceAnswer,
  path: string,
  strings: Strings,
): { standing: Standing; local: boolean; clearPath: string | null } | null {
  if (!item.found) return null;
  if (item.mixed && item.runs.length > 0) {
    const facts = item.runs.map((r) => factFor(r.properties, path));
    if (facts.some((f) => f === null)) return null;
    const standings = (facts as PropertyFact[]).map((f) =>
      standingOf(f, strings),
    );
    return {
      standing: agree(standings),
      local: standings.some((s) => s?.kind === "local"),
      clearPath: (facts[0] as PropertyFact).path ?? null,
    };
  }
  const fact = factFor(item.facts, path);
  if (!fact) return null;
  const standing = standingOf(fact, strings);
  return {
    standing,
    local: standing?.kind === "local",
    clearPath: fact.path ?? null,
  };
}

/** What a provenance answer says about `path` over its addresses (one
 *  item per address, in any order); null when it says nothing. */
export function provenanceOf(
  answers: {
    items: readonly ProvenanceAnswer[];
    docId?: string | null;
    revision: number;
  },
  path: string,
  strings: Strings,
  lockedBy: string | null = null,
): PropertyProvenance | null {
  const each = answers.items.map((item) => ({
    address: item.address,
    answer: answerFor(item, path, strings),
  }));
  const known = each.length > 0 && each.every((e) => e.answer !== null);
  const standing = known ? agree(each.map((e) => e.answer!.standing)) : null;
  if (standing === null && lockedBy === null) return null;
  const clearPath = known ? each[0]!.answer!.clearPath : null;
  const localAt = known
    ? each.filter((e) => e.answer!.local).map((e) => e.address)
    : [];
  return {
    standing,
    lockedBy,
    revision: answers.revision,
    docId: answers.docId ?? null,
    ...(clearPath !== null ? { clearPath } : {}),
    ...(localAt.length > 0 ? { localAt } : {}),
  };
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
    ? {
        state: "inherited",
        value: state.value,
        source: s.source,
        ...(provenance.reveal ? { reveal: provenance.reveal } : {}),
      }
    : {
        state: "local",
        value: state.value,
        inherited: s.inherited,
        ...(s.source !== undefined ? { source: s.source } : {}),
      };
}

/** The write that takes a local value off: `clearProperty` on each
 *  address, as one batch when there are several (one undo step either
 *  way). Null with nothing to clear. */
export function clearPropertyMutation(
  addresses: readonly string[],
  path: string,
): Mutation | null {
  const ops = addresses.map(
    (address) => ({ op: "clearProperty", args: { address, path } }) as Mutation,
  );
  if (ops.length === 0) return null;
  return ops.length === 1
    ? ops[0]!
    : ({ op: "batch", args: { ops } } as Mutation);
}

// ------------------------------------------------------------ the read

/** One editor's reads, per document state: the answer per address and
 *  path, the lock per target, and the questions not yet sent. */
interface Reader {
  generation: number;
  answers: Map<string, Promise<ProvenanceAnswerOf | null>>;
  locks: Map<string, Promise<string | null>>;
  pending: Map<string, Set<string>>;
  waiting: Map<string, Array<(a: ProvenanceAnswerOf | null) => void>>;
  scheduled: boolean;
}

/** One address's answer with the revision it holds for. */
interface ProvenanceAnswerOf {
  item: ProvenanceAnswer;
  docId: string | null;
  revision: number;
}

/** The reads of each editor, keyed by its engine client. */
const readers = new WeakMap<CanvasClient, Reader>();

function readerOf(client: CanvasClient, generation: number): Reader {
  let r = readers.get(client);
  if (!r || r.generation !== generation) {
    r = {
      generation,
      answers: new Map(),
      locks: new Map(),
      pending: new Map(),
      waiting: new Map(),
      scheduled: false,
    };
    readers.set(client, r);
  }
  return r;
}

/** Send the gathered questions as one request. */
function flush(client: CanvasClient, reader: Reader): void {
  reader.scheduled = false;
  const pending = reader.pending;
  const waiting = reader.waiting;
  reader.pending = new Map();
  reader.waiting = new Map();
  if (pending.size === 0) return;
  const addresses = [...pending.keys()];
  const settle = (answer: (address: string) => ProvenanceAnswerOf | null) => {
    for (const [key, resolvers] of waiting) {
      const address = key.slice(0, key.lastIndexOf("|"));
      for (const resolve of resolvers) resolve(answer(address));
    }
  };
  client
    .provenance({
      items: addresses.map((address) => ({
        address,
        paths: [...pending.get(address)!],
      })),
    })
    .then(
      (report) =>
        settle((address) => {
          const item = report.items.find((i) => i.address === address);
          return item
            ? {
                item,
                docId: report.docId ?? null,
                revision: report.revision,
              }
            : null;
        }),
      () => settle(() => null),
    );
}

/** `path` on `address`, gathered with every other question asked in the
 *  same turn and answered from the one request. */
function readProvenance(
  client: CanvasClient,
  reader: Reader,
  address: string,
  path: string,
): Promise<ProvenanceAnswerOf | null> {
  const key = `${address}|${path}`;
  const hit = reader.answers.get(key);
  if (hit) return hit;
  const read = new Promise<ProvenanceAnswerOf | null>((resolve) => {
    let paths = reader.pending.get(address);
    if (!paths) reader.pending.set(address, (paths = new Set()));
    paths.add(path);
    const list = reader.waiting.get(key) ?? [];
    list.push(resolve);
    reader.waiting.set(key, list);
    if (!reader.scheduled) {
      reader.scheduled = true;
      queueMicrotask(() => flush(client, reader));
    }
  });
  reader.answers.set(key, read);
  return read;
}

type LockTarget =
  | { key: string; item: ElementId; selection: ContentSelection }
  | { key: string; item: ElementId; selection?: undefined };

/** The one target a lock is read for, or null (none, or several). */
function lockTargetOf(
  scope: "element" | "content",
  content: ContentSelection | null,
  elements: readonly ElementId[],
): LockTarget | null {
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

/** Who holds the target locked, from X-Ray's overview; shared per target
 *  and document state. */
function readLock(
  client: CanvasClient,
  reader: Reader,
  target: LockTarget,
  strings: Strings,
): Promise<string | null> {
  const hit = reader.locks.get(target.key);
  if (hit) return hit;
  const options = target.selection
    ? { aspect: "overview" as const, selection: target.selection }
    : { aspect: "overview" as const };
  const read = client
    .explain(target.item, options)
    .then((e) => lockOwnerOf(e, strings))
    .catch(() => null);
  reader.locks.set(target.key, read);
  return read;
}

/** Document changes seen per object model: a new count is a new document
 *  state, so the kept answers are read again. */
const generations = new WeakMap<object, { count: number }>();

/**
 * The standing of `path`'s value on the field's targets (`addresses`, the
 * object-model addresses the field reads and writes), and who holds a
 * single target locked; null when there is no target, the engine says
 * nothing about the path, the targets disagree, or `enabled` is false.
 */
export function usePropertyProvenance(
  path: string,
  options: {
    addresses: readonly string[];
    scope?: "element" | "content";
    enabled?: boolean;
    /** Read who holds the selection locked (default true); false for a
     *  field over explicit targets, which are not the selection. */
    lock?: boolean;
  },
): PropertyProvenance | null {
  const scope = options.scope ?? "element";
  const enabled = options.enabled !== false;
  const client = useOptionalCanvasClient();
  const model = useObjectModel();
  const strings = useStrings();
  const door = useSourceReveal();
  // An application (editor ADR 1265) has no object styles, so an object's
  // own value is not a departure from one.
  const application = applicationOf(useEditorScope()) !== null;
  const styled = scope === "content" || !application;
  const { elementSelection } = useSelection();
  const { contentSelection } = useContentSelection();
  const addressesJson = enabled ? JSON.stringify(options.addresses) : "[]";
  const lockTarget =
    enabled && options.lock !== false
      ? lockTargetOf(scope, contentSelection, elementSelection)
      : null;
  // The lock target as text: a new selection object naming the same
  // target is no new read.
  const lockJson = lockTarget ? JSON.stringify(lockTarget) : null;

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

  // The last answer, with the targets and path it answers: another
  // target's or path's answer is no answer; the same one's stays shown
  // while a document change is read again.
  const readable =
    client !== null &&
    typeof (client as Partial<CanvasClient>).provenance === "function";
  const readKey =
    addressesJson === "[]" || !readable
      ? null
      : `${addressesJson}|${lockJson ?? ""}|${path}`;
  const [answer, setAnswer] = useState<{
    key: string;
    provenance: PropertyProvenance | null;
  } | null>(null);
  useEffect(() => {
    if (readKey === null || !client) return;
    const addresses = JSON.parse(addressesJson) as string[];
    const target = lockJson ? (JSON.parse(lockJson) as LockTarget) : null;
    let cancelled = false;
    const generation = model ? (generations.get(model)?.count ?? 0) : tick;
    const reader = readerOf(client, generation);
    void Promise.all([
      Promise.all(
        addresses.map((a) => readProvenance(client, reader, a, path)),
      ),
      target ? readLock(client, reader, target, strings) : null,
    ]).then(([answers, lockedBy]) => {
      if (cancelled) return;
      const items = answers.filter((a) => a !== null);
      const first = items[0];
      setAnswer({
        key: readKey,
        provenance:
          items.length === addresses.length && first
            ? provenanceOf(
                {
                  items: items.map((a) => a.item),
                  docId: first.docId,
                  revision: Math.max(...items.map((a) => a.revision)),
                },
                path,
                strings,
                lockedBy,
              )
            : null,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [client, readKey, addressesJson, lockJson, path, tick, strings, model]);
  if (answer === null || answer.key !== readKey) return null;
  const { provenance } = answer;
  return withReveal(
    provenance && !styled ? { ...provenance, standing: null } : provenance,
    door,
  );
}

/**
 * The reset of a local value (Direct Layout 11.21): `clearProperty` on
 * each address where `provenance` says the value is local, one undo step,
 * a refusal said through the editor's operation feedback. Null when there
 * is nothing to reset (no local value, no path that writes it, no engine).
 */
export function useResetProperty(
  provenance: PropertyProvenance | null,
): (() => Promise<boolean>) | null {
  const client = useOptionalCanvasClient();
  const strings = useStrings();
  const clearPath = provenance?.clearPath;
  const localAt = provenance?.localAt ?? [];
  if (
    !client ||
    !clearPath ||
    provenance?.standing?.kind !== "local" ||
    localAt.length === 0
  )
    return null;
  const mutation = clearPropertyMutation(localAt, clearPath);
  if (!mutation) return null;
  return async () => {
    const reply = await mutateReported(client, mutation, {
      action: strings.t(PROVENANCE.resetAction),
    });
    return reply !== null && reply.kind !== "mutationFailed";
  };
}
