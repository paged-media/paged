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

// The outline where the Word file is the editor's document (doc ADR 633):
// the headings as they are now, each a way to its text, and what opening the
// file left out. What the full editor's outline says beside that (which
// frame holds the file, what an export writes) has no meaning there.

import type { PanelProps } from "@paged-media/plugin-api";
import { subscribeOf, useLive } from "@paged-media/react-live";
import { t as tActive, useStrings } from "@paged-media/strings";
import * as React from "react";

import { OUTLINE } from "../messages.js";
import {
  OUTLINE_CAP,
  sortedDiagnostics,
  type DocStore,
  type LiveHeading,
} from "./outline-model.js";
import {
  ellipsis,
  ImportDetails,
  note,
  rowStyle,
  type PanelDescriptor,
} from "./outline-panel.js";

export interface HeadingsDoors {
  read(): Promise<readonly LiveHeading[]>;
  /** Hears an edit, and another document. */
  onDidChange(listener: () => void): () => void;
  /** Absent: the host cannot navigate, and the rows are plain. */
  reveal?(at: LiveHeading): void;
}

/** The document's headings, read again after each change. */
function useHeadings(doors: HeadingsDoors): readonly LiveHeading[] | null {
  const [headings, setHeadings] = React.useState<readonly LiveHeading[] | null>(
    null,
  );
  React.useEffect(() => {
    let newest = 0;
    const read = () => {
      newest += 1;
      const asked = newest;
      doors.read().then(
        (found) => asked === newest && setHeadings(found),
        // Another document is opening: its own event reads again.
        () => undefined,
      );
    };
    read();
    const off = doors.onDidChange(read);
    return () => {
      newest = -1;
      off();
    };
  }, [doors]);
  return headings;
}

export function makeHeadingsPanel(
  store: DocStore,
  doors: HeadingsDoors,
): PanelDescriptor {
  const Component: React.FC<PanelProps> = () => {
    const { t } = useStrings();
    const doc = useLive(store, subscribeOf).get();
    const headings = useHeadings(doors);
    const [query, setQuery] = React.useState("");
    const wanted = query.trim().toLowerCase();
    const found = (headings ?? []).filter((h) =>
      h.text.toLowerCase().includes(wanted),
    );
    const diagnostics = doc ? sortedDiagnostics(doc.ir) : [];
    return (
      <div
        style={{
          padding: 12,
          fontSize: "var(--dock-text, 14px)",
          lineHeight: 1.5,
        }}
        data-doc-panel="headings"
      >
        {headings?.length === 0 && (
          <p style={note} data-doc-no-headings>
            {t(OUTLINE.headingsHow)}
          </p>
        )}
        {(headings?.length ?? 0) > 0 && (
          <input
            type="search"
            data-doc-outline-search
            value={query}
            placeholder={t(OUTLINE.findHeading)}
            aria-label={t(OUTLINE.findHeading)}
            onChange={(e) => setQuery(e.currentTarget.value)}
            className="pg-input"
            style={{ width: "100%", margin: "0 0 4px" }}
          />
        )}
        {found.slice(0, OUTLINE_CAP).map((h) => (
          <div
            key={`${h.storyId}:${h.start}`}
            data-doc-heading={h.level}
            style={{ ...rowStyle, paddingLeft: (h.level - 1) * 12 }}
          >
            {doors.reveal ? (
              <button
                type="button"
                title={t(OUTLINE.goTo, { text: h.text })}
                aria-label={h.text}
                onClick={() => doors.reveal!(h)}
                style={{
                  ...ellipsis,
                  flex: 1,
                  textAlign: "left",
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  color: "inherit",
                  font: "inherit",
                  cursor: "pointer",
                }}
              >
                {h.text}
              </button>
            ) : (
              <span style={ellipsis} title={h.text}>
                {h.text}
              </span>
            )}
          </div>
        ))}
        {found.length > OUTLINE_CAP && (
          <p style={{ ...note, marginTop: 4 }}>
            {t(OUTLINE.showingFirst, { count: OUTLINE_CAP })}
          </p>
        )}
        {diagnostics.length > 0 && <ImportDetails diagnostics={diagnostics} />}
      </div>
    );
  };
  return {
    title: tActive(OUTLINE.title),
    component: Component,
    defaultDock: "right",
    icon: "panel-outline",
  };
}
