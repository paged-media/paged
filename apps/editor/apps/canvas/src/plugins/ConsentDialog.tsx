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

// D-03 — the data-source-consent prompt. Renders the pending request from the
// consent controller (origins + purpose), lets the user grant a per-origin
// subset, and resolves the SDK door. Dismissing (Esc / backdrop / Deny) denies
// every origin — default-deny is the dismissal, never a hidden grant.
//
// Direct Layout 13.24: it names the requester, each origin and how long a
// grant lasts (until the document closes, or remembered for the document
// where the editor can know it again). Every origin starts unchecked and
// Deny starts with focus, so Enter on an unread prompt denies. The prompt
// is the requesting editor's: its Escape answers it, and another editor on
// the page keeps its own prompt and its own grants.
//
// Self-contained on purpose: the backend lives at the app layer (main.tsx wires
// `hostOptions.consent`), so the prompt does too, styled with the brand tokens
// the rest of the app uses rather than reaching across into shell-internal UI.

import { useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import {
  reachableOrigin,
  type ConsentController,
  type PendingConsent,
} from "./plugin-consent";
import { color, font, radius } from "@paged-media/panel-kit";
import {
  ModalDialog,
  ModalDialogTitle,
  useEscapeHandler,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";
import { KitCheckbox } from "@paged-media/ui";

const M = defineMessages("app.consentDialog", {
  title: "Allow network access?",
  intro: "A plugin wants to reach the origins below.",
  blocked:
    "This editor's network policy does not admit this origin. Allowing it " +
    "records your consent, but requests to it stay blocked until the " +
    "deployment lists it.",
  requester: "Requested by {requester}",
  unknownRequester: "a plugin",
  duration: "Duration",
  forSession: "Until this document closes",
  remember: "Remember for this document",
  rememberWhy:
    "This document was not opened from a file or the library, so the " +
    "permission lasts until it is closed.",
  deny: "Deny",
  allow: "Allow",
  allowCount: "Allow {count}",
});

export function ConsentDialog({
  controller,
}: {
  controller: ConsentController;
}) {
  const pending = useSyncExternalStore(
    controller.subscribe,
    controller.current,
    controller.current,
  );
  return pending ? <ConsentPrompt key={pending.id} pending={pending} /> : null;
}

function ConsentPrompt({ pending }: { pending: PendingConsent }) {
  // Default-deny posture: nothing is pre-checked. The user opts each origin in.
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [remember, setRemember] = useState(false);
  const strings = useStrings();

  const deny = (): void => pending.decide({ granted: [], remember: false });
  const allow = (): void => pending.decide({ granted: [...checked], remember });

  // Esc denies (the safe default for an un-acknowledged prompt): the modal
  // tier of the Escape arbiter (ADR 1207), so only this editor's Escape
  // answers it and nothing else acts on that press.
  useEscapeHandler({
    id: "paged.consent",
    tier: "modal",
    isActive: () => true,
    resolve: () => deny(),
  });

  const toggle = (origin: string): void =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(origin)) next.delete(origin);
      else next.add(origin);
      return next;
    });

  return (
    <ModalDialog
      onClose={deny}
      dismissOnOutside
      data-testid="consent-dialog"
      onOpenAutoFocus={(e) => {
        // Deny starts with focus (13.24): nothing is granted by a reflex.
        const target = (
          e.currentTarget as HTMLElement
        ).querySelector<HTMLElement>('[data-testid="consent-deny"]');
        if (target) {
          e.preventDefault();
          target.focus();
        }
      }}
      style={{
        font: `var(--dock-text)/1.5 ${font.sans}`,
        width: "min(440px, 92vw)",
        maxHeight: "82vh",
        overflow: "auto",
        padding: 20,
        borderRadius: radius.lg,
        border: `1px solid ${color.border}`,
        background: color.elevated,
        color: color.fg,
        boxShadow: "0 16px 48px rgba(0,0,0,0.5)",
      }}
    >
      <ModalDialogTitle
        id="consent-title"
        style={{ margin: "0 0 4px", fontSize: "var(--dock-text)" }}
      >
        {strings.t(M.title)}
      </ModalDialogTitle>
      <p style={{ margin: "0 0 4px", color: color.mutedFg }}>
        {strings.t(M.intro)}{" "}
        <strong style={{ color: color.fg }}>{pending.purpose}</strong>
      </p>
      <p
        data-testid="consent-requester"
        style={{ margin: "0 0 14px", color: color.mutedFg }}
      >
        {strings.t(M.requester, {
          requester: pending.requester || strings.t(M.unknownRequester),
        })}
      </p>

      <ul
        data-testid="consent-origins"
        style={{
          listStyle: "none",
          margin: "0 0 14px",
          padding: 0,
          display: "grid",
          gap: 6,
        }}
      >
        {pending.origins.map((origin) => (
          <li key={origin}>
            <KitCheckbox
              data-testid="consent-origin"
              data-origin={origin}
              checked={checked.has(origin)}
              onChange={() => toggle(origin)}
              labelProps={{
                style: {
                  display: "flex",
                  gap: 8,
                  alignItems: "center",
                  padding: "6px 8px",
                  borderRadius: 6,
                  border: `1px solid ${color.border}`,
                  background: color.bg,
                  cursor: "pointer",
                },
              }}
            >
              <code style={{ font: `var(--dock-text) ${font.mono}` }}>
                {origin}
              </code>
            </KitCheckbox>
            {reachableOrigin(origin) ? null : (
              <p
                data-testid="consent-origin-blocked"
                data-origin={origin}
                style={{
                  margin: "4px 0 0 8px",
                  fontSize: "var(--dock-text-2)",
                  color: color.mutedFg,
                }}
              >
                {strings.t(M.blocked)}
              </p>
            )}
          </li>
        ))}
      </ul>

      <fieldset
        data-testid="consent-duration"
        style={{ border: "none", margin: "0 0 16px", padding: 0 }}
      >
        <legend style={{ padding: 0, marginBottom: 4, fontWeight: 600 }}>
          {strings.t(M.duration)}
        </legend>
        <label style={durationStyle}>
          <input
            type="radio"
            name={`consent-duration-${pending.id}`}
            data-testid="consent-session"
            checked={!(remember && pending.rememberable)}
            onChange={() => setRemember(false)}
          />
          {strings.t(M.forSession)}
        </label>
        <label style={durationStyle}>
          <input
            type="radio"
            name={`consent-duration-${pending.id}`}
            data-testid="consent-remember"
            checked={remember && pending.rememberable}
            disabled={!pending.rememberable}
            aria-describedby={
              pending.rememberable ? undefined : "consent-remember-why"
            }
            onChange={(e) => setRemember(e.target.checked)}
          />
          {strings.t(M.remember)}
        </label>
      </fieldset>
      {pending.rememberable ? null : (
        // Editor ADR 264: a grant is remembered under the identity the
        // editor gives a document it can recognise again.
        <p
          id="consent-remember-why"
          data-testid="consent-remember-why"
          style={{ margin: "-8px 0 16px", color: color.mutedFg }}
        >
          {strings.t(M.rememberWhy)}
        </p>
      )}

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button
          type="button"
          data-testid="consent-deny"
          onClick={deny}
          style={btnStyle(false)}
        >
          {strings.t(M.deny)}
        </button>
        <button
          type="button"
          data-testid="consent-allow"
          onClick={allow}
          disabled={checked.size === 0}
          style={btnStyle(true, checked.size === 0)}
        >
          {checked.size > 0
            ? strings.t(M.allowCount, { count: checked.size })
            : strings.t(M.allow)}
        </button>
      </div>
    </ModalDialog>
  );
}

const durationStyle: CSSProperties = {
  display: "flex",
  gap: 8,
  alignItems: "center",
  color: color.mutedFg,
};

function btnStyle(primary: boolean, disabled = false): CSSProperties {
  return {
    padding: "7px 14px",
    borderRadius: 7,
    fontSize: "var(--dock-text)",
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.5 : 1,
    border: `1px solid ${color.border}`,
    background: primary ? color.primary : "transparent",
    color: primary ? color.primaryFg : color.fg,
  };
}
