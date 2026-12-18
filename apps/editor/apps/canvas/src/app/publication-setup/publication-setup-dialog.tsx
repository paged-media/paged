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

// Publication setup (Direct Layout 18.05, 18.11, 19.04, 19.11): the
// document's own settings in one wide dialog, opened from the document's
// name or File ▸ Publication setup…. A list of sections beside the one
// shown:
//
//   · Document — size, facing pages, bleed and slug, defaults (the
//     Document setup form);
//   · Margins and columns — of the page viewed when the dialog opened,
//     pinned to it, or of every page;
//   · Color — the working spaces and the proof, each setting its own
//     write, so one change keeps the others;
//   · Theme — the document's theme colours and fonts;
//   · Inks — the Ink manager, in the Check workspace: a link, which
//     closes the dialog and opens it there.
//
// Each section writes as it is edited, one undo step per field, as the
// panels it gathers do; Done closes.

import type { CSSProperties } from "react";

import {
  ModalDialog,
  ModalDialogTitle,
  useRegistries,
  useRegistryView,
} from "@paged-media/shell";
import { color, radius } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { ColorSettingsPanel } from "../../panels/color/color-settings-panel";
import { ThemePanel } from "../../panels/color/theme-panel";
import {
  DocumentSetupPanel,
  MarginsColumns,
} from "../../panels/pages/document-setup-panel";
import type { PublicationSection } from "./publication-setup-command";

const M = defineMessages("app.publicationSetup", {
  title: "Publication setup",
  sections: "Sections",
  document: "Document",
  margins: "Margins and columns",
  color: "Color",
  theme: "Theme",
  inks: "Inks…",
  inksHint: "Opens the Ink manager in the Check workspace",
  done: "Done",
});

const SECTIONS: ReadonlyArray<readonly [PublicationSection, keyof typeof M]> = [
  ["document", "document"],
  ["margins", "margins"],
  ["color", "color"],
  ["theme", "theme"],
];

const INK_MANAGER = "paged.panel.show.paged.ink-manager";

export function PublicationSetup({
  section,
  onSection,
  onClose,
}: {
  section: PublicationSection;
  onSection: (next: PublicationSection) => void;
  onClose: () => void;
}) {
  const strings = useStrings();
  const registries = useRegistries();
  const commands = useRegistryView(registries.commands);
  const inks = commands.get(INK_MANAGER) !== undefined;
  return (
    <ModalDialog
      onClose={onClose}
      data-publication-setup={section}
      style={dialogStyle}
    >
      <ModalDialogTitle id="publication-setup-title" style={titleStyle}>
        {strings.t(M.title)}
      </ModalDialogTitle>
      <div style={bodyStyle}>
        <nav aria-label={strings.t(M.sections)} style={navStyle}>
          {SECTIONS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-current={section === id ? "page" : undefined}
              data-publication-section={id}
              onClick={() => onSection(id)}
              style={{
                ...navButton,
                background:
                  section === id ? "var(--pg-selected-ref)" : "transparent",
                color:
                  section === id
                    ? "var(--pg-selected-ref-fg)"
                    : "var(--pg-text-primary)",
              }}
            >
              {strings.t(M[label])}
            </button>
          ))}
          {inks && (
            <button
              type="button"
              data-publication-inks=""
              title={strings.t(M.inksHint)}
              onClick={() => {
                onClose();
                void commands.invoke(INK_MANAGER);
              }}
              style={{ ...navButton, marginTop: 8 }}
            >
              {strings.t(M.inks)}
            </button>
          )}
        </nav>
        <section
          aria-label={strings.t(M[section])}
          data-publication-body={section}
          style={sectionStyle}
        >
          {section === "document" ? (
            <DocumentSetupPanel onColor={() => onSection("color")} />
          ) : section === "margins" ? (
            <MarginsColumns />
          ) : section === "color" ? (
            <ColorSettingsPanel />
          ) : (
            <ThemePanel />
          )}
        </section>
      </div>
      <div style={footerStyle}>
        <button
          type="button"
          data-publication-done=""
          onClick={onClose}
          style={doneStyle}
        >
          {strings.t(M.done)}
        </button>
      </div>
    </ModalDialog>
  );
}

const dialogStyle: CSSProperties = {
  width: "min(820px, 92vw)",
  maxHeight: "86vh",
  display: "flex",
  flexDirection: "column",
  padding: 0,
  borderRadius: radius.md,
  background: color.bg,
  color: color.fg,
};

const titleStyle: CSSProperties = {
  margin: 0,
  padding: "14px 18px 10px",
  fontSize: 15,
  fontWeight: 600,
};

const bodyStyle: CSSProperties = {
  display: "flex",
  minHeight: 0,
  flex: 1,
  borderTop: `1px solid ${color.border}`,
  borderBottom: `1px solid ${color.border}`,
};

const navStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  width: 190,
  flexShrink: 0,
  padding: 10,
  borderRight: `1px solid ${color.border}`,
};

const navButton: CSSProperties = {
  textAlign: "left",
  height: 30,
  padding: "0 10px",
  border: "none",
  borderRadius: 6,
  fontSize: 13,
  cursor: "pointer",
  background: "transparent",
  color: "var(--pg-text-primary)",
};

const sectionStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  overflow: "auto",
  padding: "4px 0",
};

const footerStyle: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  padding: "10px 18px",
};

const doneStyle: CSSProperties = {
  height: 30,
  padding: "0 16px",
  border: "1px solid var(--pg-focus)",
  borderRadius: 6,
  background: "var(--pg-focus)",
  color: "var(--pg-selected-ref-fg, #fff)",
  fontSize: 13,
  cursor: "pointer",
};
