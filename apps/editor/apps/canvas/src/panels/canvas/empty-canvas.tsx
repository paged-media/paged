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

// Text here stands on the pasteboard, so its quiet tone is the pasteboard's
// own (`--canvas-surround-fg`), not the panels' muted one, which is too weak
// on that grey.
//
// The canvas with nothing open (UX audit F-10, editor ADR 1205). It said
// "Drop an IDML file here, or use File ▸ Open IDML…", named one format and
// a menu item that does not exist, and offered nothing to click. Now: New
// document and Open…, the documents of the local library opened last, and
// every format the editor opens, the importers' included. And where the
// files go (the privacy line, below).
//
// It offers what the editor offers: where the host brings the document or
// withholds `open` (editor ADR 274, amendment of 2026-12-30), it only says
// that nothing is open, after a moment, so a document that comes at once
// does not flash it.

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DocumentEntry } from "@paged-media/repository";
import {
  ApplicationStart,
  Icon,
  PAGED_FILE_NEW_DIALOG,
  PAGED_FILE_OPEN_IDML,
  getLibrary,
  keepsKindFiles,
  libraryVersion,
  openLibraryDocument,
  subscribeLibrary,
  useEditorScope,
  useOptionalPaged,
  useRegistries,
  useRegistryView,
  useScoped,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";
import {
  loadCatalog,
  resolve,
  samplesEnabled,
  type Sample,
} from "../../samples/catalog";
import { SAMPLE_OPENING, openSampleReported } from "../../samples/opening";
import { SampleCover } from "../../samples/SampleCover";
import { SampleCredit, SampleNotice } from "../../samples/SampleNotice";
import { useOptionalEditorInstance } from "../../app/instance";

const M = defineMessages("app.emptyCanvas", {
  title: "No document is open",
  starting: "Starting the engine…",
  newDocument: "New document",
  open: "Open…",
  recent: "Recent documents",
  opening: "Opening {name}",
  formats:
    "Paged opens Paged and InDesign (IDML) documents and pictures. Drop a file here, or choose one.",
  moreFormats:
    "It also opens Word, Excel, PowerPoint, PDF, Photoshop, SVG and web files.",
  allFormats: "All file types",
  samples: "Sample documents",
  samplePages: "{count} pages",
  moreSamples: "More samples",
  sampleOpening: "Downloading {name}…",
  privacy:
    "Files you open are read in this browser and are not uploaded. Before a request goes to Claude, the editor lists what leaves this device and waits for you to agree.",
  privacyServer:
    "Files you open are read in this browser. They reach {server} only when you push a document or connect this tab to Claude in the Versions panel. Before a request goes to Claude, the editor lists what leaves this device and waits for you to agree.",
});

// ADR 225 — the paged.server this build syncs with (`PAGED_SERVER_URL` at
// build time), as the Library panel reads it. Empty: no server.
declare const __PAGED_SERVER__: string | undefined;
const SERVER = typeof __PAGED_SERVER__ === "undefined" ? "" : __PAGED_SERVER__;

/** The server as a reader knows it: its host, or the setting as written. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * Where an opened file goes, worded as the code behaves. A file is read in
 * the page: an importer bundle or the engine's worker parses its bytes
 * (`openFile`, shell `state/commands/file-commands.ts`), and the library
 * keeps it in the browser's private file system (`rememberOpenedFile`,
 * `opfsFs`). The page's network wall is `connect-src 'self'` plus the module
 * host it downloads from (`public/_headers`). Only two things send: a build
 * with a paged.server sends a document when the Library panel's Push or
 * Connect to Claude is pressed, and the assistant sends a request only after
 * its consent card has said what leaves the device and the user agreed
 * (`shell/src/ai/messages.ts`, `PROPOSAL.consent*`; the Checks run on the
 * device).
 *
 * Only an editor that is the page says it: an embedded editor's host takes
 * the document through its own save action or handle, and where that goes
 * is the host's to say.
 */
export function PrivacyLine({
  server = SERVER,
  style,
}: {
  /** The paged.server this build syncs with; empty for none. */
  server?: string;
  style?: React.CSSProperties;
}) {
  const strings = useStrings();
  const instance = useOptionalEditorInstance();
  if (!instance?.ownsPage) return null;
  return (
    <p style={style} data-empty-privacy="">
      {server
        ? strings.t(M.privacyServer, { server: hostOf(server) })
        : strings.t(M.privacy)}
    </p>
  );
}

/** Recent library documents listed. */
const RECENT = 5;

export function EmptyCanvas() {
  // An application whose documents are pages (a word processor; editor ADR
  // 1266) has its own start screen here, as one without pages has.
  return keepsKindFiles(useEditorScope()) ? (
    <ApplicationStart />
  ) : (
    <EmptyEditor />
  );
}

function EmptyEditor() {
  const strings = useStrings();
  const scope = useEditorScope();
  const paged = useOptionalPaged();
  const registries = useRegistries();
  const importers = useRegistryView(registries.importers);
  const commands = useRegistryView(registries.commands);
  const offers = (id: string) => commands.offered?.(id) ?? true;
  const mayNew = offers(PAGED_FILE_NEW_DIALOG);
  const mayOpen = offers(PAGED_FILE_OPEN_IDML);
  // The engine is tens of megabytes: on a slow connection this page is
  // ready long before a document can open. Its first answer ends the line.
  const client = paged?.client;
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (!client) return;
    let live = true;
    const settle = () => {
      if (live) setStarted(true);
    };
    // A failed start has a notice of its own (`EngineFailureNotice`).
    void client.send({ kind: "hello" }).then(settle, settle);
    return () => {
      live = false;
    };
  }, [client]);
  const version = useSyncExternalStore(
    (l) => subscribeLibrary(scope, l),
    () => libraryVersion(scope),
    () => libraryVersion(scope),
  );
  const sampleOpening = useScoped(SAMPLE_OPENING);
  const opening = useSyncExternalStore(
    sampleOpening.subscribe,
    sampleOpening.get,
    sampleOpening.get,
  );
  const [recent, setRecent] = useState<DocumentEntry[]>([]);
  // Editor ADR 1243 — finished publications to open, from the module host.
  const [samples, setSamples] = useState<Sample[]>([]);
  useEffect(() => {
    if (!samplesEnabled()) return;
    let live = true;
    void loadCatalog().then((s) => live && setSamples(s));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    const library = getLibrary(scope);
    if (!library) return;
    let live = true;
    void library
      .list()
      .then((all) => {
        if (!live) return;
        setRecent(
          all
            .filter((d) => d.kind !== "data")
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .slice(0, RECENT),
        );
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [scope, version]);

  const extensions = [
    ...new Set(
      importers
        .list()
        .flatMap((i) => i.extensions.map((e) => e.toLowerCase()))
        .filter((e) => e !== ".paged" && e !== ".idml"),
    ),
  ].sort();

  return (
    <div style={emptyStyle} data-empty-canvas={mayNew || mayOpen ? "" : "host"}>
      {/* Centred while it fits; from the top, scrolling, when it does not. */}
      <div style={bodyStyle}>
        <p style={titleStyle}>{strings.t(M.title)}</p>
        {client && !started && (
          <p role="status" data-empty-starting style={startingStyle}>
            {strings.t(M.starting)}
          </p>
        )}
        {(mayNew || mayOpen) && (
          <div style={actionsStyle}>
            {mayNew && (
              <button
                type="button"
                data-empty-new
                className="pg-outline-button pg-primary-button"
                onClick={() => void commands.invoke(PAGED_FILE_NEW_DIALOG)}
              >
                {strings.t(M.newDocument)}
              </button>
            )}
            {mayOpen && (
              <button
                type="button"
                data-empty-open
                className="pg-outline-button"
                onClick={() => void commands.invoke(PAGED_FILE_OPEN_IDML)}
              >
                {strings.t(M.open)}
              </button>
            )}
          </div>
        )}
        {mayOpen && recent.length > 0 && paged && (
          <div style={{ marginTop: 18 }}>
            <p style={headingStyle}>{strings.t(M.recent)}</p>
            <ul style={listStyle} data-empty-recent>
              {recent.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    data-empty-recent-document={d.id}
                    className="pg-text-button"
                    onClick={() =>
                      void openLibraryDocument(paged, d, {
                        action: strings.t(M.opening, { name: d.name }),
                      })
                    }
                  >
                    {d.name}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {mayOpen && samples.length > 0 && paged && (
          <div style={{ marginTop: 18 }}>
            <div style={{ display: "flex", gap: 12 }}>
              <p style={headingStyle}>{strings.t(M.samples)}</p>
              <p role="status" data-empty-sample-opening style={openingStyle}>
                {opening
                  ? strings.t(M.sampleOpening, { name: opening.title })
                  : ""}
              </p>
            </div>
            <SampleRow label={strings.t(M.moreSamples)}>
              {samples.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    data-empty-sample={s.id}
                    style={{
                      ...sampleStyle,
                      ...(opening && opening.id !== s.id ? waitingStyle : null),
                      ...(opening ? { cursor: "progress" } : null),
                    }}
                    title={s.summary ?? s.title}
                    aria-busy={opening?.id === s.id || undefined}
                    aria-disabled={opening ? true : undefined}
                    onClick={() => void openSampleReported(paged, s, strings)}
                  >
                    {s.thumbnail && (
                      <SampleCover
                        src={resolve(s.thumbnail)}
                        style={thumbStyle}
                      />
                    )}
                    <span style={{ display: "block" }}>{s.title}</span>
                    {s.pages !== undefined && (
                      <span style={sampleMetaStyle}>
                        {strings.t(M.samplePages, { count: s.pages })}
                      </span>
                    )}
                    <SampleCredit
                      publisher={s.credit}
                      style={sampleMetaStyle}
                    />
                  </button>
                </li>
              ))}
            </SampleRow>
            <SampleNotice style={formatsStyle} />
          </div>
        )}
        {mayOpen && (
          <p style={formatsStyle} data-empty-formats>
            {strings.t(M.formats)}
            {extensions.length > 0 && ` ${strings.t(M.moreFormats)}`}
          </p>
        )}
        {mayOpen && extensions.length > 0 && (
          <details style={detailsStyle} data-empty-all-formats>
            <summary style={{ cursor: "pointer" }}>
              {strings.t(M.allFormats)}
            </summary>
            {extensions.join(", ")}
          </details>
        )}
        <PrivacyLine style={formatsStyle} />
      </div>
    </div>
  );
}

/** The covers in one row. Where it goes on past the edge, it fades there
 *  and a button moves it on; at its end both are gone. */
function SampleRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const look = () =>
      setMore(Math.abs(el.scrollLeft) + el.clientWidth < el.scrollWidth - 4);
    look();
    const size =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(look);
    size?.observe(el);
    el.addEventListener("scroll", look, { passive: true });
    return () => {
      size?.disconnect();
      el.removeEventListener("scroll", look);
    };
  }, [children]);
  const onward = () => {
    const el = list.current;
    if (!el) return;
    const away = getComputedStyle(el).direction === "rtl" ? -1 : 1;
    el.scrollBy({ left: away * el.clientWidth * 0.8, behavior: "smooth" });
  };
  return (
    <div style={{ position: "relative" }}>
      <ul
        ref={list}
        style={{ ...samplesStyle, ...(more ? fadingStyle : null) }}
        data-empty-samples
        data-more={more ? "" : undefined}
      >
        {children}
      </ul>
      {more && (
        <button
          type="button"
          data-empty-samples-more
          aria-label={label}
          title={label}
          className="pg-outline-button"
          style={moreStyle}
          onClick={onward}
        >
          <Icon name="ui-chevron-right" size={16} />
        </button>
      )}
    </div>
  );
}

const fadingStyle: React.CSSProperties = {
  maskImage: "linear-gradient(to right, #000 78%, transparent)",
};

const moreStyle: React.CSSProperties = {
  position: "absolute",
  insetInlineEnd: 0,
  top: 58,
  width: 32,
  padding: 0,
  background: "var(--pg-panel, var(--pg-bg))",
};

const emptyStyle: React.CSSProperties = {
  width: "100%",
  height: "100%",
  display: "flex",
  padding: 16,
  overflow: "auto",
  fontSize: "var(--dock-text)",
  background: "var(--canvas-surround)",
};

// `minWidth: 0`: the row of covers would otherwise hold the column at its
// widest, past the edges of a phone's canvas.
const bodyStyle: React.CSSProperties = {
  width: 520,
  maxWidth: "100%",
  minWidth: 0,
  textAlign: "start",
  margin: "auto",
};

const actionsStyle: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 8,
};

const titleStyle: React.CSSProperties = {
  fontSize: "var(--dock-text)",
  fontWeight: 600,
  color: "var(--pg-fg)",
  margin: "0 0 12px",
};

const startingStyle: React.CSSProperties = {
  fontSize: "var(--dock-text)",
  color: "var(--canvas-surround-fg)",
  margin: "-6px 0 12px",
};

const headingStyle: React.CSSProperties = {
  fontSize: "var(--dock-text)",
  color: "var(--canvas-surround-fg)",
  margin: "0 0 4px",
};

const listStyle: React.CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
};

// One row of covers that scrolls sideways: the empty canvas stays as tall
// as it was however many samples the catalog lists.
const samplesStyle: React.CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: "0 0 6px",
  display: "flex",
  gap: 12,
  overflowX: "auto",
};

const sampleStyle: React.CSSProperties = {
  border: "none",
  background: "transparent",
  padding: 0,
  color: "var(--pg-fg)",
  fontSize: "var(--dock-text)",
  textAlign: "start",
  cursor: "pointer",
  width: 112,
  flex: "none",
};

const thumbStyle: React.CSSProperties = {
  display: "block",
  width: "100%",
  aspectRatio: "3 / 4",
  objectFit: "cover",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--pg-border)",
  marginBottom: 4,
};

const sampleMetaStyle: React.CSSProperties = {
  display: "block",
  color: "var(--canvas-surround-fg)",
  fontSize: "var(--dock-text-2)",
};

const waitingStyle: React.CSSProperties = { opacity: 0.55 };

// Beside the list's heading, so the page does not move when it speaks.
const openingStyle: React.CSSProperties = {
  fontSize: "var(--dock-text)",
  color: "var(--pg-fg)",
  margin: "0 0 4px",
};

const formatsStyle: React.CSSProperties = {
  fontSize: "var(--dock-text)",
  color: "var(--canvas-surround-fg)",
  marginTop: 18,
  lineHeight: 1.5,
};

const detailsStyle: React.CSSProperties = {
  ...formatsStyle,
  marginTop: 4,
};
