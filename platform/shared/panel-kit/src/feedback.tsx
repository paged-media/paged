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

// The outcome of a panel action, shown in the panel.
//
//   · `StatusLine` is the line itself: one tone (ok, warn, error, info)
//     from the kit's status tokens, `role="status"` so assistive tech
//     reads it when it changes.
//   · `Refusal` is the error a panel shows under its header: what was
//     refused and why, that nothing changed, the remedy, and the technical
//     words behind Details (Direct Layout 11.33). A panel shows its OWN
//     refusal: the one its action got, in the editor that acted.
//   · `useActionFeedback` runs a panel action and keeps its refusal on
//     screen: a command that refuses says why through `host.log.warn`,
//     and a panel that left it there showed nothing where the user looks.

import type { BundleHost } from "@paged-media/plugin-api";
import * as React from "react";

import { defineMessages, useStrings } from "@paged-media/strings";

import { refusalText } from "./text";
import { color, font, status, type Tone } from "./tokens";

export const REFUSAL = defineMessages("refusal", {
  /** A write that did not apply and gave no reason of its own: the one
   *  wording for it. Say `unchanged` beside it only where that is true. */
  notMade: "The change couldn't be made.",
  unchanged: "Nothing changed.",
  details: "Details",
  dismiss: "Dismiss",
});

/** A computed attribute name as props (the compiler does not lower a
 *  computed key inside a component). */
function attrProps(attr: string | undefined): Record<string, string> {
  return attr ? { [attr]: "" } : {};
}

/** The look of a status line of `tone`: a bar in the tone's colour, the
 *  text in the panel's. */
export function statusLineStyle(tone: Tone): React.CSSProperties {
  return {
    margin: "6px 0",
    padding: "4px 6px",
    borderLeft: `2px solid ${status[tone]}`,
    font: `var(--dock-text, 14px)/1.4 ${font.sans}`,
    color: color.fg,
    overflowWrap: "anywhere",
  };
}

/** One line saying how an action went. Renders nothing for null text. */
export function StatusLine(props: {
  tone?: Tone;
  children?: React.ReactNode;
  /** A `data-*` attribute for tests. */
  attr?: string;
  style?: React.CSSProperties;
}): React.ReactElement | null {
  if (props.children == null || props.children === "") return null;
  const tone = props.tone ?? "info";
  const base = statusLineStyle(tone);
  return (
    <div
      role="status"
      data-tone={tone}
      style={props.style ? { ...base, ...props.style } : base}
      {...attrProps(props.attr)}
    >
      {props.children}
    </div>
  );
}

/** A refusal's way out: a button that runs it. */
export interface RefusalRemedy {
  label: string;
  run: () => void;
}

/**
 * The refusal a panel shows under its header. `text` says what was refused
 * and why ("Could not move the frame: the Artwork layer is locked.");
 * `unchanged` adds that nothing changed; `remedy` is the way out, as a
 * button; `details` holds the technical words (an engine message) behind
 * a Details disclosure, never in the sentence; `onDismiss` offers Dismiss.
 * With `text` alone it is the one error line it always was.
 */
export function Refusal(props: {
  text: string | null;
  attr?: string;
  unchanged?: boolean;
  remedy?: RefusalRemedy | null;
  details?: string | null;
  onDismiss?: (() => void) | null;
}): React.ReactElement | null {
  const strings = useStrings();
  const [open, setOpen] = React.useState(false);
  if (props.text === null) return null;
  const details = props.details ? props.details : null;
  const remedy = props.remedy ?? null;
  const dismiss = props.onDismiss ?? null;
  const structured =
    props.unchanged === true ||
    remedy !== null ||
    details !== null ||
    dismiss !== null;
  if (!structured)
    return (
      <StatusLine tone="error" attr={props.attr ?? "data-panel-refusal"}>
        {props.text}
      </StatusLine>
    );
  return (
    <StatusLine tone="error" attr={props.attr ?? "data-panel-refusal"}>
      <span data-refusal-what="" style={{ display: "block" }}>
        {props.text}
      </span>
      {props.unchanged === true ? (
        <span data-refusal-unchanged="" style={{ display: "block" }}>
          {strings.t(REFUSAL.unchanged)}
        </span>
      ) : null}
      {remedy !== null || details !== null || dismiss !== null ? (
        <span style={refusalActions}>
          {remedy !== null ? (
            <button
              type="button"
              data-refusal-remedy=""
              style={refusalButton}
              onClick={() => remedy.run()}
            >
              {remedy.label}
            </button>
          ) : null}
          {details !== null ? (
            <button
              type="button"
              data-refusal-details-toggle=""
              aria-expanded={open}
              style={{ ...refusalButton, color: color.mutedFg }}
              onClick={() => setOpen((o) => !o)}
            >
              {strings.t(REFUSAL.details)}
            </button>
          ) : null}
          {dismiss !== null ? (
            <button
              type="button"
              data-refusal-dismiss=""
              className="pg-text-button"
              onClick={() => dismiss()}
            >
              {strings.t(REFUSAL.dismiss)}
            </button>
          ) : null}
        </span>
      ) : null}
      {open && details !== null ? (
        <pre data-refusal-details="" style={refusalDetails}>
          {details}
        </pre>
      ) : null}
    </StatusLine>
  );
}

const refusalActions: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 10,
  marginTop: 2,
};

const refusalButton: React.CSSProperties = {
  border: "none",
  background: "transparent",
  padding: 0,
  font: "inherit",
  fontWeight: 600,
  color: color.primary,
  cursor: "pointer",
};

const refusalDetails: React.CSSProperties = {
  margin: "4px 0 0",
  maxHeight: 120,
  overflow: "auto",
  whiteSpace: "pre-wrap",
  font: `var(--dock-text-2, 13px)/1.4 ${font.mono}`,
  color: color.mutedFg,
};

// ------------------------------------------------------------ the log tap

type Warn = (message: string, ...rest: unknown[]) => void;
interface WarnTap {
  listeners: Set<(message: string) => void>;
}
const taps = new WeakMap<object, WarnTap>();

/** Listen to `host.log.warn` without replacing the host object (commands
 *  key their caches on its identity). The tap forwards every call
 *  unchanged; null when the log cannot be tapped. */
function tapWarnings(host: BundleHost): WarnTap | null {
  const log = host.log as unknown as { warn: Warn };
  const known = taps.get(log);
  if (known) return known;
  const original = log.warn;
  if (typeof original !== "function") return null;
  const tap: WarnTap = { listeners: new Set() };
  try {
    log.warn = (message: string, ...rest: unknown[]) => {
      original.call(log, message, ...rest);
      for (const l of [...tap.listeners]) l(String(message));
    };
  } catch {
    return null;
  }
  taps.set(log, tap);
  return tap;
}

/** Run `work` and resolve with the first warning it logged, or the message
 *  of what it threw (also logged under `source`), or null. Outside the
 *  hook: the React Compiler does not compile a `try … finally` (editor
 *  ADR 229). */
async function firstWarning(
  host: BundleHost,
  source: string,
  work: () => Promise<unknown>,
): Promise<string | null> {
  const tap = tapWarnings(host);
  let first: string | null = null;
  const listen = (message: string) => {
    if (first === null) first = message;
  };
  tap?.listeners.add(listen);
  try {
    await work();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    host.log.warn(`${source}: ${message}`);
    if (first === null) first = message;
  } finally {
    tap?.listeners.delete(listen);
  }
  return first;
}

/**
 * Run panel actions and keep the last refusal on screen. `run(work)`
 * clears the previous message, runs the work, and shows the first warning
 * it logged (or the error it threw) as a sentence until the next action;
 * `details` keeps that warning's own words, for the Refusal's Details.
 * `after` runs once the work settled (the panel's reload). `source` names
 * the panel in the log line a thrown error leaves. The refusal is this
 * panel's, in this editor: another editor's warnings go to its own host.
 */
export function useActionFeedback(
  host: BundleHost,
  after: () => void,
  source = "panel",
): {
  refusal: string | null;
  details: string | null;
  run: (work: () => Promise<unknown>) => Promise<void>;
} {
  const [said, setSaid] = React.useState<{
    refusal: string;
    details: string;
  } | null>(null);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // eslint-disable-next-line no-restricted-syntax -- a hook's result: callers may compare it (ADR 229)
  const run = React.useCallback(
    async (work: () => Promise<unknown>) => {
      setSaid(null);
      const first = await firstWarning(host, source, work);
      if (mounted.current && first !== null)
        setSaid({ refusal: refusalText(first), details: first });
      after();
    },
    [host, after, source],
  );
  return {
    refusal: said?.refusal ?? null,
    details: said?.details ?? null,
    run,
  };
}
