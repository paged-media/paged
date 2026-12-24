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

// What a failure screen (the engine stopped, the editor crashed) says is
// kept of the work, and the report it copies: each open document's last
// recovery copy and last save, the error, the time and the browser.

import { useState, useSyncExternalStore } from "react";
import type { SaveState } from "@paged-media/repository";
import { useStrings, type Strings } from "@paged-media/strings";

import { Button } from "../components/ui/button";
import { useDocumentNames } from "../state/documents/names";
import { useDocumentSessions } from "../state/documents/sessions";
import {
  useEditorScope,
  useOwnEditorScope,
  type EditorScope,
} from "../state/editor-scope";
import { recoveryPoint, type RecoveryPointView } from "../state/recovery";
import { saveStateOf } from "../state/save-status";
import { ENGINE_FAILURE } from "./messages";

/** A document a failure screen speaks of; `name` only where several are
 *  open. */
export interface KeptDocument {
  key: string;
  scope: EditorScope;
  name: string | null;
}

export function useKeptDocuments(): KeptDocument[] {
  const scope = useEditorScope();
  const editor = useOwnEditorScope();
  const names = useDocumentNames(editor);
  const { open } = useDocumentSessions(editor);
  return open.length > 1
    ? open.map((d) => ({
        key: d.key,
        scope: d.scope,
        name: names.get(d.key) ?? null,
      }))
    : [{ key: "", scope, name: null }];
}

/** Copy report: `title`, the error and what is kept, on the clipboard. */
export function CopyReportButton({
  title,
  error,
  documents,
}: {
  title: string;
  error: string;
  documents: readonly KeptDocument[];
}) {
  const strings = useStrings();
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const copyReport = () => {
    const report = [
      title,
      strings.t(ENGINE_FAILURE.reportAt, { time: new Date().toISOString() }),
      strings.t(ENGINE_FAILURE.reportError, { message: error }),
      ...documents.flatMap((d) => [
        ...(d.name === null ? [] : [d.name]),
        strings.t(ENGINE_FAILURE.reportRecovery, {
          point: pointText(recoveryPoint(d.scope).current(), strings),
        }),
        strings.t(ENGINE_FAILURE.reportSaved, {
          saved: savedText(saveStateOf(d.scope).get().saved, strings),
        }),
      ]),
      strings.t(ENGINE_FAILURE.reportAgent, {
        agent: typeof navigator === "undefined" ? "" : navigator.userAgent,
      }),
    ].join("\n");
    const clipboard =
      typeof navigator === "undefined" ? undefined : navigator.clipboard;
    if (!clipboard) {
      setCopy("failed");
      return;
    }
    clipboard.writeText(report).then(
      () => setCopy("copied"),
      () => setCopy("failed"),
    );
  };
  return (
    <Button
      size="sm"
      variant="ghost"
      data-engine-copy-report={copy}
      onClick={copyReport}
    >
      {strings.t(
        copy === "copied"
          ? ENGINE_FAILURE.copied
          : copy === "failed"
            ? ENGINE_FAILURE.copyFailed
            : ENGINE_FAILURE.copyReport,
      )}
    </Button>
  );
}

const timeText = (at: number, strings: Strings) =>
  new Date(at).toLocaleTimeString(strings.locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

/** The last recovery copy of a document, or that there is none. */
function pointText(
  point: ReturnType<RecoveryPointView["current"]>,
  strings: Strings,
): string {
  if (point === "not-kept") return strings.t(ENGINE_FAILURE.notKept);
  if (point === "none") return strings.t(ENGINE_FAILURE.noPoint);
  const time = timeText(point.at, strings);
  const changes = strings.t(ENGINE_FAILURE.changes, { count: point.edits });
  return point.revision === null
    ? strings.t(ENGINE_FAILURE.point, { time, changes })
    : strings.t(ENGINE_FAILURE.pointRevision, {
        time,
        revision: point.revision,
        changes,
      });
}

/** Where and when a document was saved last in this session. */
function savedText(saved: SaveState["saved"], strings: Strings): string {
  if (!saved) return strings.t(ENGINE_FAILURE.notSaved);
  const where = saved.where
    .map((w) =>
      w.kind === "host"
        ? strings.t(ENGINE_FAILURE.whereHost)
        : w.kind === "library"
          ? strings.t(ENGINE_FAILURE.whereLibrary)
          : w.kind === "download"
            ? strings.t(ENGINE_FAILURE.whereDownload, { name: w.name })
            : w.kind === "file"
              ? w.name
              : w.repo,
    )
    .join(", ");
  const time = timeText(saved.at, strings);
  return saved.revision === null
    ? strings.t(ENGINE_FAILURE.saved, { where, time })
    : strings.t(ENGINE_FAILURE.savedRevision, {
        where,
        time,
        revision: saved.revision,
      });
}

/** What is kept of one document: its last recovery copy and its last save,
 *  after its name where several are open. */
export function DocumentCopies({
  scope,
  name,
}: {
  scope: EditorScope;
  name: string | null;
}) {
  const strings = useStrings();
  const points = recoveryPoint(scope);
  const point = useSyncExternalStore(
    points.subscribe,
    points.current,
    points.current,
  );
  const saves = saveStateOf(scope);
  const { saved } = useSyncExternalStore(saves.subscribe, saves.get, saves.get);
  return (
    <span
      data-engine-document={name ?? undefined}
      style={name === null ? undefined : { display: "block" }}
    >
      {name !== null && <strong>{name}: </strong>}
      <span
        data-engine-recovery-point={
          typeof point === "object" ? "confirmed" : point
        }
      >
        {pointText(point, strings)}
      </span>
      {" · "}
      <span data-engine-saved={saved ? "saved" : "none"}>
        {savedText(saved, strings)}
      </span>
    </span>
  );
}
