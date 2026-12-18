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

// The sign-off question (editor ADR 1246): who signs, what they say and the
// release's name. It names the plug-in when one asks. Cancel, Escape and the
// backdrop sign nothing.

import { useState, type CSSProperties } from "react";
import { color, font, radius, status } from "@paged-media/panel-kit";
import {
  ModalDialog,
  ModalDialogTitle,
  useEscapeHandler,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

import { releaseName, type PendingSignOff } from "./sign-off-state";

const M = defineMessages("app.signOffDialog", {
  title: "Sign off the publication",
  asks: "{plugin} asks you to sign this publication off.",
  intro:
    "Your name approves the publication contract for the pages as they are now.",
  second:
    "The contract asks for two people. The second signs the same pages; a change to a page in between starts again.",
  signedBy: "Signed so far: {names}.",
  status: "Approval status",
  revision: "Revision · {revision}",
  required: "Required reviewers · {count}",
  approvalsNone: "Approvals of these pages · none yet",
  approvals: "Approvals of these pages · {count} of {required}",
  retired:
    "Approved before the pages changed: {names}. That approval no longer counts and must be given again.",
  other:
    "The contract does not ask for these, and they stay as they are: {errors}",
  by: "Your name",
  unverified: "Recorded as typed; the editor does not check who you are.",
  note: "Note",
  release: "Release name",
  releaseHint: "The approved document is kept in the library under this name.",
  cancel: "Cancel",
  sign: "Sign off",
});

export function SignOffForm({ pending }: { pending: PendingSignOff }) {
  const { t } = useStrings();
  const [by, setBy] = useState("");
  const [note, setNote] = useState(pending.note);
  const [release, setRelease] = useState(pending.release ?? "");
  const cancel = (): void => pending.answer(null);
  useEscapeHandler({
    id: "paged.signOff",
    tier: "modal",
    isActive: () => true,
    resolve: () => cancel(),
  });
  const ready =
    by.trim() !== "" &&
    (pending.release === null || releaseName(release) !== "");
  return (
    <ModalDialog
      onClose={cancel}
      dismissOnOutside
      data-sign-off=""
      style={frame}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready)
            pending.answer({
              by: by.trim(),
              note,
              release: pending.release === null ? null : releaseName(release),
            });
        }}
      >
        <ModalDialogTitle
          id="sign-off-title"
          style={{ margin: "0 0 4px", fontSize: 15 }}
        >
          {t(M.title)}
        </ModalDialogTitle>
        {pending.requester && (
          <p data-sign-off-requester="" style={words}>
            {t(M.asks, { plugin: pending.requester })}
          </p>
        )}
        <p style={words}>{t(M.intro)}</p>
        <dl data-sign-off-status="" style={statusList}>
          <dt style={statusHead}>{t(M.status)}</dt>
          <dd data-sign-off-revision="" style={statusRow}>
            {t(M.revision, { revision: pending.revision })}
          </dd>
          <dd data-sign-off-required="" style={statusRow}>
            {t(M.required, { count: pending.secondPerson ? 2 : 1 })}
          </dd>
          <dd data-sign-off-approvals="" style={statusRow}>
            {pending.signedBy.length === 0
              ? t(M.approvalsNone)
              : t(M.approvals, {
                  count: pending.signedBy.length,
                  required: pending.secondPerson ? 2 : 1,
                })}
          </dd>
        </dl>
        {pending.retired.length > 0 && (
          <p data-sign-off-retired="" style={{ ...words, color: status.warn }}>
            {t(M.retired, { names: pending.retired.join(", ") })}
          </p>
        )}
        {pending.secondPerson && (
          <p data-sign-off-second="" style={words}>
            {t(M.second)}
            {pending.signedBy.length > 0 &&
              ` ${t(M.signedBy, { names: pending.signedBy.join(", ") })}`}
          </p>
        )}
        {pending.otherErrors.length > 0 && (
          <p data-sign-off-other="" style={{ ...words, color: status.warn }}>
            {t(M.other, { errors: pending.otherErrors.join("; ") })}
          </p>
        )}
        <label style={label}>
          {t(M.by)}
          <input
            data-sign-off-by=""
            autoFocus
            value={by}
            maxLength={80}
            aria-describedby="sign-off-unverified"
            onChange={(e) => setBy(e.target.value)}
            style={field}
          />
        </label>
        <p id="sign-off-unverified" style={hint}>
          {t(M.unverified)}
        </p>
        <label style={label}>
          {t(M.note)}
          <input
            data-sign-off-note=""
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
            style={field}
          />
        </label>
        {pending.release !== null && (
          <>
            <label style={label}>
              {t(M.release)}
              <input
                data-sign-off-release=""
                value={release}
                maxLength={120}
                aria-describedby="sign-off-release-hint"
                onChange={(e) => setRelease(e.target.value)}
                style={field}
              />
            </label>
            <p id="sign-off-release-hint" style={hint}>
              {t(M.releaseHint)}
            </p>
          </>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" data-sign-off-cancel="" onClick={cancel}>
            {t(M.cancel)}
          </button>
          <button type="submit" data-sign-off-sign="" disabled={!ready}>
            {t(M.sign)}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}

const frame: CSSProperties = {
  font: `13px/1.5 ${font.sans}`,
  width: "min(460px, 92vw)",
  maxHeight: "82vh",
  overflow: "auto",
  padding: 20,
  borderRadius: radius.lg,
  border: `1px solid ${color.border}`,
  background: color.elevated,
  color: color.fg,
  boxShadow: "0 16px 48px rgba(0,0,0,0.5)",
};
const words: CSSProperties = { margin: "0 0 10px", color: color.mutedFg };
const statusList: CSSProperties = {
  margin: "0 0 10px",
  padding: "8px 10px",
  borderRadius: radius.md,
  border: `1px solid ${color.border}`,
};
const statusHead: CSSProperties = { fontWeight: 600, margin: "0 0 2px" };
const statusRow: CSSProperties = {
  margin: 0,
  color: color.mutedFg,
  fontVariantNumeric: "tabular-nums",
};
const hint: CSSProperties = {
  margin: "4px 0 10px",
  fontSize: 12,
  color: color.mutedFg,
};
const label: CSSProperties = { display: "block", color: color.mutedFg };
const field: CSSProperties = {
  display: "block",
  width: "100%",
  marginTop: 4,
  padding: "7px 10px",
  borderRadius: 7,
  border: `1px solid ${color.border}`,
  background: color.bg,
  color: color.fg,
  font: `13px ${font.sans}`,
  boxSizing: "border-box",
};
