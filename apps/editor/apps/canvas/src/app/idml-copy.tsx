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

// File ▸ Export IDML copy… (Direct Layout 13.21): the copy is prepared
// first, and when the exporter reports that something in it is converted
// (its appearance may differ) or left out, the person reviews those items,
// sorted into the two, before the browser is asked to download it. Cancel
// hands nothing over. The copy never becomes the working file: the open
// document keeps its own file and its save destination (editor ADR 1221).

import { useSyncExternalStore } from "react";
import type { CSSProperties } from "react";

import type { LossEntry } from "@paged-media/client";
import {
  createValueStore,
  ModalDialog,
  ModalDialogTitle,
  operationFeedbackOf,
  documentScoped,
  useEscapeHandler,
  useScoped,
  type EditorScope,
  type SaveTarget,
} from "@paged-media/shell";
import { color, radius } from "@paged-media/panel-kit";
import { defineMessages, t, useStrings } from "@paged-media/strings";

import { downloadBytes } from "../document/shell-file-saver";
import {
  areaLabel,
  areaOf,
  explainLoss,
  severityOfLoss,
} from "../panels/review/compatibility-report";
import { recordCompatReport } from "../panels/review/compatibility-report-store";

const M = defineMessages("app.idmlCopy", {
  title: "Export IDML copy",
  needReview:
    "{count, plural, one {# item needs} other {# items need}} review before you share this interchange copy.",
  review: "Compatibility review",
  approximated: "Appearance may differ",
  dropped: "Not in the copy",
  pages: "p {pages}",
  copyName: "Copy name",
  workingFile: "Working file",
  notSaved: "No working file yet",
  inLibrary: "In this browser's library",
  byHost: "Saved by the host application",
  keeps: "Exporting keeps your Paged working file and its save destination.",
  cancel: "Cancel",
  exportCopy: "Export copy",
  action: "Export IDML copy",
  downloaded: "Download started: {file}",
});

const MIME = "application/vnd.adobe.indesign-idml-package";

/** A prepared copy waiting for its review. */
export interface IdmlCopyReview {
  readonly copyName: string;
  readonly working: WorkingFile;
  /** The findings that need a look: converted, then left out. */
  readonly approximated: readonly LossEntry[];
  readonly dropped: readonly LossEntry[];
  answer(exportIt: boolean): void;
}

const REVIEW = documentScoped("idmlCopyReview", () =>
  createValueStore<IdmlCopyReview | null>(null),
);

/** The copy's name: the document's, with the interchange extension. */
export function idmlCopyName(name: string): string {
  const base = name.replace(/\.(idml|paged|indd|pdf)$/i, "") || "document";
  return `${base}.idml`;
}

/** The findings a review shows: what is converted and what is left out
 *  (a note changes nothing visible and stays in the report). */
export function idmlCopyFindings(lost: readonly LossEntry[]): {
  approximated: LossEntry[];
  dropped: LossEntry[];
} {
  return {
    approximated: lost.filter((l) => severityOfLoss(l) === "approximated"),
    dropped: lost.filter((l) => severityOfLoss(l) === "dropped"),
  };
}

/** The working file as the review names it. */
export type WorkingFile =
  | { kind: "file"; name: string }
  | { kind: "library" }
  | { kind: "host" }
  | { kind: "none" };

/** The working file of a save target (`saveTargetOf`). */
export function workingFileOf(target: SaveTarget): WorkingFile {
  if (target.kind === "file") return { kind: "file", name: target.name };
  if (target.kind === "library") return { kind: "library" };
  if (target.kind === "host") return { kind: "host" };
  return { kind: "none" };
}

export interface IdmlCopyContext {
  scope: EditorScope;
  client: {
    exportIdml(): Promise<{ bytes: Uint8Array; lost: LossEntry[] }>;
  };
  /** The document's name (the copy's is made from it). */
  documentName: string;
  /** The working file the copy leaves as it is. */
  working: WorkingFile;
  /** Where the bytes go; a browser download by default. */
  download?: (bytes: Uint8Array, name: string) => void;
}

/**
 * Prepare the copy, have its findings reviewed when there are any, then
 * request the download. "downloaded": the browser was asked;
 * "cancelled": nothing was handed over.
 */
export async function exportIdmlCopy(
  c: IdmlCopyContext,
): Promise<"downloaded" | "cancelled"> {
  const { bytes, lost } = await c.client.exportIdml();
  const copyName = idmlCopyName(c.documentName);
  // Editor ADR 1222: what InDesign will not get is said, never dropped.
  recordCompatReport(c.scope, {
    id: "paged.document|export.idml",
    direction: "export",
    format: "idml",
    name: copyName,
    losses: lost,
    source: "paged.document",
  });
  const findings = idmlCopyFindings(lost);
  if (findings.approximated.length + findings.dropped.length > 0) {
    const store = c.scope.get(REVIEW);
    const go = await new Promise<boolean>((resolve) => {
      store.get()?.answer(false);
      const review: IdmlCopyReview = {
        copyName,
        working: c.working,
        ...findings,
        answer(exportIt) {
          if (store.get() !== review) return;
          store.set(null);
          resolve(exportIt);
        },
      };
      store.set(review);
    });
    if (!go) return "cancelled";
  }
  (c.download ?? ((b, n) => downloadBytes(b, n, MIME)))(bytes, copyName);
  operationFeedbackOf(c.scope).report({
    action: t(M.action),
    outcome: "success",
    title: t(M.downloaded, { file: copyName }),
    document: "unchanged",
    source: "paged.document",
  });
  return "downloaded";
}

/** The review, mounted once beside the shell. */
export function IdmlCopyDialog() {
  const store = useScoped(REVIEW);
  const review = useSyncExternalStore(store.subscribe, store.get, store.get);
  return review ? <ReviewForm review={review} /> : null;
}

function ReviewForm({ review }: { review: IdmlCopyReview }) {
  const strings = useStrings();
  const cancel = () => review.answer(false);
  useEscapeHandler({
    id: "paged.idmlCopy",
    tier: "modal",
    isActive: () => true,
    resolve: () => cancel(),
  });
  const count = review.approximated.length + review.dropped.length;
  const item = (l: LossEntry, i: number) => (
    <li key={`${l.code}:${i}`} data-idml-copy-item={l.code} style={itemStyle}>
      <span style={{ fontWeight: 600 }}>{areaLabel(areaOf(l), strings.t)}</span>
      {" · "}
      {explainLoss(l, strings.t)}
      {l.pages && l.pages.length > 0
        ? ` · ${strings.t(M.pages, {
            pages: l.pages.map((p) => p + 1).join(", "),
          })}`
        : ""}
    </li>
  );
  return (
    <ModalDialog onClose={cancel} data-idml-copy-dialog="" style={dialogStyle}>
      <ModalDialogTitle
        id="idml-copy-title"
        style={{
          margin: "0 0 8px",
          fontSize: "var(--dock-text)",
          fontWeight: 600,
        }}
      >
        {strings.t(M.title)}
      </ModalDialogTitle>
      <p data-idml-copy-count={count} style={leadStyle}>
        {strings.t(M.needReview, { count })}
      </p>
      <h3 style={headingStyle}>{strings.t(M.review)}</h3>
      {review.approximated.length > 0 && (
        <section data-idml-copy-group="approximated">
          <div style={groupStyle}>{strings.t(M.approximated)}</div>
          <ul style={listStyle}>{review.approximated.map(item)}</ul>
        </section>
      )}
      {review.dropped.length > 0 && (
        <section data-idml-copy-group="dropped">
          <div style={groupStyle}>{strings.t(M.dropped)}</div>
          <ul style={listStyle}>{review.dropped.map(item)}</ul>
        </section>
      )}
      <dl style={factsStyle}>
        <dt style={termStyle}>{strings.t(M.copyName)}</dt>
        <dd data-idml-copy-name="" style={valueStyle}>
          {review.copyName}
        </dd>
        <dt style={termStyle}>{strings.t(M.workingFile)}</dt>
        <dd data-idml-copy-working="" style={valueStyle}>
          {review.working.kind === "file"
            ? review.working.name
            : strings.t(
                review.working.kind === "library"
                  ? M.inLibrary
                  : review.working.kind === "host"
                    ? M.byHost
                    : M.notSaved,
              )}
        </dd>
      </dl>
      <p style={leadStyle}>{strings.t(M.keeps)}</p>
      <div style={footerStyle}>
        <button
          type="button"
          data-idml-copy-cancel=""
          autoFocus
          onClick={cancel}
          style={buttonStyle(false)}
        >
          {strings.t(M.cancel)}
        </button>
        <button
          type="button"
          data-idml-copy-export=""
          onClick={() => review.answer(true)}
          style={buttonStyle(true)}
        >
          {strings.t(M.exportCopy)}
        </button>
      </div>
    </ModalDialog>
  );
}

const dialogStyle: CSSProperties = {
  width: "min(480px, 92vw)",
  maxHeight: "86vh",
  overflowY: "auto",
  padding: 18,
  borderRadius: radius.lg,
  border: `1px solid ${color.border}`,
  background: color.elevated,
  color: color.fg,
};

const leadStyle: CSSProperties = {
  margin: "0 0 10px",
  fontSize: "var(--dock-text)",
};

const headingStyle: CSSProperties = {
  margin: "0 0 6px",
  fontSize: "var(--dock-text-2)",
  fontWeight: 600,
  color: color.mutedFg,
};

const groupStyle: CSSProperties = {
  fontSize: "var(--dock-text)",
  fontWeight: 600,
  margin: "6px 0 2px",
};

const listStyle: CSSProperties = {
  listStyle: "none",
  margin: "0 0 6px",
  padding: 0,
  display: "grid",
  gap: 4,
};

const itemStyle: CSSProperties = {
  fontSize: "var(--dock-text)",
  lineHeight: 1.4,
};

const factsStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "auto 1fr",
  gap: "4px 12px",
  margin: "10px 0",
  fontSize: "var(--dock-text)",
};

const termStyle: CSSProperties = { color: color.mutedFg };

const valueStyle: CSSProperties = { margin: 0 };

const footerStyle: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 8,
  marginTop: 14,
};

function buttonStyle(primary: boolean): CSSProperties {
  return {
    padding: "6px 14px",
    borderRadius: 7,
    fontSize: "var(--dock-text)",
    border: `1px solid ${color.border}`,
    background: primary ? color.primary : "transparent",
    color: primary ? color.primaryFg : color.fg,
  };
}
