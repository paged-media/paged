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

// Confirming an action that cannot be undone (Direct Layout 11.34; ADR 233
// §1, amended 2026-12-17, see ADR 1248). The first click asks, in the
// panel, beside the button: a stable confirmation that names the target,
// says what survives, and starts with focus on the safe choice, Cancel. It
// does not lapse (the old armed second click expired after four seconds,
// and a second click on the button itself was the unsafe default). Escape
// or Cancel puts focus back on the button and changes nothing. The action
// runs only from the confirmation's own button, and only after the
// caller's re-check still holds (the same target, the same count; a
// re-check may ask the engine, and the action waits for its answer); a
// confirmation belongs to its target: when the target changes it is gone,
// and it never runs against the new one. Never `window.confirm`.
//
// `ConfirmButton` is the button with its confirmation for one action;
// `useConfirm` is the keyed state for a panel that draws its own buttons
// (a sheet's delete and its replace), with `dialogFor(key)` to place each
// confirmation beside its button.

import * as React from "react";

import { defineMessages, useStrings } from "@paged-media/strings";

import { color, font, radius, space, status } from "./tokens";

export const CONFIRM = defineMessages("panelConfirm", {
  question: "This cannot be undone.",
  action: "Delete",
  cancel: "Cancel",
});

/** What a confirmation says and checks. */
export interface ConfirmRequest {
  /** The question, naming the target ("Delete the symbol Arrow?").
   *  Default "This cannot be undone." */
  question?: React.ReactNode;
  /** What survives and what goes ("Its 3 instances become plain
   *  artwork."). */
  details?: React.ReactNode;
  /** The destructive button's words ("Delete", "Replace"). */
  action?: string;
  /** Asked again when the action is confirmed: null while the target is
   *  still the one asked about (its identity, its count); otherwise why
   *  not, said in the confirmation, and the action does not run. It may
   *  answer later (a count read again from the engine): the action
   *  waits, and runs only if the confirmation is still open then. */
  recheck?: () => string | null | Promise<string | null>;
}

/** Focus the safe choice when the confirmation opens. Module-level, so
 *  the ref is the same function on every render and runs once. */
const focusOnMount = (el: HTMLButtonElement | null) => el?.focus();

/** The confirmation itself, inline in the panel. */
export function ConfirmDialog(props: {
  request: ConfirmRequest;
  onCancel: () => void;
  onConfirm: () => void;
  /** Why the last confirm did not run (the re-check failed). */
  refusal?: string | null;
  /** The re-check is under way: the action cannot be taken twice. */
  checking?: boolean;
}): React.ReactElement {
  const strings = useStrings();
  const { request, onCancel, onConfirm } = props;
  const id = React.useId();
  const action = request.action ?? strings.t(CONFIRM.action);
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
      return;
    }
    // Focus stays on the confirmation's two choices until one is taken.
    if (e.key === "Tab") {
      const buttons = [
        ...e.currentTarget.querySelectorAll<HTMLButtonElement>(
          "[data-confirm-cancel], [data-confirm-action]",
        ),
      ];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next =
        (at + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
      e.preventDefault();
      buttons[next]?.focus();
    }
  };
  return (
    <div
      role="alertdialog"
      aria-modal="false"
      aria-labelledby={`${id}-q`}
      aria-describedby={request.details ? `${id}-d` : undefined}
      data-confirm-dialog=""
      onKeyDown={onKeyDown}
      style={{
        display: "flex",
        flexDirection: "column",
        // On its own line in a wrapping row of buttons.
        flexBasis: "100%",
        boxSizing: "border-box",
        gap: space[2],
        marginTop: space[1],
        padding: space[2],
        border: `1px solid ${status.error}`,
        borderRadius: radius.md,
        background: color.elevated,
        color: color.fg,
        fontFamily: font.sans,
        fontSize: "var(--dock-text, 14px)",
      }}
    >
      <div id={`${id}-q`} style={{ fontWeight: 600 }}>
        {request.question ?? strings.t(CONFIRM.question)}
      </div>
      {request.details ? (
        <div id={`${id}-d`} style={{ color: color.mutedFg }}>
          {request.details}
        </div>
      ) : null}
      {props.refusal ? (
        <div
          role="alert"
          data-confirm-refusal=""
          style={{ color: status.error }}
        >
          {props.refusal}
        </div>
      ) : null}
      <div
        style={{ display: "flex", gap: space[2], justifyContent: "flex-end" }}
      >
        <button
          type="button"
          ref={focusOnMount}
          data-confirm-cancel=""
          onClick={onCancel}
        >
          {strings.t(CONFIRM.cancel)}
        </button>
        <button
          type="button"
          data-confirm-action=""
          aria-disabled={props.checking ? true : undefined}
          aria-busy={props.checking ? true : undefined}
          onClick={() => {
            if (!props.checking) onConfirm();
          }}
          style={{ color: status.error }}
        >
          {action}
        </button>
      </div>
    </div>
  );
}

/** A pending confirmation: its key, the action, what it asks, the target
 *  it was asked about and where focus goes back to. */
interface Pending {
  /** This asking, apart from an earlier one of the same key. */
  id: number;
  key: string;
  run: () => void;
  request: ConfirmRequest;
  target: string | undefined;
  returnTo: HTMLElement | null;
  refusal: string | null;
  /** A re-check is under way. */
  checking: boolean;
}

/** Whether a re-check answered later. */
function isPromise(
  value: string | null | Promise<string | null>,
): value is Promise<string | null> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

export interface Confirm {
  /** The key whose confirmation is open, or null. */
  armed: string | null;
  /** Ask before running `run` (opening the confirmation of `key`; asking
   *  again for an open key keeps it open, it never runs the action).
   *  `from` is the button that asked, where focus goes back to (default:
   *  the focused element). */
  confirm(
    key: string,
    run: () => void,
    request?: ConfirmRequest,
    from?: HTMLElement,
  ): void;
  /** Close the open confirmation without running anything. */
  disarm(): void;
  /** The confirmation of `key`, to render beside its button; null when
   *  `key`'s is not open. */
  dialogFor(key: string): React.ReactElement | null;
}

/** The confirmations of a panel's irreversible buttons, one open at a
 *  time. `target` is what the panel acts on (the selected show, the open
 *  workbook): a confirmation asked about one target closes when it
 *  changes, and is never carried over to the next. */
export function useConfirm(options: { target?: string } = {}): Confirm {
  const target = options.target;
  const [pending, setPending] = React.useState<Pending | null>(null);
  // A confirmation belongs to its target: a new target closes it, during
  // render, so no frame ever shows it against the new one.
  const [seenTarget, setSeenTarget] = React.useState(target);
  if (seenTarget !== target) {
    setSeenTarget(target);
    if (pending !== null) setPending(null);
  }
  const open = pending !== null && pending.target === target ? pending : null;
  // The confirmation open now, for a re-check that answers later: it acts
  // only if the same asking is still open.
  const openRef = React.useRef<Pending | null>(null);
  React.useLayoutEffect(() => {
    openRef.current = open;
  });
  const asked = React.useRef(0);

  const close = (back: boolean) => {
    const returnTo = open?.returnTo ?? null;
    setPending(null);
    if (back && returnTo?.isConnected) returnTo.focus();
  };
  return {
    armed: open?.key ?? null,
    confirm(key, run, request = {}, from) {
      if (open?.key === key) return;
      const active = from ?? document.activeElement;
      asked.current += 1;
      setPending({
        id: asked.current,
        key,
        run,
        request,
        target,
        returnTo: active instanceof HTMLElement ? active : null,
        refusal: null,
        checking: false,
      });
    },
    disarm() {
      close(false);
    },
    dialogFor(key) {
      if (open === null || open.key !== key) return null;
      return (
        <ConfirmDialog
          request={open.request}
          refusal={open.refusal}
          checking={open.checking}
          onCancel={() => close(true)}
          onConfirm={() => {
            const verdict = open.request.recheck?.() ?? null;
            const settle = (refusal: string | null) => {
              const now = openRef.current;
              // Closed, or asked again, while the answer was on its way.
              if (now === null || now.id !== open.id) return;
              if (refusal !== null) {
                setPending({ ...now, refusal, checking: false });
                return;
              }
              setPending(null);
              if (now.returnTo?.isConnected) now.returnTo.focus();
              now.run();
            };
            if (!isPromise(verdict)) {
              settle(verdict);
              return;
            }
            setPending({ ...open, refusal: null, checking: true });
            void verdict.then(settle, (e: unknown) =>
              settle(e instanceof Error ? e.message : String(e)),
            );
          }}
        />
      );
    },
  };
}

export type ConfirmButtonProps = {
  /** What the button says. */
  label: React.ReactNode;
  /** The confirmation's destructive button (default "Delete"). */
  confirmLabel?: string;
  /** The question, naming the target. */
  question?: React.ReactNode;
  /** What survives and what goes. */
  details?: React.ReactNode;
  /** The target's identity: the confirmation closes when it changes. */
  target?: string;
  /** Asked again on confirm (see `ConfirmRequest.recheck`). */
  recheck?: () => string | null | Promise<string | null>;
  /** The action, run from the confirmation. */
  onConfirm: () => void;
  /** Why it cannot act now, in words: it stays focusable,
   *  `aria-disabled`, described by the reason, and asks nothing (as
   *  `IconButton`'s `unavailable`, Direct Layout §32). */
  unavailable?: string | null;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick">;

/** A button for one action that cannot be undone, and its confirmation
 *  beside it. It carries `data-armed="true"` and `aria-expanded` while
 *  the confirmation is open. */
export function ConfirmButton(props: ConfirmButtonProps): React.ReactElement {
  const {
    label,
    confirmLabel,
    question,
    details,
    target,
    recheck,
    onConfirm,
    style,
    unavailable,
    ...rest
  } = props;
  const confirm = useConfirm({ target });
  const on = confirm.armed !== null;
  const whyId = React.useId();
  const off = unavailable != null && unavailable !== "";
  const described = [rest["aria-describedby"], off ? whyId : undefined]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <button
        type="button"
        {...rest}
        aria-disabled={off ? true : rest["aria-disabled"]}
        aria-describedby={described === "" ? undefined : described}
        data-unavailable={off ? "" : undefined}
        data-armed={on ? "true" : "false"}
        aria-expanded={on}
        style={on ? { ...style, color: status.error } : style}
        onClick={(e) =>
          !off &&
          confirm.confirm(
            "confirm",
            onConfirm,
            {
              question,
              details,
              ...(confirmLabel !== undefined ? { action: confirmLabel } : {}),
              ...(recheck ? { recheck } : {}),
            },
            e.currentTarget,
          )
        }
      >
        {label}
      </button>
      {off ? (
        <span id={whyId} hidden data-unavailable-reason="">
          {unavailable}
        </span>
      ) : null}
      {confirm.dialogFor("confirm")}
    </>
  );
}
