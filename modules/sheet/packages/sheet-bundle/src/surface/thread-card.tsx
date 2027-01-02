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

// The comments of a cell, in a workbook that is a document of its own (sheet
// ADR 546): what was said, an answer, and the thread resolved or deleted. A
// cell without comments starts a thread here.

import { useState, type CSSProperties } from "react";

import { FieldTextarea } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import type { CellComments } from "../cell-comments";
import type { DataToolsApi } from "../data-tools";
import type { ThreadCommentInfo } from "../engine";
import { CARDS } from "../messages";
import type { SessionResult } from "../session-state";
import { Buttons, Card, field, group, muted, type CardChrome } from "./card";

const said: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  paddingBottom: 6,
  borderBottom: "1px solid var(--pg-border, #c9c9c4)",
};
const words: CSSProperties = {
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
};
const entry: CSSProperties = {
  ...field,
  flex: 1,
  minHeight: 44,
  resize: "vertical",
};

/** Excel writes the time of a comment as UTC, without saying so. */
function timeOf(c: ThreadCommentInfo): Date | null {
  const at = new Date(
    /[zZ]$/.test(c.timestamp) ? c.timestamp : `${c.timestamp}Z`,
  );
  return Number.isNaN(at.getTime()) ? null : at;
}

/** One comment, with what can be done to it. */
function Said({
  comment,
  root,
  comments,
  chrome,
  run,
}: {
  comment: ThreadCommentInfo;
  root: boolean;
  comments: CellComments;
  chrome: CardChrome;
  run: (r: SessionResult) => boolean;
}) {
  const { t, locale } = useStrings();
  const [text, setText] = useState<string | null>(null);
  const at = timeOf(comment);
  const keep = () => {
    if (text !== null && run(comments.reword(comment.id, text))) setText(null);
  };
  return (
    <li data-testid="sheet-thread-comment" style={said}>
      <span style={{ ...group, justifyContent: "space-between" }}>
        <strong>{comment.displayName || t(CARDS.nobody)}</strong>
        {at ? (
          <time dateTime={at.toISOString()} style={muted}>
            {at.toLocaleString(locale, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </time>
        ) : null}
      </span>
      {text === null ? (
        <span style={words}>{comment.text}</span>
      ) : (
        <FieldTextarea
          data-testid="sheet-thread-reword"
          autoFocus
          value={text}
          aria-label={t(CARDS.comment)}
          style={entry}
          onChange={(e) => setText(e.currentTarget.value)}
        />
      )}
      <Buttons>
        {text === null ? (
          <button
            type="button"
            style={chrome.button}
            onClick={() => setText(comment.text)}
          >
            {t(CARDS.editComment)}
          </button>
        ) : (
          <button
            type="button"
            style={chrome.button}
            disabled={!text.trim()}
            onClick={keep}
          >
            {t(CARDS.keepComment)}
          </button>
        )}
        <button
          type="button"
          style={chrome.button}
          onClick={() => run(comments.delete(comment.id))}
        >
          {t(root ? CARDS.deleteThread : CARDS.deleteComment)}
        </button>
      </Buttons>
    </li>
  );
}

export function ThreadCard({
  session,
  comments,
  chrome,
}: {
  session: Pick<DataToolsApi, "closeDataCard">;
  comments: CellComments;
  chrome: CardChrome;
}) {
  const { t } = useStrings();
  const thread = comments.thread();
  const note = comments.note();
  const [text, setText] = useState("");
  const [name, setName] = useState(comments.author);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    session.closeDataCard();
    chrome.done();
  };
  const run = (r: SessionResult) => {
    setError(r.ok ? null : r.message);
    return r.ok;
  };
  const say = () => {
    if (!text.trim()) return setError(t(CARDS.enterComment));
    comments.setAuthor(name);
    if (!run(comments.say(text))) return;
    setText("");
    close();
  };
  return (
    <Card
      label={t(thread ? CARDS.comments : CARDS.newComment)}
      testId="sheet-comment-card"
      chrome={chrome}
      onCancel={close}
      onSubmit={say}
    >
      {note ? (
        <div data-testid="sheet-note" style={said}>
          <strong>{note.author || t(CARDS.note)}</strong>
          <span style={{ ...words, maxHeight: 160, overflowY: "auto" }}>
            {note.text}
          </span>
        </div>
      ) : null}
      {thread ? (
        <ul
          style={{
            listStyle: "none",
            margin: 0,
            padding: 0,
            display: "flex",
            flexDirection: "column",
            gap: 6,
            maxHeight: 260,
            overflowY: "auto",
          }}
        >
          {thread.comments.map((c, i) => (
            <Said
              key={c.id}
              comment={c}
              root={i === 0}
              comments={comments}
              chrome={chrome}
              run={run}
            />
          ))}
        </ul>
      ) : null}
      {thread?.resolved ? (
        <span style={muted}>{t(CARDS.threadResolved)}</span>
      ) : (
        <>
          <FieldTextarea
            data-testid="sheet-comment-text"
            autoFocus
            value={text}
            placeholder={t(thread ? CARDS.reply : CARDS.comment)}
            aria-label={t(thread ? CARDS.reply : CARDS.comment)}
            style={entry}
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
              e.preventDefault();
              e.stopPropagation();
              say();
            }}
          />
          <label style={group}>
            <span>{t(CARDS.yourName)}</span>
            <input
              data-testid="sheet-comment-author"
              value={name}
              autoComplete="name"
              placeholder={t(CARDS.nobody)}
              style={{ ...field, flex: 1 }}
              onChange={(e) => setName(e.currentTarget.value)}
            />
          </label>
        </>
      )}
      {error ? (
        <span role="alert" style={{ color: "#b42318" }}>
          {error}
        </span>
      ) : null}
      <Buttons>
        {thread ? (
          <button
            type="button"
            data-testid="sheet-thread-resolve"
            style={chrome.button}
            onClick={() => run(comments.resolve(!thread.resolved))}
          >
            {t(thread.resolved ? CARDS.reopenThread : CARDS.resolveThread)}
          </button>
        ) : null}
        <button type="button" style={chrome.button} onClick={close}>
          {t(thread ? CARDS.close : CARDS.cancel)}
        </button>
        {thread?.resolved ? null : (
          <button
            type="button"
            data-testid="sheet-comment-ok"
            style={chrome.button}
            onClick={say}
          >
            {t(thread ? CARDS.reply : CARDS.addComment)}
          </button>
        )}
      </Buttons>
    </Card>
  );
}
