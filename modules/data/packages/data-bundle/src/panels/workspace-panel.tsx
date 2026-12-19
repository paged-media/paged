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
// Editor ADR 1245 — the data workspace: one panel whose tabs are the six
// steps of data ADR 566, each showing the parts of the data panels that do
// that step. Connect source: the sources. Choose records: the output scope
// (which query the output reads, with its counts), the query and the rows. Bind fields: the binding inspector (the selection's bindings), the text kept for one
// record, the binding builders, the field mapping, the bindings,
// the record templates. Preview variants: the record navigator and the data
// sets. Validate: the refresh review, the outliers, the change report.
// Publish: Data Merge, Repeat with data, the batch plan, the record flow's
// pagination. The Bindings, Dataset and Query panels stay mounted across the
// steps, so a step change keeps what they hold (the record shown, the
// outliers found, the rows read, a filter being set up); the others are a
// step's alone.

import {
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactElement,
} from "react";
import type { BundleHost } from "@paged-media/plugin-api";
import { useContainerWidth } from "@paged-media/panel-kit";

import type { DataSourceSession } from "../session";
import {
  workflowStates,
  type WorkflowFacts,
  type WorkflowStepId,
} from "../workflow";
import type { StepRequests } from "../workspace";
import { BindingInspector } from "./binding-inspector";
import { KeptTextSection } from "./kept-text-section";
import { OutputCheck } from "./output-check";
import { ReviewList, type ReviewPosition } from "./review-list";
import { makeBindingsPanel } from "./bindings-panel";
import { WorkflowSteps } from "./data-workflow";
import { compactSteps, StepSelector } from "./step-selector";
import { makeDatasetPanel } from "./dataset-panel";
import { OutputScope } from "./output-scope";
import { OverviewReturn } from "./overview-return";
import { makePaginationPanel } from "./pagination-panel";
import { makeQueryPanel } from "./query-panel";
import { makeSourcesPanel } from "./sources-panel";
import { makeTemplatesPanel } from "./templates-panel";
import { useSessionSnapshot } from "./use-session";

export function makeWorkspacePanel(
  host: BundleHost,
  session: DataSourceSession,
  requests: StepRequests,
): () => ReactElement {
  const Sources = makeSourcesPanel(host, session);
  const Query = makeQueryPanel(host, session);
  const Bindings = makeBindingsPanel(host, session);
  const Dataset = makeDatasetPanel(host, session);
  const Templates = makeTemplatesPanel(session);
  const Pagination = makePaginationPanel(host, session);
  // A declaration, so the React Compiler sees the component (editor ADR 229).
  function DataWorkspace(): ReactElement {
    const [snapshot] = useSessionSnapshot(session);
    const request = useSyncExternalStore(requests.subscribe, requests.read);
    // The step asked for (a command, a menu row), else where the work
    // stands: nothing connected yet, or the fields to bind.
    const [step, setStep] = useState<WorkflowStepId>(
      () =>
        request.step ?? (snapshot.sources.length === 0 ? "connect" : "bind"),
    );
    const [seen, setSeen] = useState(request.seq);
    if (request.seq !== seen) {
      setSeen(request.seq);
      if (request.step) setStep(request.step);
    }
    // The Bindings panel reports what the steps are read from; until it
    // has, the session's counts stand in.
    const [facts, setFacts] = useState<WorkflowFacts | null>(null);
    // The review list's grouping and the item last shown, kept while the
    // user leaves Validate to fix it.
    const [review, setReview] = useState<ReviewPosition>({
      group: "cause",
      at: null,
    });
    const states = workflowStates(
      facts ?? {
        sources: snapshot.sources.length,
        records: 0,
        bindings: snapshot.bindings.length,
        previewed: false,
        problems: null,
        published: false,
      },
    );
    const body = useId();
    // A narrow dock shows one step selector, a wide panel the six tabs
    // (Direct Layout 30.01).
    const frame = useRef<HTMLDivElement>(null);
    const narrow = compactSteps(useContainerWidth(frame));
    return (
      <div
        ref={frame}
        style={wrap}
        data-data-workspace={step}
        data-data-steps={narrow ? "selector" : "tabs"}
      >
        {narrow ? (
          <StepSelector
            states={states}
            selected={step}
            onGo={setStep}
            id={`${body}-selector`}
          />
        ) : (
          <WorkflowSteps
            states={states}
            selected={step}
            controls={body}
            onGo={setStep}
          />
        )}
        {request.from !== undefined && (
          <OverviewReturn host={host} session={session} from={request.from} />
        )}
        <div
          role={narrow ? "group" : "tabpanel"}
          id={body}
          aria-labelledby={narrow ? `${body}-selector` : `${body}-tab-${step}`}
          style={wrap}
        >
          {step === "connect" && <Sources />}
          {step === "records" && <OutputScope session={session} />}
          {/* Mounted across the steps, so a filter being set up survives a
              visit to another step (Direct Layout 30.01). */}
          <div hidden={step !== "records"} data-data-step-body="records">
            <Query />
          </div>
          {step === "bind" && (
            <>
              <BindingInspector host={host} session={session} />
              <KeptTextSection host={host} session={session} />
            </>
          )}
          {step === "publish" && (
            <OutputCheck host={host} session={session} go={setStep} />
          )}
          {step === "validate" && (
            <ReviewList
              host={host}
              session={session}
              position={review}
              onPosition={setReview}
            />
          )}
          <Bindings step={step} go={setStep} onFacts={setFacts} />
          <Dataset step={step} go={setStep} />
          {step === "bind" && <Templates go={setStep} />}
          {step === "publish" && <Pagination go={setStep} />}
        </div>
      </div>
    );
  }
  return DataWorkspace;
}

const wrap: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  minWidth: 0,
};
