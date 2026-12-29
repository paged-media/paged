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

// The editor's own interface failed while it drew itself. This takes its
// place: what happened in plain words, what is kept of the work, and the
// way on. As in the engine-failure notice, only an editor that is the page
// reloads it; an embedded one offers its host's restart, or says to open it
// again. The error itself is under Details and in the copied report.

import { useState } from "react";
import { useStrings } from "@paged-media/strings";

import { Button } from "../components/ui/button";
import { hostRestart } from "../chrome/EngineFailureNotice";
import {
  CopyReportButton,
  DocumentCopies,
  useKeptDocuments,
} from "../chrome/failure-report";
import { CRASH, ENGINE_FAILURE } from "../chrome/messages";
import type { EditorScope } from "../state/editor-scope";

export function CrashScreen({
  error,
  scope,
  ownsPage,
}: {
  error: Error;
  scope: EditorScope;
  ownsPage: boolean;
}) {
  const strings = useStrings();
  const documents = useKeptDocuments();
  // Read as the screen first draws: the editor's effects that handed the
  // restart over are undone once it is gone.
  const [restart] = useState(() => hostRestart(scope));
  const run = ownsPage ? () => location.reload() : restart;
  return (
    <div role="alert" data-editor-crash="" style={screenStyle}>
      <h1 style={{ margin: 0, fontSize: 18 }}>{strings.t(CRASH.title)}</h1>
      <p style={{ margin: 0 }}>
        {strings.t(
          ownsPage ? CRASH.body : restart ? CRASH.bodyRestart : CRASH.bodyHost,
        )}
      </p>
      <p style={{ margin: 0 }}>
        {documents.map((d) => (
          <DocumentCopies key={d.key} scope={d.scope} name={d.name} />
        ))}
      </p>
      <div style={{ display: "flex", gap: 8 }}>
        {run && (
          <Button
            size="sm"
            data-crash-recovery={ownsPage ? "reload" : "restart"}
            onClick={run}
          >
            {strings.t(
              ownsPage ? ENGINE_FAILURE.reload : ENGINE_FAILURE.restart,
            )}
          </Button>
        )}
        <CopyReportButton
          title={strings.t(CRASH.reportTitle)}
          error={error.stack ?? error.message}
          documents={documents}
        />
      </div>
      <details>
        <summary>{strings.t(CRASH.details)}</summary>
        <pre style={stackStyle}>{error.stack ?? error.message}</pre>
      </details>
    </div>
  );
}

const screenStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 12,
  maxWidth: 560,
  margin: "0 auto",
  padding: "48px 16px",
  color: "var(--fg)",
  fontSize: "var(--dock-text)",
};

const stackStyle: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: "var(--dock-text-2)",
  overflow: "auto",
  whiteSpace: "pre-wrap",
};
