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

// The data layout's control bar (Direct Layout 09.65, 09.66; data ADR 566,
// amendment of 2026-12-18): controls of the host's `paged.layout.mode:data`
// context, which the bar draws while the Data layout is chosen.
//
// With no source the bar leads with connecting one:
//   Source       Connect data… — a chooser that says, before anything is
//                read, where each kind of source is kept and what it may
//                reach; Cancel or Escape leaves nothing behind and gives
//                the focus back to Connect data
//   Import       File… — the platform's file picker straight away
//   Existing     Datasets — the records step of the data workspace
//   Destination  This document — where sources and mappings are kept
//   Workflow     n of 6 — the step the work stands at, which opens it
//   Help         Field mapping — the workspace's Bind fields step
// With a source it keeps source, query and record together:
//   Source · Query · Record n of N · ‹ › · Preview · Issue · Next issue ·
//   Template. Browsing moves only the preview (./record-view.ts): each record
//   is tried on a copy of the document; nothing is written.
//
// The two sets are registered and disposed as the session gains or loses
// its sources.

import type {
  BundleHost,
  ControlContribution,
  ControlGroupContribution,
  ControlProps,
  Disposable,
} from "@paged-media/plugin-api";
import { documentStays } from "@paged-media/helpers";
import { t, useStrings } from "@paged-media/strings";
import {
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
} from "react";

import { WORKFLOW } from "../messages";
import { useSessionSnapshot } from "../panels/use-session";
import { IMPORT_ACCEPT } from "../query/import";
import type { DataSourceSession } from "../session";
import {
  WORKFLOW_STEPS,
  workflowStates,
  type WorkflowStepId,
} from "../workflow";
import { BAR } from "./messages";
import { createRecordView, type RecordView } from "./record-view";
import { makeStepsControl, STEPS_COMPACT_WIDTH } from "./steps-control";

/** The host's context of the Data layout. */
export const DATA_CONTEXT = "paged.layout.mode:data";
const NS = "media.paged.data.bar";

/** Where the work stands: the first step not done, 1-based. */
function currentStep(session: DataSourceSession): {
  n: number;
  step: WorkflowStepId;
} {
  const st = session.getState();
  const output = session.outputQuery?.() ?? st.queries[0] ?? null;
  const states = workflowStates({
    sources: st.sources.length,
    records: output ? (st.records?.[output] ?? 0) : 0,
    bindings: st.bindings.length,
    previewed: output !== null && st.preview?.[output] !== undefined,
    problems: null,
    published: false,
  });
  const i = WORKFLOW_STEPS.findIndex(
    (s) => states[s] === "current" || states[s] === "attention",
  );
  const at = i < 0 ? WORKFLOW_STEPS.length - 1 : i;
  return { n: at + 1, step: WORKFLOW_STEPS[at]! };
}

export function makeDataBar(
  host: BundleHost,
  session: DataSourceSession,
  showStep: (step: WorkflowStepId) => void,
  view: RecordView,
): {
  connect: {
    groups: ControlGroupContribution[];
    controls: ControlContribution[];
  };
  record: {
    groups: ControlGroupContribution[];
    controls: ControlContribution[];
  };
} {
  /** Pick a data file; a cancelled picker leaves nothing behind. */
  async function pickAndImport(): Promise<boolean> {
    if (!host.supports("shell.pickFile@1")) {
      showStep("connect");
      return false;
    }
    // The file is for the document it was picked in.
    const stays = documentStays(host);
    const picked = await host.shell.pickFile({ accept: [...IMPORT_ACCEPT] });
    const file = picked[0];
    if (!file || !stays()) return false;
    await session.importFile(file.name, file.bytes);
    showStep("connect");
    return true;
  }

  function Connect(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const [open, setOpen] = useState(false);
    const trigger = useRef<HTMLButtonElement | null>(null);
    const back = () => trigger.current?.focus();
    const close = () => {
      setOpen(false);
      back();
    };
    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    return (
      <span style={anchor}>
        <button
          ref={trigger}
          type="button"
          data-data-bar-connect
          aria-haspopup="dialog"
          aria-expanded={open}
          title={tr(BAR.connectTitle)}
          onClick={() => setOpen(!open)}
          style={primary}
        >
          {tr(BAR.connect)}
        </button>
        {open ? (
          <div
            role="dialog"
            aria-label={tr(BAR.chooser)}
            data-data-bar-chooser
            onKeyDown={onKeyDown}
            style={popover}
          >
            <button
              type="button"
              data-data-bar-choose="file"
              autoFocus
              onClick={() => {
                setOpen(false);
                void pickAndImport().then((done) => {
                  if (!done) back();
                });
              }}
              style={option}
            >
              <strong>{tr(BAR.fileOption)}</strong>
              <span style={muted}>{tr(BAR.fileStorage)}</span>
            </button>
            <button
              type="button"
              data-data-bar-choose="remote"
              onClick={() => {
                setOpen(false);
                showStep("connect");
              }}
              style={option}
            >
              <strong>{tr(BAR.remoteOption)}</strong>
              <span style={muted}>{tr(BAR.remoteStorage)}</span>
            </button>
            <button
              type="button"
              data-data-bar-chooser-cancel
              onClick={close}
              className="pg-outline-button"
            >
              {tr(BAR.cancel)}
            </button>
          </div>
        ) : null}
      </span>
    );
  }

  function FileButton(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const self = useRef<HTMLButtonElement | null>(null);
    return (
      <button
        ref={self}
        type="button"
        data-data-bar-file
        title={tr(BAR.fileTitle)}
        onClick={() =>
          void pickAndImport().then((done) => {
            if (!done) self.current?.focus();
          })
        }
        className="pg-outline-button"
      >
        {tr(BAR.file)}
      </button>
    );
  }

  function Datasets(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    return (
      <button
        type="button"
        data-data-bar-datasets
        title={tr(BAR.datasetsTitle)}
        onClick={() => showStep("records")}
        className="pg-outline-button"
      >
        {tr(BAR.datasets)}
      </button>
    );
  }

  function Destination(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    return (
      <span
        data-data-bar-destination
        title={tr(BAR.destinationTitle)}
        style={readout}
      >
        {tr(BAR.thisDocument)}
      </span>
    );
  }

  function Workflow(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    useSessionSnapshot(session);
    const { n, step } = currentStep(session);
    const total = WORKFLOW_STEPS.length;
    return (
      <button
        type="button"
        data-data-bar-workflow={step}
        title={tr(BAR.stepTitle, { n, total, step: tr(WORKFLOW[step]) })}
        onClick={() => showStep(step)}
        className="pg-outline-button"
      >
        {tr(BAR.stepOf, { n, total })}
      </button>
    );
  }

  function Help(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    return (
      <button
        type="button"
        data-data-bar-help
        title={tr(BAR.fieldMappingTitle)}
        onClick={() => showStep("bind")}
        className="pg-outline-button"
      >
        {tr(BAR.fieldMapping)}
      </button>
    );
  }

  const useView = () =>
    useSyncExternalStore(view.subscribe, view.get, view.get);

  function Source(_props: ControlProps): ReactElement {
    const v = useView();
    return (
      <button
        type="button"
        data-data-bar-source={v.source ?? ""}
        onClick={() => showStep("connect")}
        className="pg-outline-button"
      >
        {v.source ?? "—"}
      </button>
    );
  }

  function Query(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const v = useView();
    return (
      <button
        type="button"
        data-data-bar-query={v.query ?? ""}
        data-data-bar-selected={v.total}
        title={
          v.query && v.source
            ? tr(BAR.queryTitle, {
                count: v.total,
                total: v.all ?? v.total,
                source: v.source,
              })
            : undefined
        }
        onClick={() => showStep("records")}
        className="pg-outline-button"
      >
        {v.query ?? "—"}
      </button>
    );
  }

  function Record(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const v = useView();
    // Data ADR 572: the record's key, and a word when the records changed.
    return (
      <span style={row}>
        <span
          data-data-bar-record={v.record}
          data-data-bar-key={v.key ?? undefined}
          title={
            v.ref && v.key !== null
              ? tr(BAR.recordKeyTitle, { key: v.key, revision: v.ref.revision })
              : undefined
          }
          style={readout}
        >
          {v.total > 0
            ? tr(BAR.recordOf, { n: v.record + 1, total: v.total })
            : tr(BAR.noRecords)}
        </span>
        {v.stale ? (
          <button
            type="button"
            data-data-bar-stale
            title={tr(BAR.recordsChangedTitle, v.stale)}
            onClick={() => showStep("records")}
            className="pg-outline-button"
            style={{ color: "var(--pg-warning-fg)" }}
          >
            {tr(BAR.recordsChanged)}
          </button>
        ) : null}
      </span>
    );
  }

  function Browse(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const v = useView();
    return (
      <span style={row}>
        <button
          type="button"
          data-data-bar-previous
          aria-label={tr(BAR.previous)}
          title={tr(BAR.previous)}
          disabled={v.total === 0 || v.record === 0}
          onClick={() => void view.step(-1)}
          className="pg-outline-button"
          style={{ width: "var(--bar-control-h, 32px)" }}
        >
          ‹
        </button>
        <button
          type="button"
          data-data-bar-next
          aria-label={tr(BAR.next)}
          title={tr(BAR.next)}
          disabled={v.total === 0 || v.record >= v.total - 1}
          onClick={() => void view.step(1)}
          className="pg-outline-button"
          style={{ width: "var(--bar-control-h, 32px)" }}
        >
          ›
        </button>
      </span>
    );
  }

  function Preview(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const v = useView();
    return (
      <span style={anchor}>
        <button
          type="button"
          data-data-bar-preview
          aria-pressed={v.showing}
          title={tr(BAR.previewTitle)}
          disabled={v.total === 0}
          onClick={() => (v.showing ? view.template() : void view.show())}
          style={v.showing ? pressed : button}
        >
          {tr(BAR.preview)}
        </button>
        {v.showing && (v.picture || v.pictureFailed) ? (
          <div data-data-bar-picture-card style={popover}>
            {v.picture ? (
              <img
                data-data-bar-picture={v.picture.record}
                src={v.picture.url}
                alt={tr(BAR.previewAlt, { n: v.picture.record + 1 })}
                style={{ width: 240, height: "auto", display: "block" }}
              />
            ) : (
              <span style={muted}>{tr(BAR.previewUnavailable)}</span>
            )}
          </div>
        ) : null}
      </span>
    );
  }

  function Issue(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const v = useView();
    const count = v.overset?.length ?? null;
    if (count === null || count === 0)
      return (
        <span data-data-bar-issue={count ?? ""} style={readout}>
          {count === null ? tr(BAR.unchecked) : tr(BAR.noIssue)}
        </span>
      );
    return (
      <button
        type="button"
        data-data-bar-issue={count}
        title={tr(BAR.oversetTitle)}
        onClick={() => void view.inspect()}
        className="pg-outline-button"
        style={{ color: "var(--pg-warning-fg)" }}
      >
        {tr(BAR.overset, { count })}
      </button>
    );
  }

  function NextIssue(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const v = useView();
    return (
      <span style={row}>
        <button
          type="button"
          data-data-bar-next-issue
          title={tr(BAR.nextIssueTitle)}
          disabled={v.total === 0 || v.busy}
          onClick={() => void view.nextIssue()}
          className="pg-outline-button"
        >
          {tr(BAR.nextIssue)}
        </button>
        {v.note ? (
          <span role="status" data-data-bar-note style={muted}>
            {tr(BAR.noMoreIssues)}
          </span>
        ) : null}
      </span>
    );
  }

  function Template(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const v = useView();
    return (
      <button
        type="button"
        data-data-bar-template
        aria-pressed={!v.showing}
        title={tr(BAR.templateTitle)}
        onClick={() => view.template()}
        style={button}
      >
        {tr(BAR.template)}
      </button>
    );
  }

  const ctx = [DATA_CONTEXT];
  const group = (
    id: string,
    label: string,
    order: number,
    rest: Partial<ControlGroupContribution> = {},
  ): ControlGroupContribution => ({
    id: `${NS}.${id}`,
    label,
    contexts: ctx,
    order,
    ...rest,
  });
  const control = (
    groupId: string,
    id: string,
    label: string,
    render: ControlContribution["render"],
    rest: Partial<ControlContribution> = {},
  ): ControlContribution => ({
    id: `${NS}.${groupId}.${id}`,
    label,
    contexts: ctx,
    group: `${NS}.${groupId}`,
    type: "custom",
    render,
    ...rest,
  });
  return {
    connect: {
      groups: [
        group("connect", t(BAR.connectSetup), 10, {
          priority: 90,
          collapse: "never",
        }),
        group("setup", t(BAR.workflow), 20, { priority: 50 }),
      ],
      controls: [
        control("connect", "source", t(BAR.source), Connect, {
          minWidth: 110,
          priority: 100,
        }),
        control("connect", "file", t(BAR.import), FileButton, { minWidth: 56 }),
        control("connect", "datasets", t(BAR.existing), Datasets, {
          minWidth: 72,
        }),
        control("connect", "destination", t(BAR.destination), Destination, {
          minWidth: 96,
        }),
        control("setup", "workflow", t(BAR.workflow), Workflow, {
          minWidth: 56,
        }),
        control("setup", "help", t(BAR.help), Help, { minWidth: 96 }),
      ],
    },
    record: {
      groups: [
        group("record", t(BAR.record), 10, { priority: 90, collapse: "never" }),
        group("check", t(BAR.issue), 20, { priority: 70 }),
        // Direct Layout 30.01: the six steps where the bar is wide.
        group("steps", t(BAR.steps), 30, {
          priority: 40,
          collapse: "label",
          compact: { minWidth: STEPS_COMPACT_WIDTH },
        }),
      ],
      controls: [
        control("record", "source", t(BAR.source), Source, { minWidth: 64 }),
        control("record", "query", t(BAR.query), Query, { minWidth: 64 }),
        control("record", "position", t(BAR.record), Record, {
          minWidth: 64,
          priority: 100,
        }),
        control("record", "browse", t(BAR.browse), Browse, { minWidth: 56 }),
        control("check", "preview", t(BAR.view), Preview, { minWidth: 64 }),
        control("check", "issue", t(BAR.issue), Issue, { minWidth: 72 }),
        control("check", "next", t(BAR.inspect), NextIssue, { minWidth: 80 }),
        control("check", "template", t(BAR.return), Template, {
          minWidth: 72,
        }),
        control(
          "steps",
          "all",
          t(BAR.steps),
          makeStepsControl(session, showStep),
          { minWidth: 640 },
        ),
      ],
    },
  };
}

/** Register the bar where the host draws controls: the set for the
 *  session's state, swapped as sources come and go. The teardown. */
export function contributeDataBar(
  host: BundleHost,
  session: DataSourceSession,
  showStep: (step: WorkflowStepId) => void,
): () => void {
  if (!host.supports("contribute.control@1")) return () => {};
  const view = createRecordView(host, session);
  const sets = makeDataBar(host, session, showStep, view);
  let shown: "connect" | "record" | null = null;
  let live: Disposable[] = [];
  const show = (which: "connect" | "record") => {
    if (shown === which) return;
    for (const d of live) d.dispose();
    const set = sets[which];
    live = [
      ...set.groups.map((g) => host.contribute.controlGroup(g)),
      ...set.controls.map((c) => host.contribute.control(c)),
    ];
    shown = which;
  };
  const update = () => {
    const has = session.getState().sources.length > 0;
    show(has ? "record" : "connect");
    if (has) void view.sync();
  };
  // A session starts with no source; its restore and every change after
  // say whether it has one, so activation reads nothing of it.
  show("connect");
  const sub = session.onDidChange(update);
  return () => {
    sub.dispose();
    view.dispose();
    for (const d of live) d.dispose();
    live = [];
  };
}

const row: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
};
const anchor: CSSProperties = { position: "relative", display: "inline-flex" };

const readout: CSSProperties = {
  fontSize: "var(--dock-text, 14px)",
  color: "var(--pg-text-primary)",
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
};

const muted: CSSProperties = {
  fontSize: "var(--dock-text-2, 13px)",
  color: "var(--pg-text-secondary)",
};

const button: CSSProperties = {
  height: "var(--bar-control-h, 32px)",
  padding: "0 10px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontSize: "var(--dock-text, 14px)",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const primary: CSSProperties = {
  ...button,
  background: "var(--pg-primary)",
  borderColor: "transparent",
  color: "var(--pg-primary-fg)",
};

const pressed: CSSProperties = {
  ...button,
  background: "var(--pg-selected-ref)",
  color: "var(--pg-selected-ref-fg)",
};

const option: CSSProperties = {
  ...button,
  height: "auto",
  padding: "6px 8px",
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: 2,
  textAlign: "left",
  whiteSpace: "normal",
};

const popover: CSSProperties = {
  position: "absolute",
  top: "calc(100% + 4px)",
  left: 0,
  zIndex: 10,
  display: "flex",
  flexDirection: "column",
  gap: 6,
  width: 280,
  padding: 8,
  background: "var(--pg-bg)",
  border: "1px solid var(--pg-border)",
  borderRadius: "var(--radius-md, 6px)",
  boxShadow: "var(--shadow-md, 0 4px 16px rgba(0,0,0,0.16))",
};
