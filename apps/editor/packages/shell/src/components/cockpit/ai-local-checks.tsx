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

// What the AI Assistant checks on this device (Direct Layout 22.02, editor
// ADR 1241): nothing here asks Claude. The document's diagnosis is the
// publication's issues, gathered once for the whole editor (editor ADR
// 1223); the panel shows their count and goes to them, where their fixes
// are, overset text's included. "Check text fit locally" reads whether the
// selected text, or every story, fits its frames, from the engine, offline.

import { useState, type CSSProperties } from "react";

import type { CanvasClient, StorySummary } from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import { useCockpitActions } from "../../cockpit/cockpit-state-context";
import { useCanvasClient } from "../../state/canvas-client-context";
import { useContentSelection } from "../../state/content-selection-context";
import { usePublicationIssues } from "../../state/publication-issues";
import { useSelection } from "../../state/selection-context";
import { Btn } from "./kit";

export const LOCAL = defineMessages("shell.aiAssistant.local", {
  issues:
    "{count, plural, =0 {No publication issues} one {# publication issue} other {# publication issues}}",
  onDevice: "Checked on this device",
  offline: "Offline",
  showIssues: "Show issues",
  checkFit: "Check text fit locally",
  selectionFits: "The selected text fits its frames.",
  selectionOverset:
    "The selected text does not fit: it runs past its last frame.",
  documentFits: "Every story fits its frames.",
  documentOverset:
    "{count, plural, one {# story does not fit its frames.} other {# stories do not fit their frames.}}",
  fitFailed: "The text fit could not be read: {reason}",
});

/** Where publication issues are listed and fixed. */
export const ISSUES_PANEL = "paged.preflight";

const muted: CSSProperties = { color: "var(--pg-muted-fg)" };
const tag: CSSProperties = {
  fontSize: 10.5,
  padding: "0 6px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--pg-border)",
  color: "var(--pg-muted-fg)",
  whiteSpace: "nowrap",
};

/** What the fit check found. */
export type FitResult =
  | { scope: "selection"; overset: number }
  | { scope: "document"; overset: number };

/** Whether the selected text (a range or caret's story, or the stories
 *  flowing through the selected text frames) fits its frames; with no
 *  text selected, how many of the document's stories do not. Read from
 *  the engine's story summaries: nothing leaves the device. */
export async function checkTextFit(
  client: CanvasClient,
  story: string | null,
  frames: readonly string[],
): Promise<FitResult> {
  const stories = await client.collection<StorySummary>("stories");
  const targets = new Set<string>(story ? [story] : []);
  if (!story && frames.length > 0) {
    const wanted = new Set(frames);
    for (const s of stories) {
      const chain = await client.frameChain(s.selfId).catch(() => []);
      if (chain.some((l) => wanted.has(String(l.frameId))))
        targets.add(s.selfId);
    }
  }
  if (targets.size === 0)
    return {
      scope: "document",
      overset: stories.filter((s) => s.overset).length,
    };
  return {
    scope: "selection",
    overset: stories.filter((s) => targets.has(s.selfId) && s.overset).length,
  };
}

/** The publication's issues, counted, with the way to them; and the local
 *  fit check. Both work with no AI service. */
export function LocalChecks() {
  const strings = useStrings();
  const client = useCanvasClient();
  const cockpit = useCockpitActions();
  const { issues } = usePublicationIssues();
  const { elementSelection } = useSelection();
  const { contentSelection } = useContentSelection();
  const [fit, setFit] = useState<FitResult | { failed: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const run = () => {
    setChecking(true);
    const frames = elementSelection
      .filter((e) => e.kind === "textFrame")
      .map((e) => String(e.id));
    checkTextFit(client, contentSelection?.storyId ?? null, frames).then(
      (r) => {
        setFit(r);
        setChecking(false);
      },
      (err: unknown) => {
        setFit({ failed: err instanceof Error ? err.message : String(err) });
        setChecking(false);
      },
    );
  };
  const fitText =
    fit === null
      ? null
      : "failed" in fit
        ? strings.t(LOCAL.fitFailed, { reason: fit.failed })
        : fit.scope === "selection"
          ? fit.overset > 0
            ? strings.t(LOCAL.selectionOverset)
            : strings.t(LOCAL.selectionFits)
          : fit.overset > 0
            ? strings.t(LOCAL.documentOverset, { count: fit.overset })
            : strings.t(LOCAL.documentFits);
  return (
    <div
      data-ai-local
      className="pg-ui-xs"
      style={{ display: "grid", gap: 6, marginBottom: 12, lineHeight: 1.45 }}
    >
      <div
        data-ai-issues={issues.length}
        style={{ display: "flex", gap: 8, alignItems: "center" }}
      >
        <span style={{ flex: 1 }}>
          {strings.t(LOCAL.issues, { count: issues.length })}
          <span style={muted}> · {strings.t(LOCAL.onDevice)}</span>
        </span>
        {issues.length > 0 ? (
          <Btn
            sm
            onClick={() => cockpit.openPanel?.(ISSUES_PANEL)}
            testId="ai-show-issues"
          >
            {strings.t(LOCAL.showIssues)}
          </Btn>
        ) : null}
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <Btn sm disabled={checking} onClick={run} testId="ai-check-fit">
          {strings.t(LOCAL.checkFit)}
        </Btn>
        <span style={tag}>{strings.t(LOCAL.offline)}</span>
      </div>
      {fitText !== null ? (
        <div
          role="status"
          data-ai-fit={
            fit && "scope" in fit
              ? `${fit.scope}:${fit.overset > 0 ? "overset" : "fits"}`
              : "failed"
          }
        >
          {fitText}
        </div>
      ) : null}
    </div>
  );
}
