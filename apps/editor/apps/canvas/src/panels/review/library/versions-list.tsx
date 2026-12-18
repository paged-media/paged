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

// Versions' saved versions (the brief's 15.08; ADR 180): the document's
// commits on main, newest first. The newest is Current; a version with a
// release name is a named milestone ("Press proof"); the others read by
// their time and the save's message. Restore… asks first, then commits the
// version again on top: a new head, so the version it replaces and every
// milestone stay in the list. Nothing rewinds.

import { ViewTransition, useState } from "react";
import type { CSSProperties } from "react";

import type { CommitInfo } from "@paged-media/repository";
import { FADE } from "@paged-media/shell";
import { color, font, radius, status } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

export const VERSIONS_WORDS = defineMessages("app.versionsList", {
  saved: "Saved versions",
  current: "Current",
  milestone: "Named milestone",
  agent: "agent",
  version: "Version {n}",
  restore: "Restore…",
  restoreTitle:
    "Make this version current again, as a new version; nothing is lost",
  restoreConfirm: "Make {name} the newest version?",
  restoreGo: "Restore",
  cancel: "Cancel",
  restoreNote:
    "Restoring creates a new version. Today's edits remain in history.",
  download: "Download",
  release: "Release",
  releaseTitle: "Name this version as a milestone; a milestone never moves",
  releaseName: "Milestone name",
  releasePlaceholder: "Press proof",
});

const W = VERSIONS_WORDS;

export interface VersionsListProps {
  /** The document's versions on main, newest first. */
  log: readonly CommitInfo[];
  /** Release names by version (`hash → "press-proof, v1"`). */
  releases: Readonly<Record<string, string>>;
  onRestore: (version: CommitInfo, label: string, n: number) => void;
  onDownload: (version: CommitInfo) => void;
  onRelease: (version: CommitInfo, name: string) => void;
}

/** The milestone name a release is stored under: no spaces. */
export function releaseSlug(name: string): string {
  return name.trim().replace(/\s+/g, "-");
}

/** A release's name as a person wrote it: `Press-proof` reads "Press proof". */
export function milestoneName(release: string): string {
  return release.replace(/-/g, " ");
}

export function VersionsList({
  log,
  releases,
  onRestore,
  onDownload,
  onRelease,
}: VersionsListProps) {
  const strings = useStrings();
  const [confirming, setConfirming] = useState<string | null>(null);
  const [releasing, setReleasing] = useState<string | null>(null);
  const [releaseName, setReleaseName] = useState("");
  const time = (ts: number) =>
    new Date(ts).toLocaleTimeString(strings.locale, {
      hour: "2-digit",
      minute: "2-digit",
    });
  const date = (ts: number) =>
    new Date(ts).toLocaleDateString(strings.locale, { dateStyle: "medium" });
  return (
    <section data-library-saved-versions="">
      <div style={kicker}>{strings.t(W.saved)}</div>
      <ul data-library-versions style={listStyle}>
        {log.map((c, i) => {
          const n = log.length - i;
          const milestone = releases[c.hash];
          const title =
            i === 0 ? strings.t(W.current) : (milestone ?? `${date(c.ts)}`);
          return (
            <ViewTransition key={c.hash} enter={FADE} exit={FADE} update="none">
              <li
                data-library-version={c.hash}
                data-library-current={i === 0 ? "" : undefined}
                data-library-milestone={milestone ?? undefined}
                style={rowStyle}
              >
                <div style={lineStyle}>
                  <span style={{ minWidth: 0 }}>
                    <strong data-library-version-title>{title}</strong>
                    <span style={muted}> · {time(c.ts)}</span>
                  </span>
                  {milestone && i === 0 && (
                    <span style={{ ...mono, color: status.ok }}>
                      {milestone}
                    </span>
                  )}
                </div>
                <div style={{ ...muted, fontSize: 11 }}>
                  {milestone && i > 0 ? `${strings.t(W.milestone)} · ` : ""}
                  {c.message}
                  {c.agent && (
                    <span
                      style={{
                        ...mono,
                        marginLeft: 6,
                        color: "var(--status-warn)",
                      }}
                    >
                      {strings.t(W.agent)}
                    </span>
                  )}
                </div>
                <div style={actionsStyle}>
                  {/* Labelled for people (PN-353): the version's number
                      and who made it; the hash is only the tooltip. */}
                  <span
                    style={{ ...mono, color: "var(--pg-muted-fg)" }}
                    title={c.hash}
                    data-library-version-label
                  >
                    {strings.t(W.version, { n })}
                    {c.author ? ` · ${c.author}` : ""}
                  </span>
                  {i > 0 && (
                    <button
                      type="button"
                      data-library-restore
                      aria-expanded={confirming === c.hash}
                      style={button}
                      title={strings.t(W.restoreTitle)}
                      onClick={() =>
                        setConfirming(confirming === c.hash ? null : c.hash)
                      }
                    >
                      {strings.t(W.restore)}
                    </button>
                  )}
                  <button
                    type="button"
                    data-library-download
                    style={button}
                    onClick={() => onDownload(c)}
                  >
                    {strings.t(W.download)}
                  </button>
                  <button
                    type="button"
                    data-library-release
                    style={button}
                    title={strings.t(W.releaseTitle)}
                    aria-expanded={releasing === c.hash}
                    onClick={() => {
                      setReleasing(releasing === c.hash ? null : c.hash);
                      setReleaseName("");
                    }}
                  >
                    {strings.t(W.release)}
                  </button>
                </div>
                {confirming === c.hash && (
                  <div data-library-restore-confirm style={confirmStyle}>
                    <span>{strings.t(W.restoreConfirm, { name: title })}</span>
                    <span style={{ ...muted, fontSize: 11 }}>
                      {strings.t(W.restoreNote)}
                    </span>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        data-library-restore-go
                        style={button}
                        onClick={() => {
                          setConfirming(null);
                          onRestore(c, title, n);
                        }}
                      >
                        {strings.t(W.restoreGo)}
                      </button>
                      <button
                        type="button"
                        // The safe choice takes the focus (ADR 233 §1).
                        autoFocus
                        style={button}
                        onClick={() => setConfirming(null)}
                      >
                        {strings.t(W.cancel)}
                      </button>
                    </div>
                  </div>
                )}
                {releasing === c.hash && (
                  <form
                    data-library-release-form
                    style={{
                      display: "flex",
                      gap: 6,
                      marginTop: 4,
                      alignItems: "center",
                    }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const name = releaseSlug(releaseName);
                      if (!name) return;
                      setReleasing(null);
                      onRelease(c, name);
                    }}
                  >
                    <input
                      autoFocus
                      aria-label={strings.t(W.releaseName)}
                      placeholder={strings.t(W.releasePlaceholder)}
                      data-library-release-name
                      value={releaseName}
                      onChange={(e) => setReleaseName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setReleasing(null);
                      }}
                      style={{ ...button, flex: 1, minWidth: 0 }}
                    />
                    <button
                      type="submit"
                      data-library-release-confirm
                      style={button}
                      disabled={!releaseName.trim()}
                    >
                      {strings.t(W.release)}
                    </button>
                    <button
                      type="button"
                      style={button}
                      onClick={() => setReleasing(null)}
                    >
                      {strings.t(W.cancel)}
                    </button>
                  </form>
                )}
              </li>
            </ViewTransition>
          );
        })}
      </ul>
      {log.length > 1 && (
        <p data-library-restore-note style={{ ...muted, fontSize: 11 }}>
          {strings.t(W.restoreNote)}
        </p>
      )}
    </section>
  );
}

const mono = { fontFamily: font.mono, fontSize: 11 } as const;

const muted: CSSProperties = { color: "var(--pg-muted-fg)" };

const kicker: CSSProperties = {
  fontSize: 10,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "var(--pg-muted-fg)",
  margin: "12px 0 6px",
};

const button: CSSProperties = {
  ...mono,
  cursor: "pointer",
  background: "transparent",
  color: "var(--pg-fg)",
  border: `1px solid ${color.border}`,
  borderRadius: radius.sm,
  padding: "1px 6px",
};

const listStyle: CSSProperties = { listStyle: "none", margin: 0, padding: 0 };

const rowStyle: CSSProperties = {
  padding: "5px 0",
  borderTop: `1px solid ${color.border}`,
  display: "grid",
  gap: 2,
};

const lineStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 8,
};

const actionsStyle: CSSProperties = {
  display: "flex",
  gap: 6,
  marginTop: 3,
  alignItems: "center",
  flexWrap: "wrap",
};

const confirmStyle: CSSProperties = {
  display: "grid",
  gap: 4,
  marginTop: 4,
  padding: 6,
  border: `1px solid ${color.border}`,
  borderRadius: radius.sm,
};
