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

// Contained errors: a panel or a dialog that throws while it renders is
// caught where it stands, so the rest of the editor keeps working (the
// canvas, the other panels, Save). The shell's root boundary
// (`PagedShell`) stays the last net; these are the first.
//
//   · a PANEL shows the failure in its own place, with "Try again" (the
//     panel is rendered anew) and the error's message behind Details;
//   · a DIALOG has no place of its own once it has thrown (its markup is a
//     portal): it closes, and the failure goes to the feedback channel
//     with "Try again" as its remedy;
//   · a part that loads when first shown (`Deferred`) and whose files do
//     not arrive closes the same way;
//   · what a plug-in draws on the canvas (`ContributionErrorBoundary`: an
//     overlay, a frame's live surface, its bar, a balloon) disappears, and
//     the feedback channel says so with "Try again"; a module view that
//     stands in for the canvas shows the failure in its place;
//   · a tool that throws is no React part: the gesture spine drops it, and
//     `reportToolFailure` says so.
//
// All record the crash in the journal the way the root boundary does:
// the boundary's label and the error's kind, never its message.

import React from "react";
import { errorIdent, identOf, journal } from "@paged-media/client";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import { useEditorScope, type EditorScope } from "../state/editor-scope";
import {
  FEEDBACK_STRINGS,
  operationFeedbackOf,
} from "../state/operation-feedback";
import { PartLoadError } from "./lazy-part";

const M = defineMessages("shell.containedError", {
  panelTitle: "{panel} stopped working.",
  panelBody:
    "An error occurred in this panel. The rest of the editor keeps working.",
  viewBody:
    "An error occurred in this view. The rest of the editor keeps working.",
  retry: "Try again",
  partTitle: "{panel} could not be loaded.",
  partBody:
    "Its files did not arrive. Check the connection, then try again; if Paged was updated meanwhile, save and reload. The rest of the editor keeps working.",
  partAction: "load this part of the editor",
  partReason:
    "its files did not arrive. Check the connection, then try again; if Paged was updated meanwhile, save and reload",
  dialogAction: "show {dialog}",
  dialogReason: "an error occurred in it. The rest of the editor keeps working",
  contributionReason: "an error occurred. The rest of the editor keeps working",
  overlayAction: "show some marks over the page",
  balloonAction: "show some balloons beside the page",
  frameSurfaceAction: "show the live view of this frame",
  frameSurfaceBarAction: "show the bar of this frame",
  toolAction: "use the tool “{tool}”",
  toolReason:
    "an error occurred in it, so another tool was taken. The rest of the editor keeps working",
  exportDialog: "the export dialog",
  newDocumentDialog: "the new document dialog",
  replacePrompt: "the unsaved changes prompt",
  recoveryPrompt: "the recovery prompt",
  commandPalette: "the command palette",
  saveDialog: "the save dialog",
  settingsDialog: "the Settings window",
});

/** The names of the shell's own dialogs, for `DialogErrorBoundary`. */
export const DIALOG_NAMES = {
  exportDialog: M.exportDialog,
  newDocumentDialog: M.newDocumentDialog,
  replacePrompt: M.replacePrompt,
  recoveryPrompt: M.recoveryPrompt,
  commandPalette: M.commandPalette,
  saveDialog: M.saveDialog,
  settingsDialog: M.settingsDialog,
} as const;

interface BoundaryProps {
  label: string;
  /** Called once per caught error, after it is recorded. */
  onCaught?: (error: Error, retry: () => void) => void;
  fallback: (error: Error, retry: () => void) => React.ReactNode;
  /** The errors that are this boundary's; absent, every one. */
  only?: (error: Error) => boolean;
  children?: React.ReactNode;
}

/** A contained crash on record: the console has the error, the journal the
 *  label and the error's kind. */
function recordCrash(label: string, error: unknown): void {
  // eslint-disable-next-line no-console
  console.error(`[${label}] caught:`, error);
  journal.record({
    code: "shell.panel.crash",
    severity: "error",
    data: {
      // The journal's identifiers end at 64 characters; the front of a
      // plug-in's id is the plug-in's name.
      label: identOf(label.slice(0, 64)) ?? "unknown",
      error: errorIdent(error),
    },
  });
}

/** The boundary itself: a class, as React requires of one. */
class Boundary extends React.Component<BoundaryProps, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  retry = () => {
    askAgain(this.state.error);
    this.setState({ error: null });
  };
  override componentDidCatch(error: Error) {
    if (this.props.only && !this.props.only(error)) return;
    recordCrash(this.props.label, error);
    this.props.onCaught?.(error, this.retry);
  }
  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    // Not this boundary's: the next one out has it.
    if (this.props.only && !this.props.only(error)) throw error;
    return this.props.fallback(error, this.retry);
  }
}

/** A part whose files did not arrive asks for them again on its next
 *  mount. */
function askAgain(error: Error | null): void {
  if (error instanceof PartLoadError) error.again();
}

/** The place of a part that loads when it is first shown and is no panel: a
 *  dialog, a flyout, marks over the page. Empty while it loads; when its
 *  files do not arrive the part is closed (`onFailed`), the feedback channel
 *  says so, and the next time it is shown asks for them again. An error of
 *  the part itself is not caught here. */
export function Deferred({
  onFailed,
  children,
}: {
  onFailed?: () => void;
  children: React.ReactNode;
}) {
  const scope = useEditorScope();
  const strings = useStrings();
  return (
    <Boundary
      label="part"
      only={(error) => error instanceof PartLoadError}
      onCaught={(error) => {
        askAgain(error);
        operationFeedbackOf(scope).report({
          action: strings.t(M.partAction),
          outcome: "recoverable-failure",
          reason: strings.t(M.partReason),
          detail: error.message,
          source: "paged.shell",
          key: "paged.shell|part",
        });
        onFailed?.();
      }}
      fallback={() => null}
    >
      <React.Suspense fallback={null}>{children}</React.Suspense>
    </Boundary>
  );
}

/** The failure in the place of what threw: what stopped, "Try again", and
 *  the error's message behind Details. */
function ContainedNotice({
  id,
  name,
  body,
  error,
  onRetry,
  onClose,
}: {
  id: string;
  name: string;
  /** What it was, when its code threw (a part whose files did not arrive
   *  has its own words). */
  body: string;
  error: Error;
  onRetry: () => void;
  onClose?: () => void;
}) {
  const strings = useStrings();
  const missing = error instanceof PartLoadError;
  return (
    <div
      role="alert"
      data-panel-error={id}
      className="pg-ui-xs"
      style={{
        padding: 12,
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 8,
      }}
    >
      <strong style={{ color: "var(--status-error)" }}>
        {strings.t(missing ? M.partTitle : M.panelTitle, { panel: name })}
      </strong>
      <span>{strings.t(missing ? M.partBody : body)}</span>
      <button type="button" data-panel-error-retry="" onClick={onRetry}>
        {strings.t(M.retry)}
      </button>
      {onClose && (
        <button type="button" data-panel-error-close="" onClick={onClose}>
          {strings.t(FEEDBACK_STRINGS.close)}
        </button>
      )}
      <details>
        <summary>{strings.t(FEEDBACK_STRINGS.details)}</summary>
        <pre
          style={{
            margin: 0,
            whiteSpace: "pre-wrap",
            fontFamily: "var(--font-mono)",
          }}
        >
          {error.message}
        </pre>
      </details>
    </div>
  );
}

/** A panel's own error net: `id` names it in the journal, `name` in the
 *  message. Give it the panel's id as its `key` where one slot shows
 *  several panels, so another panel does not inherit the failure. */
export function PanelErrorBoundary({
  id,
  name,
  children,
}: {
  id: string;
  name: string;
  children: React.ReactNode;
}) {
  return (
    <Boundary
      label={`panel:${id}`}
      fallback={(error, retry) => (
        <ContainedNotice
          id={id}
          name={name}
          body={M.panelBody}
          error={error}
          onRetry={retry}
        />
      )}
    >
      {children}
    </Boundary>
  );
}

/** A module view's error net. The view stands where the canvas was, so its
 *  notice does too, with a way back to the document beside "Try again";
 *  Problems keeps it until one of them is taken. */
export function ViewErrorBoundary({
  id,
  name,
  onClose,
  children,
}: {
  id: string;
  name: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const scope = useEditorScope();
  const strings = useStrings();
  const key = `${id}|crash`;
  const settled = () => operationFeedbackOf(scope).resolve(key);
  return (
    <Boundary
      label={`view:${id}`}
      onCaught={(error) =>
        operationFeedbackOf(scope).report({
          action: strings.t(M.dialogAction, { dialog: name }),
          outcome: "recoverable-failure",
          reason: strings.t(M.contributionReason),
          detail: error.message,
          source: id,
          key,
          // The notice is on screen; the row is what remains of it.
          channel: "problem",
        })
      }
      fallback={(error, retry) => (
        <ContainedNotice
          id={id}
          name={name}
          body={M.viewBody}
          error={error}
          onRetry={() => {
            settled();
            retry();
          }}
          onClose={() => {
            settled();
            onClose();
          }}
        />
      )}
    >
      {children}
    </Boundary>
  );
}

/** A dialog's error net: `id` names it in the journal, `name` (a noun
 *  phrase in the editor's language, "the export dialog") in the message.
 *  A dialog that throws closes; the feedback channel says so and offers to
 *  try again (a dialog whose state still says "open" shows again then). */
export function DialogErrorBoundary({
  id,
  name,
  children,
}: {
  id: string;
  name: string;
  children: React.ReactNode;
}) {
  const report = useClosedReport();
  return (
    <Boundary
      label={`dialog:${id}`}
      onCaught={(error, retry) =>
        report(error, retry, {
          action: { key: M.dialogAction, params: { dialog: name } },
          reason: M.dialogReason,
          source: "paged.shell",
          key: `paged.shell|dialog|${id}`,
        })
      }
      fallback={() => null}
    >
      {children}
    </Boundary>
  );
}

/** What the feedback channel says of a part that is gone from the screen:
 *  with "Try again", and kept in Problems, because it stays away until it
 *  is tried again and the toast does not stay that long. */
function useClosedReport() {
  const scope = useEditorScope();
  const strings = useStrings();
  return (
    error: Error,
    retry: () => void,
    what: {
      action: { key: string; params?: Record<string, string> };
      reason: string;
      source: string;
      key: string;
    },
  ) => {
    const feedback = operationFeedbackOf(scope);
    feedback.report({
      action: strings.t(what.action.key, what.action.params),
      outcome: "recoverable-failure",
      reason: strings.t(what.reason),
      remedy: {
        label: strings.t(M.retry),
        run: () => {
          feedback.resolve(what.key);
          retry();
        },
      },
      detail: error.message,
      source: what.source,
      key: what.key,
      persistent: true,
    });
  };
}

/** What a plug-in draws on the canvas, and what cannot be shown without it. */
const CONTRIBUTION_PARTS = {
  overlay: M.overlayAction,
  balloon: M.balloonAction,
  frameSurface: M.frameSurfaceAction,
  frameSurfaceBar: M.frameSurfaceBarAction,
} as const;

/** The error net of one contribution on the canvas: `id` names it in the
 *  journal, in Problems and on the console. It has no place for a message,
 *  so it is gone until it is tried again (or shown anew: another document,
 *  another entered frame); what is drawn beside it stays. `onFailed` for a
 *  host that keeps something open for it. Give it the id as its `key`. */
export function ContributionErrorBoundary({
  part,
  id,
  onFailed,
  children,
}: {
  part: keyof typeof CONTRIBUTION_PARTS;
  id: string;
  onFailed?: () => void;
  children: React.ReactNode;
}) {
  const report = useClosedReport();
  return (
    <Boundary
      label={`${part}:${id}`}
      onCaught={(error, retry) => {
        report(error, retry, {
          action: { key: CONTRIBUTION_PARTS[part] },
          reason: M.contributionReason,
          source: id,
          key: `${id}|${part}`,
        });
        onFailed?.();
      }}
      fallback={() => null}
    >
      {children}
    </Boundary>
  );
}

/** Say that a tool's code threw (the gesture spine dropped it): on the
 *  console, in the journal, as a toast and in Problems, by its name.
 *  `replaced`: it was in hand, and another tool is now. */
export function reportToolFailure(
  scope: EditorScope,
  tool: { id: string; title: string; error: unknown; replaced: boolean },
  t: Strings["t"],
): void {
  const { id, title, error, replaced } = tool;
  recordCrash(`tool:${id}`, error);
  operationFeedbackOf(scope).report({
    action: t(M.toolAction, { tool: title }),
    outcome: "recoverable-failure",
    reason: t(replaced ? M.toolReason : M.contributionReason),
    detail: error instanceof Error ? error.message : String(error),
    source: id,
    key: `${id}|tool`,
    persistent: true,
  });
}
