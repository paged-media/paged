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

// The Web source panel's Check tab (Direct Layout 27.01): the browser
// preview of the version being edited (the draft, or the saved version when
// there is no draft), the notes on what the publication rendering does
// differently, the diagnostics, and the last saved rendering's report.

import { useSyncExternalStore, type ReactElement } from "react";

import type { BundleHost } from "@paged-media/plugin-api";
import { font, radius, space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";
import type { WebDiagnostic } from "../../../web-model/src";

import { hostHere } from "../open-document";
import {
  publicationResultOf,
  subscribePublicationResults,
  type PublicationResult,
} from "../publication-result";
import {
  formatDeferred,
  lastRenderReport,
  subscribeRenderReport,
} from "../render-report";
import { PublicationNotes } from "./element-inspector";
import { About, DOT, kicker, mutedNote } from "./source-styles";
import { SOURCE_TEXT as S } from "./source-text";
import type { PreviewFontBadge } from "./web-source-panel";

export interface SourceCheckProps {
  host: BundleHost;
  /** The frame whose saved source is edited (its string id). */
  frameId: string;
  /** Which version the preview shows: the unsaved draft, or the saved
   *  version (no draft). */
  previewing: "draft" | "saved";
  badge: PreviewFontBadge;
  /** The preview's trusted srcdoc. */
  srcDoc: string;
  /** The frame's content size in CSS px, when the host answers geometry. */
  frameSize: { width: number; height: number } | null;
  css: string;
  diagnostics: WebDiagnostic[];
  /** The frame's page (its folio), for the saved rendering's heading. */
  page: string | null;
}

/** The Check tab. */
export function SourceCheck({
  host,
  frameId,
  previewing,
  badge,
  srcDoc,
  frameSize,
  css,
  diagnostics,
  page,
}: SourceCheckProps): ReactElement {
  const { t } = useStrings();
  // ADR-020 readout — the last render/flow/bake outcome, read through a
  // subscription (module state read during render is computed once by the
  // React Compiler, ADR 229).
  const report = useSyncExternalStore(
    subscribeRenderReport,
    () => lastRenderReport(hostHere(host)),
    () => lastRenderReport(hostHere(host)),
  );
  // What the canvas drew of the saved version (publication-result.ts).
  const result = useSyncExternalStore(
    (l) => subscribePublicationResults(host, l),
    () => publicationResultOf(hostHere(host), frameId),
    () => publicationResultOf(hostHere(host), frameId),
  );
  const viewportWidth = frameSize?.width;
  return (
    <>
      <div
        style={{ ...kicker, marginTop: 0 }}
        data-web-render-kind="publication"
      >
        {page ? t(S.lastSavedRenderingOn, { page }) : t(S.lastSavedRendering)}
      </div>
      <PublicationResultView result={result} />
      <div style={kicker} data-web-preview-kind="browser">
        {t(previewing === "draft" ? S.browserPreview : S.browserPreviewSaved)}
      </div>
      <p style={{ margin: `0 0 ${space[1]}`, ...mutedNote }}>
        {t(S.browserPreviewNote)}
      </p>
      {/* Font badge: W1 honesty + the W-06 flip. When the asset store
          serves a used family's BYTES, the panel composes a real
          `@font-face` (object URL) into the srcdoc and the badge flips
          to "document fonts shown" for those families. While any used
          family is still a browser substitute (no bytes served, or a
          family missing from the document) the honest substitution
          badge stays. `data-badge-state` exposes which for tests. */}
      {badge.show && (
        <div
          data-web-font-badge
          data-badge-severity={badge.severity}
          data-badge-state={badge.state}
          role="note"
          style={{
            display: "flex",
            alignItems: "baseline",
            gap: space[2],
            margin: `0 0 ${space[1]}`,
            padding: "4px 8px",
            font: `var(--dock-text-3, 12px)/1.5 ${font.sans}`,
            color: "var(--pg-fg)",
            background: "var(--pg-muted)",
            border: "1px solid var(--pg-border)",
            borderRadius: radius.sm,
          }}
        >
          <span
            aria-hidden
            style={{
              width: 7,
              height: 7,
              flex: "none",
              borderRadius: radius.full,
              background:
                badge.severity === "review"
                  ? "var(--status-review)"
                  : badge.state === "shown"
                    ? "var(--status-approved)"
                    : "var(--status-info)",
              transform: "translateY(1px)",
            }}
          />
          {badge.state === "shown" ? (
            <span>
              {badge.shown.length > 0
                ? t(S.fontsShownList, { families: badge.shown.join(", ") })
                : t(S.fontsShown)}
            </span>
          ) : (
            <span
              title={
                badge.shown.length > 0
                  ? t(S.fromDocument, { families: badge.shown.join(", ") })
                  : undefined
              }
            >
              {t(S.fontsSubstituted)}
              {badge.unregistered.length > 0
                ? t(S.notInDocument, {
                    families: badge.unregistered.join(", "),
                  })
                : ""}
            </span>
          )}
        </div>
      )}
      {/* sandbox="" — no scripts, no same-origin: §6.1, page JS never
          runs. Paper-white ground: the preview shows CONTENT, and
          content colours stay literal by design. The stage scrolls
          horizontally when a declared viewport is wider than the
          panel. */}
      <div
        data-web-preview-stage
        style={{ overflow: viewportWidth ? "auto" : "visible", maxHeight: 420 }}
      >
        <iframe
          data-web-preview
          title={t(S.previewTitle)}
          sandbox=""
          // Trusted HTML, and the same object while the markup is the
          // same: a new one would navigate the preview (`trustedPreview`).
          srcDoc={srcDoc}
          style={{
            width: viewportWidth ? `${viewportWidth}px` : "100%",
            height: frameSize ? `${frameSize.height}px` : 180,
            background: "#ffffff",
            border: "1px solid var(--pg-border)",
            borderRadius: radius.sm,
          }}
        />
      </div>
      {/* The preview is the browser's rendering at the frame's size; the
          canvas is the engine's, re-rendered when the saved source or the
          frame's size changes (auto-render.ts). What still differs is said. */}
      <p
        data-web-preview-note
        style={{ margin: `${space[1]} 0 0`, ...mutedNote }}
      >
        {t(previewing === "draft" ? S.previewNote : S.previewNoteSaved)}
      </p>
      <About>{t(S.previewAbout)}</About>
      <PublicationNotes css={css} diagnostics={diagnostics} />
      {diagnostics.length > 0 && (
        <>
          <div style={kicker}>{t(S.diagnostics)}</div>
          <ul
            data-web-diagnostics
            style={{ listStyle: "none", margin: 0, padding: 0 }}
          >
            {diagnostics.map((d, i) => (
              <li
                key={i}
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  gap: space[2],
                  font: `var(--dock-text-2, 13px)/1.6 ${font.mono}`,
                  color: "var(--pg-fg)",
                }}
              >
                <span
                  aria-hidden
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: radius.full,
                    background: DOT[d.severity],
                    flex: "none",
                    transform: "translateY(-1px)",
                  }}
                />
                <span>
                  {d.line !== undefined ? `${d.line}: ` : ""}
                  {d.message}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {(() => {
        // ADR-020 readout — the last render/flow/bake outcome, previously
        // visible only in the log + Problems lane. Honest numbers straight
        // from the command outcome: frames submitted, the flow's overset
        // flag, the bake's deferred-kind counts.
        if (!report) return null;
        const OP_LABEL: Record<string, string> = {
          renderFrame: t(S.opRenderFrame),
          renderFlow: t(S.opRenderFlow),
          bake: t(S.opBake),
        };
        const deferredLine = formatDeferred(report.deferred);
        return (
          <>
            <div style={kicker} data-web-render-kind="command">
              {t(S.lastCommand)} · {t(S.flowAndRender)}
            </div>
            <div
              data-web-render-report={report.op}
              style={{
                font: `var(--dock-text-2, 13px)/1.6 ${font.mono}`,
                color: "var(--pg-fg)",
              }}
            >
              <div>
                {OP_LABEL[report.op] ?? report.op} #{report.seq} —{" "}
                {report.rendered
                  ? t(report.op === "bake" ? S.nativeItems : S.frames, {
                      count: report.submitted,
                    })
                  : t(S.engineNotLoaded)}
                {report.overset === true && (
                  <span
                    data-web-overset
                    style={{ color: "var(--status-review)" }}
                  >
                    {" "}
                    · {t(S.overset)}
                  </span>
                )}
                {report.overset === false && ` · ${t(S.fits)}`}
              </div>
              {deferredLine && (
                <div data-web-deferred style={{ color: "var(--pg-muted-fg)" }}>
                  {t(S.deferred, { list: deferredLine })}
                </div>
              )}
              {report.messages.map((m, i) => (
                <div key={i} style={{ color: "var(--pg-muted-fg)" }}>
                  {m}
                </div>
              ))}
            </div>
          </>
        );
      })()}
    </>
  );
}

const resultRow = {
  display: "flex",
  gap: space[2],
  margin: 0,
  font: `var(--dock-text-2, 13px)/1.6 ${font.sans}`,
  color: "var(--pg-fg)",
} as const;
const resultTerm = { color: "var(--pg-muted-fg)", minWidth: 64 } as const;

/** The publication rendering of the saved version: does it fit, and were
 *  its fonts drawn as set. */
function PublicationResultView({
  result,
}: {
  result: PublicationResult | null;
}): ReactElement {
  const { t } = useStrings();
  if (result === null)
    return (
      <p data-web-publication-result="none" style={{ margin: 0, ...mutedNote }}>
        {t(S.resultNone)}
      </p>
    );
  if (!result.rendered)
    return (
      <p
        data-web-publication-result="not-drawn"
        style={{ margin: 0, ...mutedNote }}
      >
        {t(S.resultNotDrawn, { why: result.messages[0] ?? "" })}
      </p>
    );
  const fonts =
    result.fontFallbacks === null
      ? "unreported"
      : result.fontFallbacks.length === 0
        ? "drawn"
        : "fallback";
  return (
    <dl data-web-publication-result={result.seq} style={{ margin: 0 }}>
      <div
        data-web-publication-overflow={result.overset ? "overset" : "fits"}
        style={resultRow}
      >
        <dt style={resultTerm}>{t(S.overflow)}</dt>
        <dd
          style={{
            margin: 0,
            color: result.overset ? "var(--status-review)" : undefined,
          }}
        >
          {!result.overset
            ? t(S.resultFits)
            : result.frames > 1
              ? t(S.resultOversetThread)
              : t(S.resultOverset)}
        </dd>
      </div>
      <div data-web-publication-fonts={fonts} style={resultRow}>
        <dt style={resultTerm}>{t(S.fonts)}</dt>
        <dd
          style={{
            margin: 0,
            color: fonts === "fallback" ? "var(--status-review)" : undefined,
          }}
        >
          {fonts === "unreported"
            ? t(S.resultFontsUnknown)
            : fonts === "drawn"
              ? t(S.resultFontsDrawn)
              : t(S.resultFontsFallback, {
                  faces: (result.fontFallbacks ?? []).join(", "),
                })}
        </dd>
      </div>
    </dl>
  );
}
