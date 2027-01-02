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

import { useEffect } from "react";
import { openAssistant } from "../../ai/assistant-session";
import { notifyNewDocumentDialog } from "../../chrome/NewDocumentDialog";
import { chooseFiles } from "../../lib/file-chooser";
import { buildExportPdfCommand } from "../../state/commands/export-commands";
import {
  buildNewDocumentCommand,
  buildNewFromBriefCommand,
  buildOpenIdmlCommand,
} from "../../state/commands/file-commands";
import {
  buildExportAseCommand,
  buildImportAseCommand,
} from "../../state/commands/library-commands";
import { buildNewDocumentDialogCommand } from "../../state/commands/new-document";
import { scopeOf, useEditorScope } from "../../state/editor-scope";
import { useOperationFeedback } from "../../state/operation-feedback";
import { useRegistries } from "../../state/registries-context";
import { shellWarning } from "../shell-warning";
import { pickDocumentFile } from "./pick-document-file";

/** The shell's built-in file commands: Open (a programmatic file dialog,
 *  so the palette can invoke it without depending on the header's
 *  `<input type="file">`), New, New document…, New from a brief…, the
 *  swatch-library import/export, and Export PDF…. */
export function useFileCommands(
  setStatus: (s: string) => void,
  /** The profile's document size (ADR 213): what New makes, as the start
   *  did. Absent: US Letter. */
  defaultSizePt?: readonly [number, number],
): void {
  const scope = useEditorScope();
  const registries = useRegistries();
  const feedback = useOperationFeedback();
  useEffect(() => {
    const handle = registries.commands.register(
      buildOpenIdmlCommand({
        pickFile: async () => pickDocumentFile(registries, { scope }),
        defaultSizePt,
        setStatus,
        pushWarning: (w) => feedback.report(shellWarning(w)),
      }),
    );
    // File ▸ New — mint a blank document through the engine. Shares
    // setStatus/pushWarning with Open so menu + palette + tests reach
    // one path.
    const newDoc = registries.commands.register(
      buildNewDocumentCommand({
        defaultSizePt,
        setStatus,
        pushWarning: (w) => feedback.report(shellWarning(w)),
      }),
    );
    // Editor ADR 1220 — File ▸ New document… opens the dialog; its Create
    // runs `paged.file.new` with the setup.
    const newDocDialog = registries.commands.register(
      buildNewDocumentDialogCommand((paged) =>
        notifyNewDocumentDialog(scopeOf(paged)),
      ),
    );
    // ADR 221 — File ▸ New from a brief… (Claude builds the document).
    const newFromBrief = registries.commands.register(
      buildNewFromBriefCommand(() => openAssistant(scope, { view: "brief" })),
    );
    // Concept 2 — swatch-library import/export commands.
    const importAse = registries.commands.register(
      buildImportAseCommand({
        pickFile: async () =>
          new Promise<File | null>((resolve) => {
            void chooseFiles({ accept: [".ase"] }).then((files) =>
              resolve(files[0] ?? null),
            );
          }),
        setStatus,
      }),
    );
    const exportAse = registries.commands.register(
      buildExportAseCommand({ setStatus }),
    );
    // Concept 3 — PDF export (opens the dialog; the dialog owns the
    // export loop).
    const exportPdf = registries.commands.register(buildExportPdfCommand());
    return () => {
      handle.dispose();
      newDoc.dispose();
      newDocDialog.dispose();
      newFromBrief.dispose();
      importAse.dispose();
      exportAse.dispose();
      exportPdf.dispose();
    };
  }, [registries, scope, feedback, setStatus, defaultSizePt]);
}
