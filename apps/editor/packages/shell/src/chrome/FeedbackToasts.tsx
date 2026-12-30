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

// The one toast channel of operation feedback (editor ADR "Operation
// feedback", UXI-FBK-001, UXI-ASY-010): brief results at the editor's
// foot, at most three, each with its remedy and its further actions, its
// technical detail behind "Details" (UXI-ASY-011), and a count when the
// same thing was reported again while it showed. Each toast closes on its
// ✕, when one of its actions ran, or when its time is up; an error stays
// until it is closed, and a toast's time stands still while the pointer is
// over it or focus is inside it (WCAG 2.2.1).
//
// A completed reversible change offers Undo (Direct Layout §32, Completed):
// one step back, while the change is still the document's last; after
// another edit it would undo that one, and it is withdrawn. A toast that
// closes while it holds the focus hands it back to where it came from.
//
// ANNOUNCED THROUGH TWO STANDING LIVE REGIONS. A screen reader announces
// what is ADDED to a live region it already knows, so the region and its
// two announcers (a polite `status`, an assertive `alert`) are in the DOM
// from the first render, toasts or none; a toast's sentence is added to
// the one its outcome calls for. The visible toast carries no live role of
// its own (it would be announced twice).

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { onDocumentChange, type CanvasClient } from "@paged-media/client";
import { useStrings } from "@paged-media/strings";

import { Icon } from "../icons";
import { useOptionalCanvasClient } from "../state/canvas-client-context";
import { useEditorScope } from "../state/editor-scope";
import { editorOwnsPage, useEditorRoot } from "../state/editor-root";
import {
  FEEDBACK_STRINGS as M,
  FEEDBACK_UNDO_COMMAND,
  isFailure,
  severityOf,
  useFeedbackSnapshot,
  useOperationFeedback,
  type FeedbackAction,
  type FeedbackToast,
} from "../state/operation-feedback";

const DOT = {
  error: "var(--status-error)",
  warning: "var(--status-review)",
  info: "var(--status-info)",
} as const;

export function FeedbackToasts() {
  const strings = useStrings();
  const feedback = useOperationFeedback();
  const { toasts } = useFeedbackSnapshot();

  // The words follow the editor's locale.
  useEffect(() => {
    feedback.setTranslator((key, params) => strings.t(key, params));
  }, [feedback, strings]);

  // One timer for the toast that leaves next.
  const next = toasts.reduce<number | null>(
    (soonest, x) =>
      x.expiresAt !== null && (soonest === null || x.expiresAt < soonest)
        ? x.expiresAt
        : soonest,
    null,
  );
  useEffect(() => {
    if (next === null) return;
    const timer = setTimeout(
      () => {
        const now = Date.now();
        for (const x of feedback.snapshot().toasts)
          if (x.expiresAt !== null && x.expiresAt <= now)
            feedback.dismissToast(x.id);
      },
      Math.max(0, next - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [feedback, next]);

  const within = useWithinEditor(toasts.length > 0);
  const failures = toasts.filter((x) => isFailure(x.report.outcome));
  const others = toasts.filter((x) => !isFailure(x.report.outcome));
  return (
    <section
      aria-label={strings.t(M.region)}
      data-feedback-toasts
      style={{ ...regionStyle, ...within }}
    >
      <div
        role="status"
        aria-live="polite"
        aria-atomic="false"
        data-feedback-announcer="polite"
        className="sr-only"
      >
        {others.map((x) => (
          <p key={x.id}>{x.text.sentence}</p>
        ))}
      </div>
      <div
        role="alert"
        aria-live="assertive"
        aria-atomic="false"
        data-feedback-announcer="assertive"
        className="sr-only"
      >
        {failures.map((x) => (
          <p key={x.id}>{x.text.sentence}</p>
        ))}
      </div>
      {toasts.map((toast) => (
        <Toast key={toast.id} toast={toast} />
      ))}
    </section>
  );
}

/** The open document and its revision as `docId@revision` (null with
 *  none, or no engine), following every change the engine replies with. */
function useRevisionNow(): string | null {
  const client = useOptionalCanvasClient() as
    (Partial<CanvasClient> & Pick<CanvasClient, "subscribe">) | null;
  return useSyncExternalStore(
    (changed) =>
      client && typeof client.subscribe === "function"
        ? onDocumentChange(client, () => changed())
        : () => {},
    () => {
      const r = client?.documentRevision;
      return r ? `${r.docId}@${r.revision}` : null;
    },
  );
}

function Toast({ toast }: { toast: FeedbackToast }) {
  const strings = useStrings();
  const feedback = useOperationFeedback();
  const now = useRevisionNow();
  const [details, setDetails] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  // The revision the change left the document at, read when the toast
  // first showed: Undo takes this change back only while it is current.
  const [changedAt] = useState(now);
  // Where the focus came from when it entered the toast, to go back to
  // when the toast closes under it.
  const cameFrom = useRef<HTMLElement | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const { report, text } = toast;
  // Its time stands still while it is pointed at or holds focus, and runs
  // again with what was left when both are gone.
  const held = hovered || focused;
  const id = toast.id;
  useEffect(() => {
    if (!held) return;
    feedback.holdToast(id);
    return () => feedback.releaseToast(id);
  }, [feedback, held, id]);
  const severity = severityOf(report.outcome);
  const close = () => {
    const back = cameFrom.current;
    const had = boxRef.current?.contains(document.activeElement) ?? false;
    feedback.dismissToast(toast.id);
    if (had && back?.isConnected) back.focus();
  };
  const run = (action: FeedbackAction) => {
    feedback.runAction(action);
    close();
  };
  const undoable =
    report.undo === true &&
    now !== null &&
    (report.revision
      ? now === `${report.revision.docId}@${report.revision.revision}`
      : now === changedAt);
  const actions = [
    ...(report.remedy ? [report.remedy] : []),
    ...(report.actions ?? []),
  ];
  // The revision the result is of, and whether the document has moved on
  // since (Direct Layout 11.32): the result keeps its own revision.
  const of = report.revision;
  const stale =
    of !== undefined && now !== null && now !== `${of.docId}@${of.revision}`;
  return (
    <div
      role="group"
      aria-label={text.headline}
      data-feedback-toast
      data-outcome={report.outcome}
      data-feedback-key={toast.key}
      data-feedback-count={toast.count}
      data-feedback-held={held ? "" : undefined}
      style={toastStyle}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      ref={boxRef}
      onFocus={(e) => {
        const from = e.relatedTarget;
        if (from instanceof HTMLElement && !e.currentTarget.contains(from))
          cameFrom.current = from;
        setFocused(true);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <span
          aria-hidden
          style={{
            width: 7,
            height: 7,
            marginTop: 5,
            borderRadius: "50%",
            background: DOT[severity],
            flex: "none",
          }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div data-feedback-headline style={{ fontWeight: 600 }}>
            {text.headline}
            {toast.count > 1 && (
              <span data-feedback-repeat style={repeatStyle}>
                {strings.t(M.repeated, { count: toast.count })}
              </span>
            )}
          </div>
          {text.change && (
            <div data-feedback-change style={{ opacity: 0.8 }}>
              {text.change}
            </div>
          )}
          {of !== undefined && (
            <div
              data-feedback-revision={of.revision}
              data-stale={stale ? "" : undefined}
              style={revisionStyle}
            >
              {strings.t(M.revision, { revision: of.revision })}
              {stale && (
                <span data-feedback-stale style={{ display: "block" }}>
                  {strings.t(M.revisionStale, { revision: of.revision })}
                </span>
              )}
            </div>
          )}
          {(actions.length > 0 || report.detail || undoable) && (
            <div style={actionsStyle}>
              {undoable && (
                <button
                  type="button"
                  data-feedback-undo
                  onClick={() =>
                    run({
                      label: strings.t(M.undo),
                      command: FEEDBACK_UNDO_COMMAND,
                    })
                  }
                  style={actionStyle}
                >
                  {strings.t(M.undo)}
                </button>
              )}
              {actions.map((a, i) => (
                <button
                  key={i}
                  type="button"
                  data-feedback-action={a.command ?? a.label}
                  onClick={() => run(a)}
                  style={actionStyle}
                >
                  {a.label}
                </button>
              ))}
              {report.detail && (
                <button
                  type="button"
                  aria-expanded={details}
                  data-feedback-details-toggle
                  onClick={() => setDetails((d) => !d)}
                  style={{ ...actionStyle, color: "var(--pg-muted-fg)" }}
                >
                  {strings.t(M.details)}
                </button>
              )}
            </div>
          )}
          {details && report.detail && (
            <pre data-feedback-detail style={detailStyle}>
              {report.detail}
              {report.correlationId ? `\n#${report.correlationId}` : ""}
            </pre>
          )}
        </div>
        <button
          type="button"
          aria-label={strings.t(M.close)}
          data-feedback-close
          onClick={close}
          style={closeStyle}
        >
          <Icon name="ui-x" size={12} />
        </button>
      </div>
    </div>
  );
}

/**
 * Where the messages go in an editor that is not the page: over the foot of
 * the part of it the window shows, never over the host's own content. Null
 * for the editor's own page, whose window is the editor.
 */
function useWithinEditor(on: boolean): React.CSSProperties | null {
  const scope = useEditorScope();
  const root = useEditorRoot();
  const [at, setAt] = useState<{
    left: number;
    bottom: number;
    width: number;
  } | null>(null);
  useLayoutEffect(() => {
    if (!on || !root || editorOwnsPage(scope)) return;
    const measure = () => {
      const r = root.getBoundingClientRect();
      const next = {
        left: r.left + r.width / 2,
        bottom: Math.max(0, window.innerHeight - r.bottom) + 52,
        width: r.width,
      };
      setAt((was) =>
        was?.left === next.left &&
        was.bottom === next.bottom &&
        was.width === next.width
          ? was
          : next,
      );
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(root);
    // Any scroller around the editor, not only the window.
    window.addEventListener("scroll", measure, {
      capture: true,
      passive: true,
    });
    window.addEventListener("resize", measure);
    return () => {
      sizes.disconnect();
      window.removeEventListener("scroll", measure, { capture: true });
      window.removeEventListener("resize", measure);
    };
  }, [on, root, scope]);
  return at
    ? {
        left: at.left,
        bottom: at.bottom,
        width: Math.min(480, Math.max(0, at.width - 32)),
      }
    : null;
}

const regionStyle: React.CSSProperties = {
  position: "fixed",
  left: "50%",
  // Above the bar along the window's foot (the shelf, 40 px; the mode
  // bar): its page controls stay in reach while a message shows.
  bottom: 52,
  transform: "translateX(-50%)",
  zIndex: 61,
  display: "flex",
  flexDirection: "column",
  gap: 6,
  width: "min(480px, calc(100vw - 32px))",
  pointerEvents: "none",
};

const toastStyle: React.CSSProperties = {
  pointerEvents: "auto",
  padding: "8px 10px 8px 12px",
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--chrome-border)",
  background: "var(--chrome-panel-bg)",
  color: "var(--pg-fg)",
  boxShadow: "0 6px 24px rgb(0 0 0 / 0.25)",
  fontSize: "var(--dock-text)",
  lineHeight: 1.45,
};

const repeatStyle: React.CSSProperties = {
  marginLeft: 6,
  fontFamily: "var(--font-value)",
  fontVariantNumeric: "tabular-nums",
  fontWeight: 400,
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-muted-fg)",
};

const revisionStyle: React.CSSProperties = {
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-muted-fg)",
  fontVariantNumeric: "tabular-nums",
};

const actionsStyle: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 10,
  marginTop: 4,
};

const actionStyle: React.CSSProperties = {
  border: "none",
  background: "transparent",
  minHeight: "var(--target)",
  minWidth: "var(--target)",
  padding: 0,
  font: "inherit",
  fontWeight: 600,
  color: "var(--pg-primary)",
  cursor: "pointer",
};

const detailStyle: React.CSSProperties = {
  margin: "6px 0 0",
  maxHeight: 120,
  overflow: "auto",
  whiteSpace: "pre-wrap",
  fontFamily: "var(--font-mono)",
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-muted-fg)",
};

const closeStyle: React.CSSProperties = {
  border: "none",
  background: "transparent",
  color: "var(--pg-muted-fg)",
  cursor: "pointer",
  // The target is the pointer's size; the mark stays on the headline's line.
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  flex: "none",
  width: "var(--target)",
  height: "var(--target)",
  margin: "-5px -6px -5px 0",
  padding: 0,
};
