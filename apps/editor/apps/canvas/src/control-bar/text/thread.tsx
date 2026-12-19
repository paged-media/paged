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

// A loaded thread on the bar (study 09.15): a story's out-port is loaded
// (Continue story, or the frame's out-port) and the next press on the
// canvas places it. The bar says where it comes from (the page of its
// last frame), how much is left to place (the hidden lines), whether the
// frame under the pointer can take it and why not (the controller's
// destination), what a press does (Link here), and Cancel (Escape).
// The document's own groups stay — Pages above all, so the user can go
// to the page the story continues on without dropping it (R02).

import type { PageSummary } from "@paged-media/client";
import {
  useCollection,
  useOptionalThreading,
  type ThreadRefusal,
} from "@paged-media/shell";
import { BAR_CONTEXT, useFrameFlow } from "@paged-media/shell/control-bar-ui";
import { t, useStrings } from "@paged-media/strings";

import { textBar, type TextBarContribution } from "./kit";
import { TEXT } from "./messages";

const THREAD = [BAR_CONTEXT.thread] as const;

/** A page by its name ("7", "vii"), else its place. */
function usePageName(pageId: string | null): string | null {
  const pages = useCollection<PageSummary>("pages") ?? [];
  if (!pageId) return null;
  const page = pages.find((p) => p.selfId === pageId);
  if (!page) return null;
  return page.name ?? String(page.index + 1);
}

function From() {
  const strings = useStrings();
  const threading = useOptionalThreading();
  const page = usePageName(threading?.loaded?.sourcePageId ?? null);
  return (
    <span data-control-field="thread-from" style={readout}>
      {page ? strings.t(TEXT.fromPage, { page }) : "…"}
    </span>
  );
}

function Remaining() {
  const strings = useStrings();
  const threading = useOptionalThreading();
  const source = threading?.loaded?.sourceFrameId ?? null;
  const flow = useFrameFlow(
    source ? ({ kind: "textFrame", id: source } as never) : null,
  );
  const lines = flow?.oversetLines;
  return (
    <span
      data-control-field="thread-remaining"
      data-remaining-lines={lines ?? undefined}
      style={readout}
    >
      {!flow
        ? "…"
        : typeof lines === "number"
          ? strings.t(TEXT.oversetLines, { count: lines })
          : strings.t(TEXT.oversetCharacters, {
              count: flow.oversetCharacters,
            })}
    </span>
  );
}

const REASON: Record<ThreadRefusal, () => string> = {
  source: () => t(TEXT.refusedSource),
  hasText: () => t(TEXT.refusedHasText),
  inThread: () => t(TEXT.refusedInThread),
};

function Destination() {
  const strings = useStrings();
  const threading = useOptionalThreading();
  const d = threading?.destination ?? null;
  const page = usePageName(d?.pageId ?? null);
  const name = page
    ? strings.t(TEXT.frameOnPage, { page })
    : strings.t(TEXT.textFrame);
  const words = !d
    ? strings.t(TEXT.destinationNone)
    : d.eligible
      ? strings.t(TEXT.destinationEligible, { name })
      : strings.t(TEXT.destinationIneligible, {
          name,
          reason: REASON[d.reason ?? "hasText"](),
        });
  return (
    <span
      role="status"
      data-control-field="thread-destination"
      data-destination={!d ? "none" : d.eligible ? "eligible" : "ineligible"}
      data-destination-reason={d?.reason ?? undefined}
      style={{
        ...readout,
        color:
          d && !d.eligible
            ? "var(--status-error-fg)"
            : d
              ? "var(--pg-primary)"
              : "var(--pg-muted-fg)",
      }}
    >
      {words}
    </span>
  );
}

function LinkHere() {
  const strings = useStrings();
  const threading = useOptionalThreading();
  const d = threading?.destination ?? null;
  return (
    <span
      data-control-field="thread-link-here"
      data-link-here={d && !d.eligible ? "refused" : "ready"}
      title={strings.t(TEXT.linkHereTitle)}
      style={{
        ...readout,
        color: d && !d.eligible ? "var(--pg-muted-fg)" : readout.color,
      }}
    >
      {strings.t(TEXT.linkHere)}
    </span>
  );
}

function CancelThread() {
  const strings = useStrings();
  const threading = useOptionalThreading();
  return (
    <button
      type="button"
      data-control-field="thread-cancel"
      title={strings.t(TEXT.cancelThreadTitle)}
      disabled={!threading?.loaded}
      onClick={() => threading?.clearCursor()}
      style={button}
    >
      {strings.t(TEXT.cancelThread)}
    </button>
  );
}

export function threadContribution(): TextBarContribution {
  const { g, c } = textBar();
  return {
    groups: [g("thread", t(TEXT.threading), THREAD, 5, { collapse: "never" })],
    controls: [
      c("threadFrom", "thread", t(TEXT.from), THREAD, {
        type: "readout",
        minWidth: 64,
        render: From,
      }),
      c("threadRemaining", "thread", t(TEXT.remaining), THREAD, {
        type: "readout",
        minWidth: 64,
        render: Remaining,
      }),
      c("threadDestination", "thread", t(TEXT.destination), THREAD, {
        type: "readout",
        minWidth: 180,
        render: Destination,
      }),
      c("threadLinkHere", "thread", t(TEXT.linkHere), THREAD, {
        type: "readout",
        minWidth: 72,
        render: LinkHere,
      }),
      c("threadCancel", "thread", t(TEXT.cancelThread), THREAD, {
        type: "action",
        minWidth: 64,
        aliases: ["escape", "unload"],
        render: CancelThread,
      }),
    ],
  };
}

const readout: React.CSSProperties = {
  fontSize: 12,
  color: "var(--pg-fg)",
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
};

const button: React.CSSProperties = {
  height: 26,
  padding: "0 8px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "transparent",
  color: "var(--pg-fg)",
  fontSize: 12,
  whiteSpace: "nowrap",
  cursor: "pointer",
};
