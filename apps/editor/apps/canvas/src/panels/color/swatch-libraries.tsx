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

// "Libraries and import" of the Swatches browser (Direct Layout 19.10):
// the bundled libraries beside Import, under one button.

import { useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  importAseBytes,
  PAGED_LIBRARY_IMPORT_ASE,
  useCanvasClient,
  usePortalContainer,
  useRegistries,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

import { BUNDLED_LIBRARIES } from "../../assets/libraries";

const M = defineMessages("app.swatchLibraries", {
  libraries: "Libraries and import",
  cannotImport:
    "The active content type does not own the document swatch library",
  librariesButton: "Libraries and import",
  filter: "Filter libraries…",
  loading: "Loading… ",
  more: "…{count} more — refine the filter.",
  importAse: "Import swatches (.ase)…",
  attribution:
    "HLC Colour Atlas & OCSC © freieFarbe e.V., CC BY-ND 4.0 — originals shipped unmodified, see NOTICE.",
});

// Concept 2 — bundled open libraries (the freieFarbe HLC atlas +
// the 376-library OCSC). Each loads its UNMODIFIED original .ase on
// demand and imports as ONE undoable operation; the attribution is
// visible right in the menu (CC BY-ND: ship the original, attribute,
// never re-bake). Portal + fixed position — the dock panel clips
// overflow.
//
// `importSwatchLibrary` is a DOCUMENT-resource write like `createSwatch`,
// so it is gated by the same capability question: pouring 300 swatches
// into the document while the panel is showing a plugin's palette would
// be the same lie, just louder.
export function LibrariesMenu({ enabled }: { enabled: boolean }) {
  const portalContainer = usePortalContainer();
  const strings = useStrings();
  const client = useCanvasClient();
  const registries = useRegistries();
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);

  const open = () => {
    const rect = btnRef.current?.getBoundingClientRect();
    setAt(
      rect
        ? { left: rect.left, top: rect.bottom + 4 }
        : { left: 100, top: 100 },
    );
  };

  const load = (id: string) => {
    const lib = BUNDLED_LIBRARIES.find((l) => l.id === id);
    if (!lib) return;
    setBusy(id);
    void lib
      .url()
      .then((url) => fetch(url))
      .then((r) => r.arrayBuffer())
      .then((buf) => importAseBytes(client, new Uint8Array(buf), lib.title))
      .finally(() => {
        setBusy(null);
        setAt(null);
      });
  };

  const list = BUNDLED_LIBRARIES.filter((l) =>
    l.title.toLowerCase().includes(filter.toLowerCase()),
  );

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="px-2 py-0.5 rounded hover:bg-muted/60 text-xs disabled:opacity-40"
        data-action="open-libraries"
        disabled={!enabled}
        title={enabled ? strings.t(M.libraries) : strings.t(M.cannotImport)}
        onClick={open}
      >
        {strings.t(M.librariesButton)}
      </button>
      {at &&
        createPortal(
          <>
            <div
              style={{ position: "fixed", inset: 0, zIndex: 60 }}
              onClick={() => setAt(null)}
              aria-hidden
            />
            <div
              data-libraries-menu
              style={{
                position: "fixed",
                left: at.left,
                top: at.top,
                zIndex: 61,
                width: 280,
                maxHeight: 360,
                overflowY: "auto",
                background: "var(--elevated)",
                border: "1px solid var(--chrome-divider)",
                borderRadius: 6,
                boxShadow: "var(--shadow-pop)",
                padding: 8,
                fontSize: 12,
              }}
            >
              {registries.commands.get(PAGED_LIBRARY_IMPORT_ASE) && (
                <button
                  type="button"
                  data-library-import=""
                  onClick={() => {
                    setAt(null);
                    void registries.commands.invoke(PAGED_LIBRARY_IMPORT_ASE);
                  }}
                  className="block w-full text-left px-1.5 py-1 rounded hover:bg-muted/60 mb-1"
                >
                  {strings.t(M.importAse)}
                </button>
              )}
              <input
                autoFocus
                placeholder={strings.t(M.filter)}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                className="w-full border border-input rounded px-1.5 py-0.5 mb-1 text-xs"
                data-libraries-filter
              />
              {list.slice(0, 50).map((lib) => (
                <button
                  key={lib.id}
                  type="button"
                  data-library-id={lib.id}
                  disabled={busy !== null}
                  onClick={() => load(lib.id)}
                  className="block w-full text-left px-1.5 py-1 rounded hover:bg-muted/60 truncate"
                  title={lib.attribution}
                >
                  {busy === lib.id ? strings.t(M.loading) : ""}
                  {lib.title}
                </button>
              ))}
              {list.length > 50 && (
                <div className="px-1.5 py-1 text-muted-foreground">
                  {strings.t(M.more, { count: list.length - 50 })}
                </div>
              )}
              <div
                className="border-t border-input mt-1 pt-1 text-[10px] text-muted-foreground"
                data-hlc-attribution
              >
                {strings.t(M.attribution)}
              </div>
            </div>
          </>,
          portalContainer ?? document.body,
        )}
    </>
  );
}
