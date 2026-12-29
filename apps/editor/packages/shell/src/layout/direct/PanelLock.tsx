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

// Lock to this object (the brief's 07.03 and §03): a panel can be held on
// one object, whatever the canvas selects. "Keep panel open" (the pin)
// decides whether a panel stays; the lock decides what its edits affect.
// The two are independent.
//
// · The lock is a target identity, `{docId, elementId}` (state/target-
//   identity.ts), per panel, for this session. It belongs to its
//   document: a lock made in another document does not apply, and it is
//   never stored in a saved workspace (the brief: "Scope document-specific
//   selections and locks to the open file").
// · A locked panel's subtree sees a selection pinned to the target
//   (`SelectionPinned`, `PagedEditorSelection`): its fields read and write
//   that object, and a field's draft, keyed by its targets
//   (catalog/field-draft.ts), stays with it while the canvas selects
//   something else. The answers it asks for (the target's geometry, name
//   and page) are checked against the lock before they apply.
// · A strip at the top names the target ("Locked to Headline · Text frame
//   · Page 6"), offers Locate target and Follow selection. While a draft
//   for the target is unfinished and the canvas selects something else,
//   Follow selection waits: Apply or Discard first. When the object goes,
//   the strip names it ("Target removed: Headline"), keeps the draft and
//   offers to copy its value, and shows the page that held it; the
//   panel's own controls take no input until it follows the selection
//   again (Direct Layout §32, Removed target). It never edits another
//   object in its place, and a field being typed in when the object went
//   is put back without a commit, its text kept in the strip.
// · The tab shows a lock beside the panel's name; the group's ⋯ menu
//   offers "Lock to this object" (one object selected) and "Follow
//   selection".

import {
  onDocumentChange,
  type ElementGeometryItem,
  type ElementId,
  type ElementProperties,
} from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PropsWithChildren,
} from "react";

import { fieldDraftsOf, type FieldDraftStore } from "../../catalog/field-draft";
import { navigateToPages } from "../../cockpit/cockpit-navigation";
import { HOVER } from "../../chrome/messages";
import { DropdownMenuItem } from "../../components/ui/dropdown-menu";
import { Icon } from "../../icons";
import { useOptionalCanvasClient } from "../../state/canvas-client-context";
import { useOptionalDocument } from "../../state/document-context";
import {
  createValueStore,
  documentScoped,
  useEditorScope,
  useScoped,
  type EditorScope,
  type ValueStore,
} from "../../state/editor-scope";
import { PagedEditorSelection } from "../../state/paged-editor";
import { SelectionPinned, useSelection } from "../../state/selection-context";
import {
  elementAddress,
  objectTarget,
  requestFor,
  type ObjectIdentity,
} from "../../state/target-identity";

export const LOCK = defineMessages("shell.directLayout.lock", {
  lockToObject: "Lock to this object",
  followSelection: "Follow selection",
  lockedTo: "Locked to {target}",
  targetLine: "{kind} · Page {page}",
  editingTarget: "Editing target",
  locateTarget: "Locate target",
  targetRemoved: "Target removed: {target}",
  targetRemovedDetail:
    "{target} is no longer in the document. Your unfinished edit is kept.",
  targetRemovedIdle:
    "{target} is no longer in the document. Nothing here changes until you follow the selection.",
  showPage: "Show page {page}",
  copyValue: "Copy value",
  unfinishedEdit: "Unfinished edit",
  resolveFirst:
    "Apply this change to {target} or discard it before following {selection}.",
  discard: "Discard",
  applyTo: "Apply to {target}",
  theSelection: "the selection",
  objects: "{count, plural, one {# object} other {# objects}}",
});

// ── the lock store (per editor, this session) ─────────────────────────

export interface PanelLock {
  /** The document the lock was made in. */
  readonly docId: string;
  readonly elementId: ElementId;
  /** The object's name (its Layers name), once read; null: unnamed or
   *  not read yet, the panel names it by its type. */
  readonly name: string | null;
  /** Its page (1-based), once read. */
  readonly page: number | null;
}

type Locks = ReadonlyMap<string, PanelLock>;

const LOCKS = documentScoped("panelLocks", (): ValueStore<Locks> =>
  createValueStore<Locks>(new Map()),
);

/** What a mounted locked panel does on "Follow selection" (it may hold
 *  it back for an unfinished draft), by panel. */
const FOLLOW_DOORS = documentScoped(
  "panelLockFollow",
  () => new Map<string, () => void>(),
);

export interface PanelLocks {
  get(panelId: string): PanelLock | null;
  lock(panelId: string, lock: PanelLock): void;
  /** Change a lock's details; nothing when the panel is no longer locked
   *  to the same target. */
  refine(
    panelId: string,
    target: ObjectIdentity,
    details: Partial<PanelLock>,
  ): void;
  release(panelId: string): void;
  subscribe(listener: () => void): () => void;
}

export function panelLocksOf(scope: EditorScope): PanelLocks {
  const store = scope.get(LOCKS);
  const write = (fn: (next: Map<string, PanelLock>) => void) => {
    const next = new Map(store.get());
    fn(next);
    store.set(next);
  };
  return {
    get: (panelId) => store.get().get(panelId) ?? null,
    lock: (panelId, lock) => write((next) => next.set(panelId, lock)),
    refine(panelId, target, details) {
      const lock = store.get().get(panelId);
      if (!lock || !requestFor(target, () => lockTarget(lock)).applies())
        return;
      write((next) => next.set(panelId, { ...lock, ...details }));
    },
    release(panelId) {
      if (!store.get().has(panelId)) return;
      write((next) => next.delete(panelId));
    },
    subscribe: store.subscribe,
  };
}

/** The target a lock holds. */
export function lockTarget(lock: PanelLock): ObjectIdentity {
  return objectTarget(lock.docId, lock.elementId);
}

/** A lock applies in the document it was made in, and only there. */
export function lockApplies(lock: PanelLock | null, docId: string | null) {
  return lock !== null && docId !== null && lock.docId === docId;
}

/** The lock of `panelId` that applies in the open document, or null. */
export function usePanelLock(panelId: string): PanelLock | null {
  const store = useScoped(LOCKS);
  const locks = useSyncExternalStore(store.subscribe, store.get, store.get);
  const docId = useOptionalDocument()?.handle?.docId ?? null;
  const lock = locks.get(panelId) ?? null;
  return lockApplies(lock, docId) ? lock : null;
}

/** Lock `panelId` to `elementId` of `docId`, then read the object's name
 *  and page; an answer for a target the panel has left is dropped. */
export function lockPanel(
  scope: EditorScope,
  client: ReturnType<typeof useOptionalCanvasClient>,
  panelId: string,
  docId: string,
  elementId: ElementId,
  pageIds: readonly string[],
): void {
  const locks = panelLocksOf(scope);
  locks.lock(panelId, { docId, elementId, name: null, page: null });
  if (!client) return;
  const target = objectTarget(docId, elementId);
  void Promise.all([
    client.elementProperties(elementId).catch(() => null),
    client.elementGeometry([elementId]).catch(() => []),
  ]).then(([props, geometry]) => {
    const page = geometry[0]?.pageId;
    const index = page == null ? -1 : pageIds.indexOf(String(page));
    locks.refine(panelId, target, {
      name: nameOf(props),
      page: index >= 0 ? index + 1 : null,
    });
  });
}

/** "Follow selection" for `panelId`: the mounted panel decides (an
 *  unfinished draft holds it back); unmounted, the lock is released. */
export function followSelection(scope: EditorScope, panelId: string): void {
  const door = scope.get(FOLLOW_DOORS).get(panelId);
  if (door) door();
  else panelLocksOf(scope).release(panelId);
}

// ── reading the object ───────────────────────────────────────────────

/** The object's Layers name (`itemName`), or null when it has none. */
function nameOf(props: ElementProperties | null): string | null {
  const entry = props?.entries.find((e) => e.path === "itemName");
  const value = (entry?.value as { value?: unknown } | undefined)?.value;
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

type Strings = ReturnType<typeof useStrings>;

/** An object's type, in words. */
function kindWords(strings: Strings, kind: string): string {
  switch (kind) {
    case "rectangle":
      return strings.t(HOVER.rectangle);
    case "oval":
      return strings.t(HOVER.oval);
    case "polygon":
      return strings.t(HOVER.polygon);
    case "graphicLine":
      return strings.t(HOVER.line);
    case "textFrame":
      return strings.t(HOVER.textFrame);
    case "group":
      return strings.t(HOVER.group);
    default:
      return strings.t(HOVER.item);
  }
}

/** What the panel calls its target: its name, else its type. */
function targetWords(strings: Strings, lock: PanelLock): string {
  return lock.name ?? kindWords(strings, lock.elementId.kind);
}

/** The name of one object of the canvas selection, read for `id`; null
 *  until it arrives (an answer for an object no longer selected is
 *  dropped). */
function useObjectName(id: ElementId | null): string | null {
  const client = useOptionalCanvasClient();
  const docId = useOptionalDocument()?.handle?.docId ?? null;
  const [read, setRead] = useState<{ key: string; name: string | null }>({
    key: "",
    name: null,
  });
  const key =
    id === null || docId === null ? "" : `${docId}|${elementAddress(id)}`;
  useEffect(() => {
    if (!client || id === null || docId === null) return;
    const target = objectTarget(docId, id);
    let current: ObjectIdentity | null = target;
    void requestFor(target, () => current).settle(
      client.elementProperties(id),
      (props) => setRead({ key, name: nameOf(props) }),
    );
    return () => {
      current = null;
    };
  }, [client, id, docId, key]);
  return read.key === key ? read.name : null;
}

// ── the draft a locked panel holds ───────────────────────────────────

interface HeldDraft {
  readonly key: string;
  readonly text: string;
}

/** The first field below `host` that holds an unfinished draft. */
function draftIn(host: HTMLElement, store: FieldDraftStore): HeldDraft | null {
  for (const el of host.querySelectorAll<HTMLElement>("[data-draft-key]")) {
    const key = el.getAttribute("data-draft-key");
    const draft = key === null ? null : store.get(key);
    if (draft) return { key: draft.key, text: draft.text };
  }
  return null;
}

/** Finish the draft in its own field, as a key there would: Enter commits
 *  it (to the field's targets: the locked object), Escape restores. The
 *  field keeps the one commit path. */
function finishDraft(host: HTMLElement, key: string, how: "Enter" | "Escape") {
  const input = host.querySelector<HTMLInputElement>(
    `[data-draft-key="${CSS.escape(key)}"] input`,
  );
  if (!input) return false;
  input.focus();
  input.dispatchEvent(
    new KeyboardEvent("keydown", { key: how, bubbles: true, cancelable: true }),
  );
  return true;
}

// ── the panel ────────────────────────────────────────────────────────

/**
 * A panel's content, held on its lock when it has one. The tree has the
 * same shape locked or not, so locking and following again never mount
 * the panel anew: its own state and its fields' drafts survive.
 */
export function LockedPanel({
  panelId,
  children,
}: PropsWithChildren<{ panelId: string }>) {
  const lock = usePanelLock(panelId);
  const pinned = useLockedTarget(lock);
  const removed = lock !== null && pinned.removed;
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  return (
    <div
      ref={setHost}
      data-dl-lock-host={panelId}
      data-dl-locked={lock ? "" : undefined}
      style={{ display: "contents" }}
    >
      {lock && (
        <LockStrip
          panelId={panelId}
          lock={lock}
          removed={removed}
          host={host}
        />
      )}
      {/* A removed target takes no edit: the panel's controls stay on
          screen, read-only, and nothing in them commits (a fieldset
          disables its form controls; `inert` the rest). Always present,
          so locking and following never mount the panel anew. */}
      <fieldset
        disabled={removed}
        inert={removed}
        data-dl-lock-content={removed ? "removed" : ""}
        style={contentStyle}
      >
        <SelectionPinned
          ids={lock ? [lock.elementId] : null}
          geometry={pinned.geometry}
        >
          <PagedEditorSelection pinned={lock !== null}>
            {children}
          </PagedEditorSelection>
        </SelectionPinned>
      </fieldset>
    </div>
  );
}

const NO_GEOMETRY: readonly ElementGeometryItem[] = [];

/** The locked object's geometry, and whether it is gone, read again on
 *  every document change; an answer for a target the panel has left is
 *  dropped. */
function useLockedTarget(lock: PanelLock | null): {
  geometry: readonly ElementGeometryItem[];
  removed: boolean;
} {
  const client = useOptionalCanvasClient();
  const [state, setState] = useState<{
    key: string;
    geometry: readonly ElementGeometryItem[];
    removed: boolean;
  }>({ key: "", geometry: NO_GEOMETRY, removed: false });
  const docId = lock?.docId ?? null;
  const elementId = lock?.elementId ?? null;
  const key =
    docId !== null && elementId !== null
      ? `${docId}|${elementAddress(elementId)}`
      : "";
  // Keyed by the target, not the lock: the lock's name or page read
  // later reads nothing again (`refine` keeps the same elementId).
  useEffect(() => {
    if (!client || docId === null || elementId === null) return;
    const target = objectTarget(docId, elementId);
    let current: ObjectIdentity | null = target;
    const read = () => {
      void requestFor(target, () => current).settle(
        Promise.all([
          client.elementProperties(elementId).catch(() => null),
          client.elementGeometry([elementId]).catch(() => []),
        ]),
        ([props, geometry]) =>
          setState({
            key,
            geometry: geometry.length > 0 ? geometry : NO_GEOMETRY,
            removed: props === null || geometry.length === 0,
          }),
      );
    };
    read();
    const off = onDocumentChange(client, read);
    return () => {
      current = null;
      off();
    };
  }, [client, docId, elementId, key]);
  return state.key === key
    ? { geometry: state.geometry, removed: state.removed }
    : { geometry: NO_GEOMETRY, removed: false };
}

/** The same draft, or both none (the strip keeps its state). */
function sameHeld(a: HeldDraft | null, b: HeldDraft | null): boolean {
  if (a === null || b === null) return a === b;
  return a.key === b.key && a.text === b.text;
}

function LockStrip({
  panelId,
  lock,
  removed,
  host,
}: {
  panelId: string;
  lock: PanelLock;
  removed: boolean;
  host: HTMLElement | null;
}) {
  const strings = useStrings();
  const scope = useEditorScope();
  const { elementSelection, setElementSelection } = useSelection();
  const [held, setHeld] = useState<HeldDraft | null>(null);
  // Apply or Discard asked for the focus on Follow selection, once the
  // draft is settled.
  const focusFollowNext = useRef(false);
  const followRef = useRef<HTMLButtonElement>(null);

  // The draft a field of this panel holds, live. Once the target is
  // gone its field may go too: the last draft is kept, to be copied.
  useEffect(() => {
    if (!host) return;
    const store = fieldDraftsOf(scope);
    const read = () => {
      const found = draftIn(host, store);
      setHeld((prev) => {
        // Once the target is gone the strip keeps the last draft, to be
        // copied, even after its field put it back.
        const next = found ?? (removed ? prev : null);
        return sameHeld(prev, next) ? prev : next;
      });
    };
    read();
    return store.subscribe(read);
  }, [host, scope, removed]);

  const target = targetWords(strings, lock);
  const first = elementSelection[0] ?? null;
  const firstName = useObjectName(elementSelection.length === 1 ? first : null);
  const onTarget =
    elementSelection.length === 1 &&
    first !== null &&
    elementAddress(first) === elementAddress(lock.elementId);
  const selection =
    elementSelection.length === 0
      ? strings.t(LOCK.theSelection)
      : elementSelection.length === 1 && first !== null
        ? (firstName ?? kindWords(strings, first.kind))
        : strings.t(LOCK.objects, { count: elementSelection.length });
  // Following waits while a draft for the target is unfinished and the
  // canvas holds something else (following would leave the draft behind
  // or send it to another object).
  const holdBack = held !== null && !onTarget && !removed;

  const tabOf = () =>
    host
      ?.closest("[data-shell-body]")
      ?.querySelector<HTMLElement>(`[data-dl-tab="${CSS.escape(panelId)}"]`) ??
    null;
  const follow = () => {
    if (holdBack) {
      // Asked from the menu: bring the choice into view.
      host?.querySelector<HTMLElement>("[data-dl-lock-apply]")?.focus();
      return;
    }
    const tab = tabOf();
    panelLocksOf(scope).release(panelId);
    tab?.focus();
  };
  const latest = useRef(follow);
  useLayoutEffect(() => {
    latest.current = follow;
  });
  useEffect(() => {
    const doors = scope.get(FOLLOW_DOORS);
    const door = () => latest.current();
    doors.set(panelId, door);
    return () => {
      if (doors.get(panelId) === door) doors.delete(panelId);
    };
  }, [scope, panelId]);

  // Once Apply or Discard settles the draft, the next step is Follow.
  useEffect(() => {
    if (!focusFollowNext.current || held !== null) return;
    focusFollowNext.current = false;
    followRef.current?.focus();
  }, [held]);

  // The target went while a control of the panel held the focus: a
  // field being typed in is put back without a commit (its text stays
  // the target's draft, to be copied), and the focus moves to the strip's way
  // on. Before the browser paints, so the disabled controls never settle
  // a draft on their own.
  useLayoutEffect(() => {
    if (!removed || !host) return;
    const active = document.activeElement;
    const content = host.querySelector("[data-dl-lock-content]");
    if (!(active instanceof HTMLElement) || !content?.contains(active)) return;
    const key = active
      .closest("[data-draft-key]")
      ?.getAttribute("data-draft-key");
    const draft = key ? fieldDraftsOf(scope).get(key) : null;
    if (draft) {
      finishDraft(host, draft.key, "Escape");
      // The field put its value back; the draft stays the target's, shown
      // in the disabled field and held by the strip, to be copied.
      fieldDraftsOf(scope).set(draft.key, draft.text, draft.view);
    }
    followRef.current?.focus();
  }, [removed, host, scope]);

  const finish = (how: "Enter" | "Escape") => {
    if (!host || !held) return;
    focusFollowNext.current = true;
    finishDraft(host, held.key, how);
  };
  const copy = () => {
    if (!held) return;
    void navigator.clipboard?.writeText(held.text).catch(() => {});
  };

  const line =
    lock.page === null
      ? kindWords(strings, lock.elementId.kind)
      : strings.t(LOCK.targetLine, {
          kind: kindWords(strings, lock.elementId.kind),
          page: lock.page,
        });
  const messageId = `${panelId}-lock-message`;
  return (
    <div
      role="group"
      aria-label={strings.t(LOCK.editingTarget)}
      data-dl-lock-strip={removed ? "removed" : holdBack ? "held" : "locked"}
      style={stripStyle}
    >
      <div style={rowStyle}>
        <Icon name="ui-lock" size={14} style={{ flexShrink: 0 }} />
        <span style={nameStyle}>
          {removed
            ? strings.t(LOCK.targetRemoved, { target })
            : strings.t(LOCK.lockedTo, { target })}
        </span>
        {!removed && (
          <span className="pg-value" style={secondaryStyle}>
            {line}
          </span>
        )}
      </div>
      {removed && (
        <p id={messageId} style={messageStyle}>
          {strings.t(
            held !== null ? LOCK.targetRemovedDetail : LOCK.targetRemovedIdle,
            { target },
          )}
        </p>
      )}
      {holdBack && (
        <p id={messageId} style={messageStyle}>
          <strong>{strings.t(LOCK.unfinishedEdit)}</strong>{" "}
          {strings.t(LOCK.resolveFirst, { target, selection })}
        </p>
      )}
      <div style={actionsStyle}>
        {!removed && !holdBack && (
          <button
            type="button"
            data-dl-lock-locate
            onClick={() => setElementSelection([lock.elementId])}
            style={buttonStyle}
          >
            <Icon name="ui-locate" size={13} />
            {strings.t(LOCK.locateTarget)}
          </button>
        )}
        {removed && lock.page !== null && (
          <button
            type="button"
            data-dl-lock-show-page={lock.page}
            onClick={() => navigateToPages(scope, [lock.page! - 1])}
            style={buttonStyle}
          >
            <Icon name="ui-locate" size={13} />
            {strings.t(LOCK.showPage, { page: lock.page })}
          </button>
        )}
        {removed && held !== null && (
          <button
            type="button"
            data-dl-lock-copy
            onClick={copy}
            style={buttonStyle}
          >
            <Icon name="ui-copy" size={13} />
            {strings.t(LOCK.copyValue)}
          </button>
        )}
        {holdBack && (
          <>
            <button
              type="button"
              data-dl-lock-discard
              // Keep the focus in the field: leaving it would settle
              // (commit) the very draft this discards.
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => finish("Escape")}
              style={buttonStyle}
            >
              {strings.t(LOCK.discard)}
            </button>
            <button
              type="button"
              data-dl-lock-apply
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => finish("Enter")}
              style={primaryStyle}
            >
              {strings.t(LOCK.applyTo, { target })}
            </button>
          </>
        )}
        <span style={{ flex: 1 }} />
        <button
          ref={followRef}
          type="button"
          data-dl-lock-follow
          disabled={holdBack}
          aria-describedby={holdBack || removed ? messageId : undefined}
          onClick={follow}
          style={buttonStyle}
        >
          {strings.t(LOCK.followSelection)}
        </button>
      </div>
    </div>
  );
}

// ── the tab's glyph and the group's menu items ───────────────────────

/** The lock beside a locked panel's name in its tab. */
export function LockGlyph({ panelId }: { panelId: string }) {
  const strings = useStrings();
  const lock = usePanelLock(panelId);
  if (!lock) return null;
  return (
    <span data-dl-lock-glyph style={glyphStyle}>
      <Icon
        name="ui-lock"
        size={12}
        title={strings.t(LOCK.lockedTo, {
          target: targetWords(strings, lock),
        })}
      />
    </span>
  );
}

/** "Lock to this object" (one object selected) or "Follow selection",
 *  for the group's ⋯ menu. */
export function LockMenuItems({ panelId }: { panelId: string }) {
  const strings = useStrings();
  const scope = useEditorScope();
  const client = useOptionalCanvasClient();
  const handle = useOptionalDocument()?.handle ?? null;
  const { elementSelection } = useSelection();
  const lock = usePanelLock(panelId);
  if (lock)
    return (
      <DropdownMenuItem
        data-dl-follow-selection={panelId}
        onSelect={() => followSelection(scope, panelId)}
      >
        {strings.t(LOCK.followSelection)}
      </DropdownMenuItem>
    );
  const one = elementSelection.length === 1 ? elementSelection[0]! : null;
  return (
    <DropdownMenuItem
      data-dl-lock-to-object={panelId}
      disabled={one === null || handle === null}
      onSelect={() => {
        if (one === null || handle === null) return;
        lockPanel(
          scope,
          client,
          panelId,
          handle.docId,
          one,
          handle.pageIds.map(String),
        );
      }}
    >
      {strings.t(LOCK.lockToObject)}
    </DropdownMenuItem>
  );
}

// ── visuals: theme roles and density variables only ──────────────────

const stripStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  padding: "8px var(--density-inset, 12px)",
  background: "var(--pg-panel-header)",
  borderBottom: "1px solid var(--pg-group-perimeter)",
  color: "var(--pg-text-primary)",
  fontSize: "var(--dock-text)",
};

const rowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  minWidth: 0,
};

const nameStyle: CSSProperties = {
  fontWeight: 600,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const secondaryStyle: CSSProperties = {
  color: "var(--pg-text-secondary)",
  whiteSpace: "nowrap",
};

const messageStyle: CSSProperties = {
  margin: 0,
  color: "var(--pg-text-secondary)",
  lineHeight: 1.4,
};

// The panel's content box: no box of its own (a fieldset's border,
// padding and minimum width are taken off).
const contentStyle: CSSProperties = {
  display: "contents",
  border: 0,
  margin: 0,
  padding: 0,
  minWidth: 0,
};

const actionsStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  flexWrap: "wrap",
};

const buttonStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  height: 26,
  padding: "0 8px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius)",
  background: "transparent",
  color: "var(--pg-text-primary)",
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text)",
  cursor: "pointer",
};

// The primary action: the interface blue (ADR 1248 DL-D1).
const primaryStyle: CSSProperties = {
  ...buttonStyle,
  border: "none",
  background: "var(--pg-tool-active)",
  color: "var(--pg-tool-active-fg)",
  fontWeight: 600,
};

const glyphStyle: CSSProperties = {
  display: "inline-flex",
  marginLeft: 4,
  color: "var(--pg-link)",
  flexShrink: 0,
};
