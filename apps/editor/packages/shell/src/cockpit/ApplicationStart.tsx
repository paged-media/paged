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

// The start screen of an application with documents of its own (editor ADR
// 1266): what stands in its centre while nothing is open. The application
// starts with a new document, so a person meets this after Close, or when
// the document could not be made. A kind that begins with a choice brings its
// own (`DocumentKindContribution.start`, editor ADR 1271), and a person meets
// that one first.

import { defineMessages, useStrings } from "@paged-media/strings";

import {
  documentKindOf,
  openExtensions,
  useApplicationStage,
} from "../state/documents/document-kind";
import { useEditorScope } from "../state/editor-scope";
import { useRegistryView } from "../state/live";
import { useRegistries } from "../state/registries-context";

const M = defineMessages("shell.applicationStart", {
  title: "No document is open",
  starting: "Starting…",
  opening: "Opening…",
  newDocument: "New",
  open: "Open…",
  formats: "Opens {formats}. Drop a file here, or choose one.",
  missing:
    "A part of this editor did not load. Reload the page to use it. Nothing was lost.",
});

const NEW = "paged.file.new";
const OPEN = "paged.file.openIdml";

export function ApplicationStart() {
  const strings = useStrings();
  const scope = useEditorScope();
  const registries = useRegistries();
  const documentKinds = useRegistryView(registries.documentKinds);
  const commands = useRegistryView(registries.commands);
  const stage = useApplicationStage();
  const kind = documentKindOf({ scope, registries: { documentKinds } });
  if (stage !== "none")
    return (
      <div style={wrapStyle} data-application-start={stage}>
        <p role="status" style={quietStyle}>
          {strings.t(stage === "opening" ? M.opening : M.starting)}
        </p>
      </div>
    );
  const Start = kind?.start;
  if (Start)
    return (
      <div style={wrapStyle} data-application-start="choice">
        <Start
          newDocument={(answers) => void commands.invoke(NEW, answers)}
          open={() => void commands.invoke(OPEN)}
        />
      </div>
    );
  return (
    <div style={wrapStyle} data-application-start="none">
      <div style={bodyStyle}>
        <p style={titleStyle}>{strings.t(M.title)}</p>
        {kind ? (
          <>
            <div style={actionsStyle}>
              <StartButton id={NEW} label={strings.t(M.newDocument)} primary />
              <StartButton id={OPEN} label={strings.t(M.open)} />
            </div>
            {(commands.offered?.(OPEN) ?? true) && (
              <p style={quietStyle} data-application-start-formats>
                {strings.t(M.formats, { formats: openExtensions(kind) })}
              </p>
            )}
          </>
        ) : (
          <p role="alert" style={quietStyle}>
            {strings.t(M.missing)}
          </p>
        )}
      </div>
    </div>
  );
}

/** A command of the start screen, where the editor offers it. */
function StartButton({
  id,
  label,
  primary = false,
}: {
  id: string;
  label: string;
  primary?: boolean;
}) {
  const commands = useRegistryView(useRegistries().commands);
  if (commands.offered?.(id) === false) return null;
  return (
    <button
      type="button"
      data-application-start-command={id}
      className={
        primary ? "pg-outline-button pg-primary-button" : "pg-outline-button"
      }
      onClick={() => void commands.invoke(id)}
    >
      {label}
    </button>
  );
}

const wrapStyle: React.CSSProperties = {
  position: "absolute",
  inset: 0,
  display: "flex",
  padding: 16,
  overflow: "auto",
  fontSize: "var(--dock-text)",
  background: "var(--canvas-surround)",
};

const bodyStyle: React.CSSProperties = {
  width: 420,
  maxWidth: "100%",
  minWidth: 0,
  textAlign: "start",
  margin: "auto",
};

const titleStyle: React.CSSProperties = {
  fontWeight: 600,
  color: "var(--pg-fg)",
  margin: "0 0 12px",
};

const actionsStyle: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 8,
};

const quietStyle: React.CSSProperties = {
  color: "var(--canvas-surround-fg)",
  margin: "18px 0 0",
  lineHeight: 1.5,
};
