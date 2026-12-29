/*
 * This file is part of paged (https://paged.media).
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

// Word's Review tab inside paged (doc ADR 613; engine ADRs 1040 and 1020;
// contract C5, extensions ADR 349 amendment 1; editor ADR 300): Track
// Changes on and off, Accept and Reject (one, all, by author), Next and
// Previous, the four markup views, and comment threads (new, reply,
// resolve, delete). Every write is ONE engine mutation, so each is one
// undo step. The markup margin band shows deletions, formatting and the
// comment threads as balloons beside the page; the Review panel lists
// them; the status bar says whether changes are tracked. Every command has
// a typed twin (object-model.ts); the keys are Word's (Cmd+Shift+E,
// Cmd+Alt+M), scoped to the `wordDocument` context.

import type {
  BundleHost,
  MarginBalloonProps,
  PanelProps,
  StatusItemProps,
} from "@paged-media/plugin-api";
import { documentStays } from "@paged-media/helpers";
import { Checkbox, FieldSelect, FieldTextarea } from "@paged-media/panel-kit";
import { paragraphTexts, wordAroundCaret } from "@paged-media/plugin-sdk";
import { subscribeOf, useLive } from "@paged-media/react-live";
import { t, useStrings } from "@paged-media/strings";
import * as React from "react";

import { documentHere } from "../document-here.js";
import { REVIEW } from "../messages.js";
import { contributeReviewBar } from "./review-bar.js";
import {
  authorColor,
  changeAt,
  createReviewFilterStore,
  createReviewStore,
  filterInForce,
  initialsOf,
  MARKUP_VIEWS,
  stepTo,
  type MarkupView,
  type ReviewChange,
  type ReviewFilterStore,
  type ReviewStore,
  type ReviewThread,
} from "./review-model.js";

const ID = "media.paged.doc.command.review";

/** The review command ids (also the manifest's `contributes.commands` and
 *  `objectModel.commands`). */
export const REVIEW_COMMAND = {
  toggleTrackChanges: `${ID}.toggleTrackChanges`,
  newComment: `${ID}.newComment`,
  acceptChange: `${ID}.acceptChange`,
  rejectChange: `${ID}.rejectChange`,
  acceptAll: `${ID}.acceptAll`,
  rejectAll: `${ID}.rejectAll`,
  nextChange: `${ID}.nextChange`,
  previousChange: `${ID}.previousChange`,
  nextComment: `${ID}.nextComment`,
  previousComment: `${ID}.previousComment`,
  markupSimple: `${ID}.markupSimple`,
  markupAll: `${ID}.markupAll`,
  markupNone: `${ID}.markupNone`,
  markupOriginal: `${ID}.markupOriginal`,
  replyComment: `${ID}.replyComment`,
  resolveComment: `${ID}.resolveComment`,
  deleteComment: `${ID}.deleteComment`,
  showReview: `${ID}.showReview`,
} as const;

export type ReviewCommandName = keyof typeof REVIEW_COMMAND;

export const REVIEW_PANEL = "media.paged.doc.panel.review";
export const REVIEW_BAND = "media.paged.doc.marginBand.markup";

/** Word's review keys, on Cmd and on Ctrl: Track Changes and New Comment. */
export const REVIEW_KEYS: ReadonlyArray<{ key: string; command: string }> = [
  { key: "cmd+shift+e", command: REVIEW_COMMAND.toggleTrackChanges },
  { key: "ctrl+shift+e", command: REVIEW_COMMAND.toggleTrackChanges },
  { key: "cmd+alt+m", command: REVIEW_COMMAND.newComment },
  { key: "ctrl+alt+m", command: REVIEW_COMMAND.newComment },
];

const TITLES: Record<ReviewCommandName, () => string> = {
  toggleTrackChanges: () => t(REVIEW.trackChanges),
  newComment: () => t(REVIEW.newComment),
  acceptChange: () => t(REVIEW.accept),
  rejectChange: () => t(REVIEW.reject),
  acceptAll: () => t(REVIEW.acceptAll),
  rejectAll: () => t(REVIEW.rejectAll),
  nextChange: () => t(REVIEW.nextChange),
  previousChange: () => t(REVIEW.previousChange),
  nextComment: () => t(REVIEW.nextComment),
  previousComment: () => t(REVIEW.previousComment),
  markupSimple: () => t(REVIEW.markupSimple),
  markupAll: () => t(REVIEW.markupAll),
  markupNone: () => t(REVIEW.markupNone),
  markupOriginal: () => t(REVIEW.markupOriginal),
  replyComment: () => t(REVIEW.reply),
  resolveComment: () => t(REVIEW.resolve),
  deleteComment: () => t(REVIEW.deleteComment),
  showReview: () => t(REVIEW.showReview),
};

/** The arguments a review command takes (the typed twins pass them; the
 *  keys, the menu and the panel's buttons pass what they know). */
export interface ReviewArgs {
  /** acceptChange / rejectChange: the change (else the caret's, else the
   *  next); resolve / reply / delete: the comment. */
  id?: string;
  /** acceptAll / rejectAll: only this reviewer's changes. */
  author?: string;
  /** newComment / replyComment: the comment's text. */
  text?: string;
  /** resolveComment: false reopens. Default true. */
  resolved?: boolean;
}

export interface ReviewResult {
  applied: boolean;
  /** newComment: the comment's id. */
  id?: string;
  error?: string;
}

export interface ReviewDeps {
  /** The Word document's stories in order (navigation order). */
  docStories(): Promise<string[]>;
  /** The time a new comment or reply is stamped with (tests fix it). */
  now?(): string;
}

/** What `contributeReview` hands back. */
export interface ReviewContribution {
  store: ReviewStore;
  run(name: ReviewCommandName, args?: ReviewArgs): Promise<ReviewResult>;
  /** Run by command id; false when the id is not a review command. */
  runId(id: string, args?: ReviewArgs): Promise<ReviewResult | false>;
  dispose(): void;
}

const MARKUP_COMMAND: Partial<Record<ReviewCommandName, MarkupView>> = {
  markupSimple: "simple",
  markupAll: "all",
  markupNone: "none",
  markupOriginal: "original",
};

async function mutate(host: BundleHost, m: unknown): Promise<ReviewResult> {
  const out = await host.document.mutate(m as never);
  return out.applied
    ? { applied: true }
    : { applied: false, error: String(out.error ?? "refused") };
}

/** The next free numeric comment id (replies included): one past the
 *  highest, as Word numbers `w:comment/@w:id`. */
export function nextCommentId(threads: readonly ReviewThread[]): string {
  let max = -1;
  for (const th of threads) {
    for (const c of [th.root, ...th.replies]) {
      const n = Number(c.id);
      if (Number.isInteger(n) && n > max) max = n;
    }
  }
  return String(max + 1);
}

/** The document a review command began on, kept for what it writes after a
 *  read. */
interface On {
  host: BundleHost;
  stays(): boolean;
}

/** What a command answers when another document came on screen while it
 *  read the one it was for. */
const LEFT: ReviewResult = {
  applied: false,
  error: "another document is on screen now",
};

const setDoc = (path: string, value: unknown) => ({
  op: "set",
  args: { address: "doc", path, value },
});

/** The review commands over `host` and `store`. */
export function reviewCommands(
  screen: BundleHost,
  store: ReviewStore,
  deps: ReviewDeps,
) {
  const now = deps.now ?? (() => new Date().toISOString());
  const reviewer = () => store.get().author ?? t(REVIEW.defaultAuthor);
  const caret = () => screen.text?.selection?.() ?? null;
  const reveal = (
    storyId: string,
    range: { start: number; end: number },
    host = screen,
  ) =>
    host.supports("viewport.revealText@1")
      ? host.viewport.revealText({ storyId, ...range }, { select: true })
      : Promise.resolve(false);
  /** Read the changes and comments again for a command that goes on with
   *  them; false when another document came on screen since it began: the
   *  list is its own then, and the two can share their ids. */
  const reread = async (on: On) => {
    await store.refresh();
    return on.stays();
  };
  const place = () => {
    const sel = caret();
    return sel ? { storyId: sel.storyId, offset: sel.end } : null;
  };
  /** The change a one-change command acts on: named, else at the caret,
   *  else the next one after it. */
  const target = (id?: string): ReviewChange | null => {
    const { changes } = store.get();
    if (id) return changes.find((c) => c.key === id || c.id === id) ?? null;
    return changeAt(changes, caret()) ?? null;
  };
  const resolveOne = async (
    on: On,
    accept: boolean,
    id?: string,
  ): Promise<ReviewResult> => {
    const c = target(id);
    if (!c) return { applied: false, error: "no change here" };
    // ADR 184 deletions (InDesign's) have no id: they resolve by place.
    const m = c.id
      ? { op: accept ? "acceptChange" : "rejectChange", args: { id: c.id } }
      : {
          op: accept ? "acceptTrackedChange" : "rejectTrackedChange",
          args: { storyId: c.storyId, offset: c.start },
        };
    const out = await mutate(on.host, m);
    if (out.applied) {
      // Word moves on to the next change after resolving one.
      if (!(await reread(on))) return out;
      const next = stepTo(
        store.get().changes,
        await deps.docStories(),
        place(),
        1,
      );
      if (next) await reveal(next.storyId, next.anchor, on.host);
    }
    return out;
  };
  const step = async (
    on: On,
    what: "change" | "comment",
    dir: 1 | -1,
  ): Promise<ReviewResult> => {
    if (!(await reread(on))) return LEFT;
    const s = store.get();
    const items: ReadonlyArray<ReviewChange | ReviewThread> =
      what === "change" ? s.changes : s.threads;
    const hit = stepTo(items, await deps.docStories(), place(), dir);
    if (!hit) return { applied: false, error: `no ${what}` };
    await reveal(hit.storyId, hit.anchor, on.host);
    return { applied: true, id: "key" in hit ? hit.key : hit.id };
  };
  const newComment = async (on: On, text: string): Promise<ReviewResult> => {
    const { host } = on;
    const sel = caret();
    if (!sel) return { applied: false, error: t(REVIEW.noTextForComment) };
    const content = await host.document.storyContent(sel.storyId);
    if (!content) return { applied: false, error: t(REVIEW.noTextForComment) };
    const paras = paragraphTexts(content);
    let range: [number, number] | null;
    if (sel.start === sel.end) {
      // Word comments the word at a collapsed caret.
      range = wordAroundCaret(paras, sel.start);
    } else {
      const r = await host.text.characterRange();
      range = r ? [r.start, r.end] : null;
    }
    if (!range || range[0] === range[1])
      return { applied: false, error: t(REVIEW.noTextForComment) };
    // The engine answers no id for a comment (a reply's `createdId` names
    // elements): the comment gets the next free numeric id, Word's form.
    if (!(await reread(on))) return LEFT;
    const author = reviewer();
    const id = nextCommentId(store.get().threads);
    const out = await mutate(host, {
      op: "insertComment",
      args: {
        storyId: sel.storyId,
        start: range[0],
        end: range[1],
        comment: {
          id,
          author,
          initials: initialsOf(author),
          date: now(),
          text,
        },
      },
    });
    if (out.applied) {
      if (text === "" && on.stays()) store.setEditing(id);
      await store.refresh();
      return { applied: true, id };
    }
    return out;
  };

  async function run(
    name: ReviewCommandName,
    args: ReviewArgs = {},
  ): Promise<ReviewResult> {
    const on: On = { host: documentHere(screen), stays: documentStays(screen) };
    const { host } = on;
    const view = MARKUP_COMMAND[name];
    if (view) {
      const out = await mutate(
        host,
        setDoc("documentMarkupView", { type: "text", value: view }),
      );
      await store.refresh();
      return out;
    }
    switch (name) {
      case "toggleTrackChanges": {
        if (!(await reread(on))) return LEFT;
        const track = !store.get().tracking;
        const ops = [
          setDoc("documentTrackChanges", { type: "bool", value: track }),
        ];
        // Track Changes needs a reviewer: Word's user name, here the one
        // the panel set, else a placeholder the user can rename.
        if (track && !store.get().author)
          ops.push(
            setDoc("documentTrackChangesAuthor", {
              type: "text",
              value: reviewer(),
            }),
          );
        const out = await mutate(
          host,
          ops.length === 1 ? ops[0] : { op: "batch", args: { ops } },
        );
        await store.refresh();
        return out;
      }
      case "newComment":
        return newComment(on, args.text ?? "");
      case "acceptChange":
        return resolveOne(on, true, args.id);
      case "rejectChange":
        return resolveOne(on, false, args.id);
      case "acceptAll":
      case "rejectAll": {
        const out = await mutate(host, {
          op: name === "acceptAll" ? "acceptChange" : "rejectChange",
          args: args.author ? { author: args.author } : {},
        });
        await store.refresh();
        return out;
      }
      case "nextChange":
        return step(on, "change", 1);
      case "previousChange":
        return step(on, "change", -1);
      case "nextComment":
        return step(on, "comment", 1);
      case "previousComment":
        return step(on, "comment", -1);
      case "replyComment": {
        if (!args.id || !args.text)
          return {
            applied: false,
            error: "a reply needs its comment and text",
          };
        if (!(await reread(on))) return LEFT;
        const author = reviewer();
        const out = await mutate(host, {
          op: "replyComment",
          args: {
            parentId: args.id,
            comment: {
              id: nextCommentId(store.get().threads),
              author,
              initials: initialsOf(author),
              date: now(),
              text: args.text,
            },
          },
        });
        await store.refresh();
        return out;
      }
      case "resolveComment":
      case "deleteComment": {
        const id = args.id ?? threadAtCaret(store, caret())?.id;
        if (!id) return { applied: false, error: "no comment here" };
        const out = await mutate(
          host,
          name === "resolveComment"
            ? {
                op: "resolveComment",
                args: { commentId: id, resolved: args.resolved ?? true },
              }
            : { op: "deleteComment", args: { commentId: id } },
        );
        await store.refresh();
        return out;
      }
      case "showReview":
        host.shell.openPanel(REVIEW_PANEL);
        return { applied: true };
      default:
        return { applied: false, error: `unknown review command ${name}` };
    }
  }

  /** Write a comment's text (the balloon a new comment opens). */
  const editComment = async (id: string, text: string) => {
    const stays = documentStays(screen);
    const out = await mutate(screen, {
      op: "editComment",
      args: { commentId: id, text, date: now() },
    });
    if (stays()) store.setEditing(null);
    await store.refresh();
    return out;
  };
  const setAuthor = async (author: string) => {
    const out = await mutate(
      screen,
      setDoc("documentTrackChangesAuthor", { type: "text", value: author }),
    );
    await store.refresh();
    return out;
  };
  return { host: screen, run, editComment, setAuthor, reveal };
}

function threadAtCaret(
  store: ReviewStore,
  sel: { storyId: string; start: number; end: number } | null,
): ReviewThread | null {
  if (!sel) return null;
  return (
    store
      .get()
      .threads.find(
        (th) =>
          th.storyId === sel.storyId &&
          th.anchor.start <= Math.max(sel.start, sel.end) &&
          th.anchor.end >= Math.min(sel.start, sel.end),
      ) ?? null
  );
}

type Commands = ReturnType<typeof reviewCommands>;

// ------------------------------------------------------------- the UI

const row: React.CSSProperties = {
  display: "flex",
  gap: 4,
  alignItems: "center",
  flexWrap: "wrap",
};
const small: React.CSSProperties = { fontSize: 11 };
const meta: React.CSSProperties = { fontSize: 10, color: "var(--pg-muted-fg)" };

function shortDate(date: string | null | undefined): string {
  return date ? date.replace("T", " ").slice(0, 16) : "";
}

function changeLabel(
  strings: ReturnType<typeof useStrings>,
  c: ReviewChange,
): string {
  const text = c.text.length > 60 ? `${c.text.slice(0, 60)}…` : c.text;
  switch (c.kind) {
    case "insert":
      return strings.t(REVIEW.inserted, { text });
    case "delete":
      return strings.t(REVIEW.deleted, { text });
    case "format":
      return strings.t(REVIEW.formatted);
    case "paraProps":
      return strings.t(REVIEW.paragraphFormatted);
    case "insertMark":
      return strings.t(REVIEW.paragraphInserted);
    case "deleteMark":
      return strings.t(REVIEW.paragraphDeleted);
  }
}

function ChangeView(props: {
  change: ReviewChange;
  commands: Commands;
  color: string;
}) {
  const strings = useStrings();
  const { change } = props;
  return (
    <div data-review-change={change.key} data-change-kind={change.kind}>
      <div style={{ ...meta, color: props.color }}>
        {change.author ?? ""} {shortDate(change.date)}
      </div>
      <div style={small}>{changeLabel(strings, change)}</div>
      <div style={row}>
        <button
          type="button"
          data-review-accept={change.key}
          onClick={() =>
            void props.commands.run("acceptChange", { id: change.key })
          }
        >
          {strings.t(REVIEW.accept)}
        </button>
        <button
          type="button"
          data-review-reject={change.key}
          onClick={() =>
            void props.commands.run("rejectChange", { id: change.key })
          }
        >
          {strings.t(REVIEW.reject)}
        </button>
      </div>
    </div>
  );
}

function ThreadView(props: {
  thread: ReviewThread;
  commands: Commands;
  editing: boolean;
  authors: readonly string[];
}) {
  const strings = useStrings();
  const { thread, commands } = props;
  const [reply, setReply] = React.useState("");
  const [draft, setDraft] = React.useState(thread.root.text);
  const entries = [thread.root, ...thread.replies];
  return (
    <div
      data-review-thread={thread.id}
      data-resolved={thread.resolved ? "true" : undefined}
      style={{ opacity: thread.resolved ? 0.6 : 1 }}
    >
      {entries.map((c, i) => (
        <div
          key={c.id}
          data-review-comment={c.id}
          style={{ marginLeft: i ? 8 : 0 }}
        >
          <div
            style={{
              ...meta,
              color: authorColor(props.authors, c.author ?? null),
            }}
          >
            {c.author ?? ""} {shortDate(c.date)}
          </div>
          {i === 0 && props.editing ? (
            <FieldTextarea
              data-review-edit={c.id}
              autoFocus
              rows={2}
              value={draft}
              placeholder={strings.t(REVIEW.commentPlaceholder)}
              onChange={(e) => setDraft(e.currentTarget.value)}
              onBlur={() => void commands.editComment(c.id, draft)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void commands.editComment(c.id, draft);
                }
              }}
              style={{ width: "100%", boxSizing: "border-box", fontSize: 12 }}
            />
          ) : (
            <div style={{ fontSize: 12, whiteSpace: "pre-wrap" }}>{c.text}</div>
          )}
        </div>
      ))}
      {thread.resolved ? (
        <div style={meta}>{strings.t(REVIEW.resolved)}</div>
      ) : null}
      <div style={row}>
        {!thread.resolved ? (
          <input
            data-review-reply-input={thread.id}
            value={reply}
            placeholder={strings.t(REVIEW.replyPlaceholder)}
            onChange={(e) => setReply(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && reply.trim() !== "") {
                e.preventDefault();
                void commands
                  .run("replyComment", { id: thread.id, text: reply })
                  .then(() => setReply(""));
              }
            }}
            style={{ flex: 1, minWidth: 60, fontSize: 11 }}
          />
        ) : null}
        <button
          type="button"
          data-review-resolve={thread.id}
          onClick={() =>
            void commands.run("resolveComment", {
              id: thread.id,
              resolved: !thread.resolved,
            })
          }
        >
          {strings.t(thread.resolved ? REVIEW.reopen : REVIEW.resolve)}
        </button>
        <button
          type="button"
          data-review-delete={thread.id}
          title={strings.t(REVIEW.deleteComment)}
          onClick={() => void commands.run("deleteComment", { id: thread.id })}
        >
          ×
        </button>
      </div>
    </div>
  );
}

/** Which changes get a balloon: Word shows deletions and formatting in
 *  balloons; insertions stay inline (underlined in the text). */
const BALLOONED: ReadonlySet<ReviewChange["kind"]> = new Set([
  "delete",
  "format",
  "paraProps",
  "deleteMark",
]);

/** The margin band's items for a snapshot (pure, for the tests): All
 *  Markup shows the ballooned changes and the threads, Simple Markup the
 *  threads only, No Markup and Original nothing. */
export function bandItems(store: ReviewStore) {
  const s = store.get();
  if (s.view === "none" || s.view === "original") return [];
  const changes =
    s.view === "all"
      ? s.changes
          .filter((c) => BALLOONED.has(c.kind))
          .map((c) => ({
            id: `change:${c.key}`,
            kind: c.kind,
            color: authorColor(s.authors, c.author),
            anchor: { storyId: c.storyId, ...c.anchor },
          }))
      : [];
  const threads = s.threads.map((th) => ({
    id: `comment:${th.id}`,
    kind: "comment",
    color: authorColor(s.authors, th.root.author ?? null),
    anchor: { storyId: th.storyId, ...th.anchor },
  }));
  return [...changes, ...threads];
}

export function makeBalloon(store: ReviewStore, commands: Commands) {
  function ReviewBalloon(props: MarginBalloonProps) {
    const s = useLive(store, subscribeOf).get();
    const [kind, key] = splitOnce(props.item.id);
    if (kind === "change") {
      const c = s.changes.find((x) => x.key === key);
      return c ? (
        <ChangeView
          change={c}
          commands={commands}
          color={props.item.color ?? ""}
        />
      ) : null;
    }
    const th = s.threads.find((x) => x.id === key);
    return th ? (
      <ThreadView
        thread={th}
        commands={commands}
        editing={s.editing === th.id}
        authors={s.authors}
      />
    ) : null;
  }
  return ReviewBalloon;
}

function splitOnce(id: string): [string, string] {
  const i = id.indexOf(":");
  return i < 0 ? [id, ""] : [id.slice(0, i), id.slice(i + 1)];
}

export function makeTrackStatus(store: ReviewStore, commands: Commands) {
  function TrackStatus(_props: StatusItemProps) {
    const strings = useStrings();
    const on = useLive(store, subscribeOf).get().tracking;
    return (
      <button
        type="button"
        data-word-status="trackChanges"
        data-tracking={on ? "on" : "off"}
        onClick={() => void commands.run("toggleTrackChanges")}
        style={{
          font: "inherit",
          color: "inherit",
          background: "none",
          border: "none",
          padding: 0,
          cursor: "pointer",
        }}
      >
        {strings.t(on ? REVIEW.trackOn : REVIEW.trackOff)}
      </button>
    );
  }
  return TrackStatus;
}

/** A change's line in the panel's list: what it did, quoted. */
function rowLabel(strings: ReturnType<typeof useStrings>, c: ReviewChange) {
  const words = c.text.trim();
  const text = words.length > 60 ? `${words.slice(0, 60)}…` : words;
  if (c.kind === "insert") return strings.t(REVIEW.rowAdded, { text });
  if (c.kind === "delete") return strings.t(REVIEW.rowDeleted, { text });
  return changeLabel(strings, c);
}

function ChangeRow(props: {
  change: ReviewChange;
  color: string;
  focused: boolean;
  onFocus(): void;
  onShow(): void;
  onKeyDown(e: React.KeyboardEvent<HTMLButtonElement>): void;
}) {
  const strings = useStrings();
  const { change } = props;
  return (
    <li
      data-review-row={change.key}
      data-change-kind={change.kind}
      aria-current={props.focused ? "true" : undefined}
      onFocus={props.onFocus}
      onClick={props.onFocus}
      style={{
        ...rowBox,
        ...(props.focused ? rowFocused : null),
      }}
    >
      <div style={small}>{rowLabel(strings, change)}</div>
      <div style={{ ...meta, color: props.color }}>
        {change.author ?? ""} {shortDate(change.date)}
      </div>
      <button
        type="button"
        data-review-show={change.key}
        onClick={props.onShow}
        onKeyDown={props.onKeyDown}
        style={linkButton}
      >
        {strings.t(REVIEW.showInText)}
      </button>
    </li>
  );
}

// Direct Layout 26.04 — the panel is the destination "Word changes and
// comments": tracking and markup stay on top; Changes and Comments are
// separate lists. Each change has a keyboard "Show in text"; Accept and
// Reject act on the focused change; decisions over an author or the whole
// document sit in their own fold that names the scope and the count
// before anything is committed.
// The Author filter is the session's one (`ReviewFilterStore`), shared
// with the control bar's Review group (09.61).
export function makeReviewPanel(
  store: ReviewStore,
  commands: Commands,
  filters: ReviewFilterStore = createReviewFilterStore(),
) {
  function ReviewPanel(_props: PanelProps) {
    const strings = useStrings();
    const s = useLive(store, subscribeOf).get();
    const by = useLive(filters, subscribeOf).get();
    const [name, setName] = React.useState(s.author ?? "");
    const [tab, setTab] = React.useState<"changes" | "comments">("changes");
    const [focused, setFocused] = React.useState<string | null>(null);
    const listRef = React.useRef<HTMLUListElement | null>(null);
    React.useEffect(() => {
      void store.refresh();
    }, []);
    const viewLabel: Record<MarkupView, string> = {
      simple: strings.t(REVIEW.markupSimple),
      all: strings.t(REVIEW.markupAll),
      none: strings.t(REVIEW.markupNone),
      original: strings.t(REVIEW.markupOriginal),
    };
    const authors = [
      ...new Set(s.changes.flatMap((c) => (c.author ? [c.author] : []))),
    ];
    const filter = filterInForce(s.changes, by);
    const shown = filter
      ? s.changes.filter((c) => c.author === filter)
      : s.changes;
    const current = shown.find((c) => c.key === focused) ?? null;
    const total = s.changes.length;
    const decide = (accept: boolean) => {
      if (!current) return;
      void commands.run(accept ? "acceptChange" : "rejectChange", {
        id: current.key,
      });
    };
    const bulk = (accept: boolean) =>
      void commands.run(
        accept ? "acceptAll" : "rejectAll",
        filter ? { author: filter } : {},
      );
    // The arrow keys move between the changes' Show in text buttons.
    const onRowKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
      const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (!step) return;
      const buttons = [
        ...(listRef.current?.querySelectorAll<HTMLButtonElement>(
          "[data-review-show]",
        ) ?? []),
      ];
      const next = buttons[buttons.indexOf(e.currentTarget) + step];
      if (next) {
        e.preventDefault();
        next.focus();
      }
    };
    const count = shown.length;
    return (
      <div data-review-panel style={panel}>
        <div style={row}>
          <Checkbox
            label={strings.t(REVIEW.trackChanges)}
            checked={s.tracking}
            onChange={() => void commands.run("toggleTrackChanges")}
            labelProps={{ style: row }}
            inputProps={{ "data-review-track": true }}
          />
          <label style={row}>
            {strings.t(REVIEW.showMarkup)}
            <FieldSelect
              data-review-view
              value={s.view}
              onChange={(e) =>
                void commands.run(
                  `markup${capitalize(e.currentTarget.value)}` as ReviewCommandName,
                )
              }
            >
              {MARKUP_VIEWS.map((v) => (
                <option key={v} value={v}>
                  {viewLabel[v]}
                </option>
              ))}
            </FieldSelect>
          </label>
        </div>
        <label style={row}>
          {strings.t(REVIEW.yourName)}
          <input
            data-review-author
            value={name}
            placeholder={strings.t(REVIEW.defaultAuthor)}
            onChange={(e) => setName(e.currentTarget.value)}
            onBlur={() => {
              if (name.trim() && name !== s.author)
                void commands.setAuthor(name.trim());
            }}
          />
        </label>
        <div role="tablist" style={row}>
          {(["changes", "comments"] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              data-review-tab={id}
              onClick={() => setTab(id)}
              style={tab === id ? { ...tabButton, ...tabOn } : tabButton}
            >
              {strings.t(id === "changes" ? REVIEW.changes : REVIEW.comments)}
            </button>
          ))}
        </div>
        {tab === "changes" ? (
          <div role="tabpanel" style={panelBody}>
            <label style={row}>
              {strings.t(REVIEW.author)}
              <FieldSelect
                data-review-filter
                value={filter}
                onChange={(e) => filters.set(e.currentTarget.value)}
              >
                <option value="">
                  {strings.t(REVIEW.authorAll, { count: total })}
                </option>
                {authors.map((a) => (
                  <option key={a} value={a}>
                    {strings.t(REVIEW.authorOf, {
                      author: a,
                      count: s.changes.filter((c) => c.author === a).length,
                      total,
                    })}
                  </option>
                ))}
              </FieldSelect>
            </label>
            <div style={row}>
              <button
                type="button"
                data-review-prev
                onClick={() => void commands.run("previousChange")}
              >
                {strings.t(REVIEW.previousChange)}
              </button>
              <button
                type="button"
                data-review-next
                onClick={() => void commands.run("nextChange")}
              >
                {strings.t(REVIEW.nextChange)}
              </button>
            </div>
            {shown.length === 0 ? (
              <div style={meta}>{strings.t(REVIEW.noChanges)}</div>
            ) : (
              <ul
                ref={listRef}
                aria-label={strings.t(REVIEW.changes)}
                style={list}
              >
                {shown.map((c) => (
                  <ChangeRow
                    key={c.key}
                    change={c}
                    color={authorColor(s.authors, c.author)}
                    focused={current?.key === c.key}
                    onFocus={() => setFocused(c.key)}
                    onShow={() => {
                      setFocused(c.key);
                      void commands.reveal(c.storyId, c.anchor);
                    }}
                    onKeyDown={onRowKey}
                  />
                ))}
              </ul>
            )}
            <div
              role="group"
              aria-label={strings.t(REVIEW.appliesTo, {
                count: current ? 1 : 0,
              })}
              data-review-decision
              style={decision}
            >
              <div data-review-applies style={meta}>
                {current
                  ? `${strings.t(REVIEW.appliesTo, { count: 1 })} · ${rowLabel(strings, current)}`
                  : strings.t(REVIEW.focusToDecide)}
              </div>
              <div style={row}>
                <button
                  type="button"
                  data-review-decide="reject"
                  disabled={!current}
                  onClick={() => decide(false)}
                >
                  {strings.t(REVIEW.reject)}
                </button>
                <button
                  type="button"
                  data-review-decide="accept"
                  disabled={!current}
                  onClick={() => decide(true)}
                >
                  {strings.t(REVIEW.accept)}
                </button>
              </div>
            </div>
            {count > 0 ? (
              <details data-review-bulk={filter ? "author" : "document"}>
                <summary style={small}>
                  {strings.t(
                    filter ? REVIEW.decideByAuthor : REVIEW.decideDocument,
                    { count },
                  )}
                </summary>
                <div style={{ ...row, marginTop: 4 }}>
                  <button
                    type="button"
                    data-review-bulk-action="reject"
                    onClick={() => bulk(false)}
                  >
                    {filter
                      ? strings.t(REVIEW.bulkRejectBy, {
                          count,
                          author: filter,
                        })
                      : strings.t(REVIEW.bulkRejectAll, { count })}
                  </button>
                  <button
                    type="button"
                    data-review-bulk-action="accept"
                    onClick={() => bulk(true)}
                  >
                    {filter
                      ? strings.t(REVIEW.bulkAcceptBy, {
                          count,
                          author: filter,
                        })
                      : strings.t(REVIEW.bulkAcceptAll, { count })}
                  </button>
                </div>
              </details>
            ) : null}
          </div>
        ) : (
          <div role="tabpanel" style={panelBody}>
            <div style={row}>
              <button
                type="button"
                data-review-new-comment
                onClick={() => void commands.run("newComment")}
              >
                {strings.t(REVIEW.newComment)}
              </button>
            </div>
            {s.threads.length === 0 ? (
              <div style={meta}>{strings.t(REVIEW.noComments)}</div>
            ) : (
              s.threads.map((th) => (
                <ThreadView
                  key={th.id}
                  thread={th}
                  commands={commands}
                  editing={false}
                  authors={s.authors}
                />
              ))
            )}
          </div>
        )}
      </div>
    );
  }
  return ReviewPanel;
}

const panel: React.CSSProperties = {
  display: "grid",
  gap: 8,
  padding: 8,
  fontSize: 12,
};
const panelBody: React.CSSProperties = { display: "grid", gap: 8 };
const list: React.CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "grid",
  gap: 4,
};
const rowBox: React.CSSProperties = {
  padding: "4px 6px",
  borderRadius: 4,
  border: "1px solid var(--chrome-border, #e2e2de)",
};
const rowFocused: React.CSSProperties = {
  border: "1px solid var(--pg-focus, #2b6cb0)",
  background: "var(--pg-selected-ref, #e8eefc)",
  // On the selected tint the muted text is too faint; it takes the tint's.
  ["--pg-muted-fg" as string]: "var(--pg-selected-ref-fg)",
};
const linkButton: React.CSSProperties = {
  border: "none",
  background: "transparent",
  color: "var(--pg-link, var(--pg-primary, #2b6cb0))",
  font: "inherit",
  fontSize: 11,
  cursor: "pointer",
  minHeight: 24,
  padding: 0,
};
const tabButton: React.CSSProperties = {
  minHeight: 24,
  padding: "0 8px",
  borderRadius: 4,
  border: "1px solid var(--pg-field-outline, var(--chrome-border, #c9c9c4))",
  background: "transparent",
  color: "inherit",
  font: "inherit",
  cursor: "pointer",
};
const tabOn: React.CSSProperties = {
  background: "var(--pg-selected-ref, #e8eefc)",
  color: "var(--pg-selected-ref-fg, inherit)",
};
const decision: React.CSSProperties = {
  display: "grid",
  gap: 4,
  paddingTop: 6,
  borderTop: "1px solid var(--chrome-border, #e2e2de)",
};

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Contribute the review chrome. The `wordDocument` edit context must already
 * be registered; each door is probed, so a host without the margin band
 * keeps the panel, the commands and the keys.
 */
export function contributeReview(
  host: BundleHost,
  deps: ReviewDeps & { editContext: string },
): ReviewContribution {
  const disposers: Array<() => void> = [];
  const store = createReviewStore(host);
  // The reviewer the changes are filtered to: the panel's and the bar's.
  const filters = createReviewFilterStore();
  const commands = reviewCommands(host, store, deps);
  const run = (name: ReviewCommandName, args?: ReviewArgs) =>
    commands.run(name, args).catch((err: unknown) => {
      host.log.warn(`paged.doc: ${name} failed: ${String(err)}`);
      return { applied: false, error: String(err) } as ReviewResult;
    });

  for (const name of Object.keys(REVIEW_COMMAND) as ReviewCommandName[]) {
    disposers.push(
      host.contribute.command({
        id: REVIEW_COMMAND[name],
        title: TITLES[name](),
        category: "Review",
        handler: () => void run(name),
      }).dispose,
    );
  }
  for (const k of REVIEW_KEYS) {
    disposers.push(
      host.contribute.keybinding({
        key: k.key,
        command: k.command,
        scope: { editContext: deps.editContext },
      }).dispose,
    );
  }
  disposers.push(
    host.contribute.panel({
      id: REVIEW_PANEL,
      title: t(REVIEW.panelTitle),
      // Its title before Direct Layout 26.04: search still finds it so.
      aliases: ["Review", "Revision review"],
      component: makeReviewPanel(store, commands, filters),
      defaultDock: "right",
      icon: "panel-outline",
    }).dispose,
  );
  disposers.push(
    host.contribute.statusItem({
      id: "media.paged.doc.status.trackChanges",
      scope: { editContext: deps.editContext },
      align: "start",
      order: 35,
      render: makeTrackStatus(store, commands),
    }).dispose,
  );
  // Direct Layout 09.61 — the Review group of the host's control bar.
  disposers.push(
    contributeReviewBar(
      host,
      store,
      filters,
      { run, reveal: commands.reveal },
      deps.editContext,
    ),
  );
  const listeners = new Set<() => void>();
  const off = store.subscribe(() => {
    for (const l of [...listeners]) l();
  });
  disposers.push(off);
  disposers.push(
    host.contribute.marginBand({
      id: REVIEW_BAND,
      title: t(REVIEW.markup),
      scope: { editContext: deps.editContext },
      items: () => bandItems(store),
      onDidChange(listener) {
        listeners.add(listener);
        return { dispose: () => void listeners.delete(listener) };
      },
      render: makeBalloon(store, commands),
    }).dispose,
  );
  // The collections move with every edit; the store re-reads once a burst
  // of edits settles.
  let timer: ReturnType<typeof setTimeout> | null = null;
  const refreshSoon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void store.refresh();
    }, 150);
  };
  disposers.push(host.document.onDidChange(refreshSoon).dispose);
  disposers.push(
    host.document.onDidOpen(() => {
      store.forget();
      filters.set("");
      refreshSoon();
    }).dispose,
  );
  const byId = new Map(
    (Object.keys(REVIEW_COMMAND) as ReviewCommandName[]).map((n) => [
      REVIEW_COMMAND[n] as string,
      n,
    ]),
  );
  return {
    store,
    run,
    async runId(id, args) {
      const name = byId.get(id);
      return name ? run(name, args) : false;
    },
    dispose() {
      if (timer) clearTimeout(timer);
      for (const d of disposers.reverse()) d();
    },
  };
}
