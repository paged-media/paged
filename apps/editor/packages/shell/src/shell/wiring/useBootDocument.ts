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

import { t } from "@paged-media/strings";
import { useEffect, useRef } from "react";
import { openInApplication } from "../../state/commands/application-files";
import { mintBlankDocument } from "../../state/commands/file-commands";
import { useDocument } from "../../state/document-context";
import { keepsKindFiles } from "../../state/documents/document-kind";
import { LOAD } from "../../state/messages";
import { useOperationFeedback } from "../../state/operation-feedback";
import { useOptionalPaged } from "../../state/paged-editor";
import { shellWarning } from "../shell-warning";

/** Solo mode — the boot artboard (`PagedShell`'s `initialDocumentSizePt`),
 *  or a new document of the application's own kind (editor ADR 1266),
 *  which gives way to anything asked for meanwhile.
 *
 *  Fires ONCE, and only when there is genuinely no document. Guarded by a
 *  ref rather than by `handle` alone because `handle` transitions null →
 *  set asynchronously and a second pass would mint a second document over
 *  the first. */
export function useBootDocument(
  initialDocumentSizePt: readonly [number, number] | undefined,
  setStatus: (s: string) => void,
): void {
  const paged = useOptionalPaged();
  const { handle } = useDocument();
  const feedback = useOperationFeedback();
  const bootDocRef = useRef(false);
  useEffect(() => {
    if (bootDocRef.current || !paged || handle) return;
    const sinks = {
      setStatus,
      pushWarning: (w: string) => feedback.report(shellWarning(w)),
    };
    if (keepsKindFiles(paged.scope)) {
      bootDocRef.current = true;
      void openInApplication(paged, { yields: true }, sinks);
      return;
    }
    if (!initialDocumentSizePt) return;
    bootDocRef.current = true;
    void mintBlankDocument(paged, initialDocumentSizePt, sinks).catch((err) => {
      // A boot document that fails must SAY so. Silently continuing
      // leaves an app whose every plugin menu entry is greyed for a
      // reason the user cannot see.
      bootDocRef.current = false;
      feedback.report({
        ...shellWarning(t(LOAD.initialFailed, { error: String(err) })),
        outcome: "fatal-failure",
        persistent: true,
      });
    });
  }, [initialDocumentSizePt, paged, handle, setStatus, feedback]);
}
