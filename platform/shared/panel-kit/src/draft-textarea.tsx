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

// A multi-line text field that keeps what the user typed (Direct Layout
// DL-11.04, "Multiline text"): a description, a note, a source.
//
//   · The draft is the user's until it is saved: a new value from outside
//     replaces it only while nothing is typed, and a save that fails keeps
//     it (line breaks and all) with a message that says so and offers to
//     try again. A retry saves the draft once.
//   · Enter inserts a line break; Cmd/Ctrl+Enter or leaving the field
//     saves; Escape puts the saved text back.
//   · While an input method composes, no key is the field's: Enter
//     completes the composition, and Escape cancels it, as the platform
//     does. No key reaches the canvas's shortcuts while typing.
//
// `onCommit` answers whether the text was saved: `false`, a reason (a
// string) or a rejection means it was not.

import * as React from "react";
import { defineMessages, useStrings } from "@paged-media/strings";

import { useFieldName } from "./labels";
import { color, font, status } from "./tokens";

const M = defineMessages("panelDraft", {
  notSaved: "Not saved. Your text is kept: try again, or press Escape.",
  retry: "Try again",
});

/** What a save answered: true / nothing for saved, false or a reason for
 *  not. */
export type DraftCommitResult = boolean | string | void;

export type DraftTextareaProps = {
  /** The saved text. */
  value: string;
  /** Save `text`. */
  onCommit: (text: string) => DraftCommitResult | Promise<DraftCommitResult>;
} & Omit<
  React.TextareaHTMLAttributes<HTMLTextAreaElement>,
  "value" | "defaultValue" | "onChange"
>;

/** A key event of an input method's composition (Safari reports 229
 *  without `isComposing` for the key that ends one). */
function composing(e: React.KeyboardEvent): boolean {
  return e.nativeEvent.isComposing || e.keyCode === 229;
}

/** Run `save` and answer null for saved or the reason it was not. Outside
 *  the component: a promise chain, never a `try … finally` (editor ADR
 *  229). */
function attempt(
  save: () => DraftCommitResult | Promise<DraftCommitResult>,
): Promise<string | null | false> {
  return Promise.resolve()
    .then(save)
    .then(
      (r) => (r === false ? false : typeof r === "string" ? r : null),
      () => false as const,
    );
}

/** A multi-line text field that keeps its draft through composition and a
 *  failed save. */
export function DraftTextarea(props: DraftTextareaProps): React.ReactElement {
  const { value, onCommit, onBlur, onKeyDown, disabled, ...rest } = props;
  const strings = useStrings();
  const named = useFieldName(rest);
  const messageId = React.useId();
  const [draft, setDraft] = React.useState(value);
  // The text the field last knew as saved: a draft equal to it is clean.
  const [committed, setCommitted] = React.useState(value);
  const [seen, setSeen] = React.useState(value);
  const [failure, setFailure] = React.useState<string | null>(null);
  const saving = React.useRef(false);

  // A new saved value from outside (an undo, another editor) replaces a
  // clean draft and leaves a typed one alone (React's pattern for state
  // that follows a prop).
  if (value !== seen) {
    setSeen(value);
    if (draft === committed && failure === null) {
      setDraft(value);
      setCommitted(value);
    }
  }

  const save = () => {
    if (disabled || saving.current) return;
    const text = draft;
    if (text === committed && failure === null) return;
    saving.current = true;
    void attempt(() => onCommit(text)).then((outcome) => {
      saving.current = false;
      if (outcome === null) {
        setCommitted(text);
        setFailure(null);
      } else {
        setFailure(outcome === false ? strings.t(M.notSaved) : outcome);
      }
    });
  };

  const restore = () => {
    setDraft(value);
    setCommitted(value);
    setSeen(value);
    setFailure(null);
  };

  return (
    <div
      data-draft-textarea=""
      style={{ display: "flex", flexDirection: "column" }}
    >
      <textarea
        {...rest}
        {...named}
        disabled={disabled}
        value={draft}
        aria-invalid={failure !== null ? true : undefined}
        aria-describedby={
          failure !== null ? messageId : rest["aria-describedby"]
        }
        data-draft-dirty={draft !== committed ? "" : undefined}
        data-draft-failed={failure !== null ? "" : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => {
          onBlur?.(e);
          save();
        }}
        onKeyDown={(e) => {
          // Typing here is never a canvas shortcut.
          e.stopPropagation();
          onKeyDown?.(e);
          if (e.defaultPrevented || composing(e)) return;
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            save();
          } else if (e.key === "Escape") {
            e.preventDefault();
            restore();
          }
        }}
      />
      {failure !== null ? (
        <div
          id={messageId}
          role="alert"
          data-draft-failure=""
          style={{
            display: "flex",
            alignItems: "baseline",
            gap: 8,
            marginTop: 4,
            font: `11px/1.4 ${font.sans}`,
            color: status.error,
          }}
        >
          <span>{failure}</span>
          <button
            type="button"
            data-draft-retry=""
            onClick={save}
            style={{
              font: `11px/1.4 ${font.sans}`,
              color: color.fg,
              background: "transparent",
              border: `1px solid ${color.border}`,
              borderRadius: 4,
              padding: "0 6px",
              cursor: "pointer",
            }}
          >
            {strings.t(M.retry)}
          </button>
        </div>
      ) : null}
    </div>
  );
}
