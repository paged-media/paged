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

// ADR 180 — Versions (the brief's 15.08, Document ▸ Versions; the panel was
// called Library): the open document's saved versions, and every other
// document in the local library under Open recent. A document here is a
// repository; the file a user downloads is a projection of one of its
// versions.
//
// Nothing here rewinds. Restoring a version commits it again on top, so the
// version being replaced stays in the list; a milestone (a release) is a
// name given once to a version and never moved. Where the open document's
// saved copy is comes from the editor's save state (`library/storage.ts`),
// never from the library's presence alone. A read that fails says so with
// Retry; it never reads as an empty library.
//
// Gated, so omitted: the number of pages changed since a milestone, a
// page count per saved version and Compare between two saved versions wait
// on the engine's page diff of two library versions (protocol 92); a
// checkpoint's Compare with current (the timeline, ADR 1234) stays.

import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  confirmReplace,
  currentLibraryDocument,
  documentSessionsOf,
  getLibrary,
  libraryVersion,
  nativeKey,
  openLibraryDocument,
  prettyKey,
  saveStateOf,
  scoped,
  subscribeLibrary,
  transitionWith,
  useEditorStorage,
  usePaged,
  useRegistries,
  useRegistryView,
  useScoped,
} from "@paged-media/shell";
import {
  accessToken,
  signedInAs,
  signIn,
  signOut,
} from "@paged-media/repository";
import type { CommitInfo, DocumentEntry } from "@paged-media/repository";
import type { EditorScope } from "@paged-media/shell";

import {
  connect as connectLive,
  disconnect as disconnectLive,
  live,
} from "../../document/live-bridge";
import { downloadBytes } from "../../document/shell-file-saver";
import { mayReplaceOpen } from "../../checkpoints/checkpoints";
import { CheckpointTimeline } from "../../checkpoints/timeline";
import { PAGED_FILE_SAVE_PAGED } from "../../commands/app/ids";
import {
  LoadFailed,
  Tab,
  TabList,
  TabPanel,
  color,
  font,
  radius,
  status,
  Refusal,
} from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";
import { KitCheckbox } from "@paged-media/ui";

import { StorageRow } from "./library/storage-row";
import { VersionsList, milestoneName } from "./library/versions-list";

// The panel's words. Commit messages, branch names, the live bridge's tool
// names and outcomes are the record's own and stay as written.
const M = defineMessages("app.libraryPanel", {
  opening: "Opening {name}",
  actionFailed: "The library could not finish this.",
  signInFirst: "Sign in to the server first.",
  noPrivateFs:
    "The library needs the browser's private file system, which is not " +
    "available here. Files still open and save as before.",
  views: "Versions",
  thisDocument: "This document",
  openRecent: "Open recent",
  notInLibraryKey:
    "Not in the library yet. Save ({key}) keeps it here, with every later " +
    "save as a version.",
  notInLibraryNoKey:
    "Not in the library yet. Saving keeps it here, with every later save " +
    "as a version.",
  readFailed: "The library could not be read.",
  exportHistoryTitle:
    "A .paged file that carries every version; opening it elsewhere brings " +
    "them along",
  exportHistory: "Export with history",
  beforeRestore: "Before restoring version {n}",
  cancel: "Cancel",
  server: "Server",
  signedOut: "signed out",
  signOut: "Sign out",
  signIn: "Sign in",
  pushTitle: "Send this document's versions the server lacks",
  pushed:
    "Pushed {count, plural, one {# object} other {# objects}} " +
    "({bytes} bytes)",
  upToDate: "Up to date",
  push: "Push",
  pullTitle:
    "Take the server's newer versions; a document that moved apart is " +
    "refused, not merged",
  pulled: "Pulled newer versions",
  pull: "Pull",
  openFromServer: "Open from server…",
  serverRepository: "Server repository",
  open: "Open",
  claude: "Claude",
  connected: "Connected · Claude can use this tab",
  disconnect: "Disconnect",
  connectTitle:
    "Let Claude (signed in to this server as you) run scripts, render " +
    "pages and save versions in this tab",
  connecting: "Connecting…",
  connect: "Connect to Claude",
  askBefore: "Ask before each change",
  wantsSave: "Claude wants to save a version on its own branch",
  wantsScript: "Claude wants to run a script",
  allow: "Allow",
  decline: "Decline",
  branches: "Claude's branches",
  mergeTitle: "Approve and merge into main; Claude cannot do this itself",
  merge: "Merge into main",
  noOtherDocuments: "No other documents yet. Opening or saving a file adds it.",
});

const mono = {
  fontFamily: font.mono,
  fontSize: 11,
} as const;
const kicker = {
  fontSize: 10,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "var(--pg-muted-fg)",
  margin: "12px 0 6px",
} as const;
const button = {
  ...mono,
  cursor: "pointer",
  background: "transparent",
  color: "var(--pg-fg)",
  border: `1px solid ${color.border}`,
  borderRadius: radius.sm,
  padding: "1px 6px",
} as const;

// ADR 225 — the paged.server this build syncs with (`PAGED_SERVER_URL` at build
// time, which also admits it through the network wall). Empty: no server, and
// the panel shows no server controls.
declare const __PAGED_SERVER__: string | undefined;
const SERVER = typeof __PAGED_SERVER__ === "undefined" ? "" : __PAGED_SERVER__;

/** The server repository a document syncs with: its own, or one named after it. */
/** The server asks for a sign-in first: said as it is, not as a failure. */
class SignInNeeded extends Error {}

function remoteRepo(d: DocumentEntry): string {
  if (d.remote?.repo) return d.remote.repo;
  const slug = d.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `${slug || "document"}-${d.id
    .replace(/[^a-z0-9]/gi, "")
    .slice(0, 8)
    .toLowerCase()}`;
}

function when(ts: number, locale: string): string {
  return new Date(ts).toLocaleString(locale, {
    dateStyle: "short",
    timeStyle: "short",
  });
}

// The library and the open document, as one snapshot per library version:
// the store hands the render the values, not only the version beside them
// (a value read from a getter next to a version that only triggers the
// render is a value the React Compiler keeps; ADR 229).
type LibrarySnapshot = {
  version: number;
  library: ReturnType<typeof getLibrary>;
  current: ReturnType<typeof currentLibraryDocument>;
};
/** The panel's view of its editor's library (one per editor). */
const LIBRARY_VIEW = scoped("libraryPanelView", (scope) => {
  let snap: LibrarySnapshot | null = null;
  return {
    subscribe: (listener: () => void) => subscribeLibrary(scope, listener),
    read(): LibrarySnapshot {
      const version = libraryVersion(scope);
      if (snap?.version !== version) {
        snap = {
          version,
          library: getLibrary(scope),
          current: currentLibraryDocument(scope),
        };
      }
      return snap;
    },
  };
});

/** What the panel lists, read outside the component (the compiler does not
 *  compile a component with a conditional inside a `try`). */
async function readLibrary(
  library: NonNullable<LibrarySnapshot["library"]>,
  current: LibrarySnapshot["current"],
) {
  const list = await library.list();
  const history = current ? await library.log(current.id) : [];
  const refs = current ? await library.refs(current.id) : {};
  return { list, history, refs };
}

export function LibraryPanel() {
  const strings = useStrings();
  const editor = usePaged();
  const ids = useId();
  // Where the sign-in keeps its tokens: the editor's storage.
  const auth = useEditorStorage();
  const view = useScoped(LIBRARY_VIEW);
  const { version, library, current } = useSyncExternalStore(
    view.subscribe,
    view.read,
    view.read,
  );
  // The save command's key on this platform, as the user has it bound.
  const keybindings = useRegistryView(useRegistries().keybindings);
  const saveKeys = keybindings
    .list()
    .filter((b) => b.command === PAGED_FILE_SAVE_PAGED)
    .map((b) => b.key);
  const saveKey = saveKeys.length > 0 ? prettyKey(nativeKey(saveKeys)) : null;
  const [tab, setTab] = useState<"document" | "recent">("document");
  const [docs, setDocs] = useState<DocumentEntry[]>([]);
  const [log, setLog] = useState<CommitInfo[]>([]);
  const [releases, setReleases] = useState<Record<string, string>>({});
  // A read that failed (never shown as an empty library) and an action
  // that failed, apart.
  const [readError, setReadError] = useState<string | null>(null);
  const [error, setError] = useState<{
    text: string;
    details: string | null;
  } | null>(null);
  const [tick, setTick] = useState(0);
  const [who, setWho] = useState<string | null>(() =>
    SERVER ? signedInAs(SERVER, auth) : null,
  );
  const [syncNote, setSyncNote] = useState<string | null>(null);
  // Open from server asks for the repository in the panel too (UX F-13).
  const [cloning, setCloning] = useState(false);
  const [cloneRepo, setCloneRepo] = useState("");
  // A live save adds a branch: the refs below are read again when the relay moves.
  const liveVersion = useSyncExternalStore(
    live.subscribe,
    live.version,
    live.version,
  );
  const [branches, setBranches] = useState<string[]>([]);
  const refresh = () => setTick((t) => t + 1);

  // ADR 240 — a version that appears after the first read (a save, a
  // restore, a pull) fades in: the read lands as a view transition. The
  // first read of a document just shows its list.
  const readFor = useRef<string | null>(null);
  useEffect(() => {
    if (!library) return;
    let live = true;
    void readLibrary(library, current).then(
      ({ list, history, refs }) => {
        if (!live) return;
        const key = current?.id ?? "";
        const first = readFor.current !== key;
        readFor.current = key;
        const apply = first
          ? (run: () => void) => run()
          : (run: () => void) => transitionWith("next", run);
        apply(() => {
          setDocs(list);
          setLog(history);
          const named: Record<string, string> = {};
          for (const [ref, hash] of Object.entries(refs)) {
            if (ref.startsWith("releases/"))
              named[hash] = [named[hash], milestoneName(ref.slice(9))]
                .filter(Boolean)
                .join(", ");
          }
          setReleases(named);
          setBranches(Object.keys(refs).filter((r) => r.startsWith("agent/")));
          setReadError(null);
        });
      },
      (err: unknown) => {
        if (live)
          setReadError(err instanceof Error ? err.message : String(err));
      },
    );
    return () => {
      live = false;
    };
  }, [library, current, version, tick, liveVersion]);

  const opening = (entry: DocumentEntry) => ({
    action: strings.t(M.opening, { name: entry.name }),
  });
  const open = async (entry: DocumentEntry) => {
    if (library) await openLibraryDocument(editor, entry, opening(entry));
  };

  /** Show the document's newest version in the place of the one on screen:
   *  `change` has just made it, and the open one was kept or asked about. */
  const showNewest = (entry: DocumentEntry) =>
    openLibraryDocument(editor, entry, {
      ...opening(entry),
      confirmed: true,
      replace: true,
    });
  /** The replace question, before the library takes a version from
   *  elsewhere: none of these keep a copy of what is open. */
  const mayTake = async (entry: DocumentEntry) =>
    (await documentSessionsOf(editor.scope).finish()) &&
    (await confirmReplace(editor.scope, editor.client, opening(entry)));

  const act = (f: () => Promise<unknown>) => () => {
    f()
      .then(refresh)
      .catch((err: unknown) =>
        setError(
          err instanceof SignInNeeded
            ? { text: strings.t(M.signInFirst), details: null }
            : {
                text: strings.t(M.actionFailed),
                details: err instanceof Error ? err.message : String(err),
              },
        ),
      );
  };

  const remoteFor = async (d: DocumentEntry) => {
    const token = await accessToken(SERVER, auth);
    if (!token) {
      setWho(null);
      throw new SignInNeeded();
    }
    return { url: SERVER, repo: remoteRepo(d), token };
  };

  if (!library) {
    return (
      <div
        data-library-panel
        style={{
          padding: 12,
          font: `12px ${font.sans}`,
          color: "var(--pg-muted-fg)",
        }}
      >
        {strings.t(M.noPrivateFs)}
      </div>
    );
  }

  const failed = readError !== null && (
    <LoadFailed
      message={strings.t(M.readFailed)}
      detail={readError}
      onRetry={refresh}
      attr="data-library-load-failed"
    />
  );
  const others = docs.filter((d) => d.id !== current?.id);

  return (
    <div
      data-library-panel
      style={{
        padding: 12,
        font: `12px ${font.sans}`,
        color: "var(--pg-fg)",
      }}
    >
      <TabList
        label={strings.t(M.views)}
        data-library-tabs
        style={{ display: "flex", gap: 4, marginBottom: 8 }}
      >
        {(
          [
            ["document", M.thisDocument],
            ["recent", M.openRecent],
          ] as const
        ).map(([id, label]) => (
          <Tab
            key={id}
            id={`${ids}-${id}`}
            selected={tab === id}
            data-library-tab={id}
            onClick={() => setTab(id)}
            style={{
              height: 24,
              padding: "0 8px",
              border: "none",
              borderRadius: radius.sm,
              background: tab === id ? "var(--pg-selected-ref)" : "transparent",
              color: tab === id ? "var(--pg-selected-ref-fg)" : "var(--pg-fg)",
              font: `${tab === id ? 600 : 500} 12px ${font.sans}`,
              cursor: "pointer",
            }}
          >
            {strings.t(label)}
          </Tab>
        ))}
      </TabList>

      <TabPanel
        selected={tab === "document"}
        labelledBy={`${ids}-document`}
        data-library-view="document"
      >
        {!current ? (
          <>
            <p
              data-library-unsaved
              style={{ margin: 0, color: "var(--pg-muted-fg)" }}
            >
              {saveKey
                ? strings.t(M.notInLibraryKey, { key: saveKey })
                : strings.t(M.notInLibraryNoKey)}
            </p>
            <StorageRow inLibrary={false} />
          </>
        ) : (
          <>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <strong data-library-name>{current.name}</strong>
              <button
                type="button"
                data-library-export-history
                style={button}
                title={strings.t(M.exportHistoryTitle)}
                onClick={act(async () =>
                  downloadBytes(
                    await library.exportPaged(current.id, "main", true),
                    `${current.name}.paged`,
                    "application/x-paged+zip",
                  ),
                )}
              >
                {strings.t(M.exportHistory)}
              </button>
            </div>
            <StorageRow inLibrary />
            {failed || (
              <VersionsList
                log={log}
                releases={releases}
                onRestore={(c, _label, n) =>
                  act(async () => {
                    // Editor ADR 1234 — what is open is kept first.
                    const may = await mayReplaceOpen(
                      editor,
                      strings.t(M.beforeRestore, { n }),
                      opening(current).action,
                    );
                    if (may === "stay") return;
                    await library.restore(current.id, c.hash);
                    await showNewest(current);
                  })()
                }
                onDownload={(c) =>
                  act(async () =>
                    downloadBytes(
                      await library.exportPaged(current.id, c.hash),
                      `${current.name}-${c.hash.slice(0, 8)}.paged`,
                      "application/x-paged+zip",
                    ),
                  )()
                }
                onRelease={(c, name) =>
                  act(async () => {
                    await library.release(current.id, name, c.hash);
                  })()
                }
              />
            )}
            {/* Editor ADR 1234 — the named checkpoints of this document. */}
            <CheckpointTimeline
              library={library}
              doc={current}
              version={version}
            />
          </>
        )}

        {SERVER && (
          <div data-library-server>
            <div style={kicker}>{strings.t(M.server)}</div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                gap: 8,
                flexWrap: "wrap",
                alignItems: "center",
              }}
            >
              <span
                style={{ ...mono, color: "var(--pg-muted-fg)" }}
                data-library-who
              >
                {who
                  ? `${new URL(SERVER).host} · ${who}`
                  : `${new URL(SERVER).host} · ${strings.t(M.signedOut)}`}
              </span>
              {who ? (
                <button
                  type="button"
                  data-library-signout
                  style={button}
                  onClick={() => {
                    signOut(SERVER, auth);
                    setWho(null);
                  }}
                >
                  {strings.t(M.signOut)}
                </button>
              ) : (
                <button
                  type="button"
                  data-library-signin
                  style={button}
                  onClick={act(async () => {
                    await signIn(SERVER, auth);
                    setWho(signedInAs(SERVER, auth));
                  })}
                >
                  {strings.t(M.signIn)}
                </button>
              )}
            </div>
            {who && current && (
              <div
                style={{
                  display: "flex",
                  gap: 6,
                  marginTop: 6,
                  alignItems: "center",
                  flexWrap: "wrap",
                }}
              >
                <span style={{ ...mono, color: "var(--pg-muted-fg)" }}>
                  {remoteRepo(current)}
                </span>
                <button
                  type="button"
                  data-library-push
                  style={button}
                  title={strings.t(M.pushTitle)}
                  onClick={act(async () => {
                    const r = await pushReported(
                      editor.scope,
                      current,
                      await remoteFor(current),
                      (remote) => library.push(current.id, remote),
                    );
                    setSyncNote(
                      r.sent
                        ? strings.t(M.pushed, {
                            count: r.sent,
                            bytes: r.bytes.toLocaleString(strings.locale),
                          })
                        : strings.t(M.upToDate),
                    );
                  })}
                >
                  {strings.t(M.push)}
                </button>
                <button
                  type="button"
                  data-library-pull
                  style={button}
                  title={strings.t(M.pullTitle)}
                  onClick={act(async () => {
                    if (!(await mayTake(current))) return;
                    const r = await library.pull(
                      current.id,
                      await remoteFor(current),
                    );
                    setSyncNote(
                      r.changed ? strings.t(M.pulled) : strings.t(M.upToDate),
                    );
                    if (r.changed) await showNewest(current);
                  })}
                >
                  {strings.t(M.pull)}
                </button>
              </div>
            )}
            {who && (
              <button
                type="button"
                data-library-clone
                style={{ ...button, marginTop: 6 }}
                aria-expanded={cloning}
                onClick={() => {
                  setCloning(!cloning);
                  setCloneRepo("");
                }}
              >
                {strings.t(M.openFromServer)}
              </button>
            )}
            {who && cloning && (
              <form
                data-library-clone-form
                style={{ display: "flex", gap: 6, marginTop: 4 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  const repo = cloneRepo.trim();
                  if (!repo) return;
                  setCloning(false);
                  act(async () => {
                    const token = await accessToken(SERVER, auth);
                    if (!token) throw new SignInNeeded();
                    await open(
                      await library.clone({ url: SERVER, repo, token }, repo),
                    );
                  })();
                }}
              >
                <input
                  autoFocus
                  aria-label={strings.t(M.serverRepository)}
                  placeholder={strings.t(M.serverRepository)}
                  data-library-clone-repo
                  value={cloneRepo}
                  onChange={(e) => setCloneRepo(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setCloning(false);
                  }}
                  style={{ ...button, flex: 1, minWidth: 0 }}
                />
                <button
                  type="submit"
                  style={button}
                  disabled={!cloneRepo.trim()}
                >
                  {strings.t(M.open)}
                </button>
                <button
                  type="button"
                  style={button}
                  onClick={() => setCloning(false)}
                >
                  {strings.t(M.cancel)}
                </button>
              </form>
            )}
            {who && (
              <div data-library-claude style={{ marginTop: 10 }}>
                <div style={kicker}>{strings.t(M.claude)}</div>
                <div
                  style={{
                    display: "flex",
                    gap: 8,
                    alignItems: "center",
                    flexWrap: "wrap",
                  }}
                >
                  {live.state() === "open" ? (
                    <>
                      <span
                        style={{ ...mono, color: "var(--pg-muted-fg)" }}
                        data-library-live-state
                      >
                        {strings.t(M.connected)}
                      </span>
                      <button
                        type="button"
                        data-library-live-disconnect
                        style={button}
                        onClick={() => disconnectLive()}
                      >
                        {strings.t(M.disconnect)}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      data-library-live-connect
                      style={button}
                      disabled={live.state() === "connecting"}
                      title={strings.t(M.connectTitle)}
                      onClick={act(() =>
                        connectLive(SERVER, editor.client, editor.scope),
                      )}
                    >
                      {live.state() === "connecting"
                        ? strings.t(M.connecting)
                        : strings.t(M.connect)}
                    </button>
                  )}
                  <KitCheckbox
                    data-library-live-ask
                    checked={live.ask()}
                    onChange={(e) => live.setAsk(e.target.checked)}
                    labelProps={{
                      style: {
                        ...mono,
                        display: "flex",
                        gap: 4,
                        alignItems: "center",
                      },
                    }}
                  >
                    {strings.t(M.askBefore)}
                  </KitCheckbox>
                </div>
                {live.pending().map((call) => (
                  <div
                    key={call.id}
                    data-library-live-pending={call.tool}
                    style={{
                      border: `1px solid ${status.warn}`,
                      borderRadius: 4,
                      padding: 6,
                      marginTop: 6,
                    }}
                  >
                    <div style={mono}>
                      {call.tool === "save_document"
                        ? strings.t(M.wantsSave)
                        : strings.t(M.wantsScript)}
                    </div>
                    {typeof call.args.source === "string" && (
                      <pre
                        style={{
                          ...mono,
                          maxHeight: 120,
                          overflow: "auto",
                          margin: "4px 0",
                        }}
                      >
                        {call.args.source}
                      </pre>
                    )}
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        data-library-live-allow
                        style={button}
                        onClick={() => live.answer(call.id, true)}
                      >
                        {strings.t(M.allow)}
                      </button>
                      <button
                        type="button"
                        data-library-live-decline
                        style={button}
                        onClick={() => live.answer(call.id, false)}
                      >
                        {strings.t(M.decline)}
                      </button>
                    </div>
                  </div>
                ))}
                {live.log().length > 0 && (
                  <ul
                    data-library-live-log
                    style={{ listStyle: "none", margin: "6px 0 0", padding: 0 }}
                  >
                    {live
                      .log()
                      .slice(0, 8)
                      .map((e) => (
                        <li
                          key={e.id}
                          data-library-live-entry={e.outcome}
                          style={{
                            ...mono,
                            display: "flex",
                            justifyContent: "space-between",
                            gap: 6,
                          }}
                        >
                          <span>
                            {e.tool}{" "}
                            <span style={{ color: "var(--pg-muted-fg)" }}>
                              {e.summary}
                            </span>
                          </span>
                          <span
                            style={{
                              color:
                                e.outcome === "done"
                                  ? "var(--pg-muted-fg)"
                                  : "var(--status-warn)",
                            }}
                          >
                            {e.outcome}
                          </span>
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            )}
            {current && branches.length > 0 && (
              <div data-library-agent-branches style={{ marginTop: 8 }}>
                <div style={kicker}>{strings.t(M.branches)}</div>
                {branches.map((b) => (
                  <div
                    key={b}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 6,
                      alignItems: "center",
                    }}
                  >
                    <span style={{ ...mono }}>{b}</span>
                    <button
                      type="button"
                      data-library-merge={b}
                      style={button}
                      title={strings.t(M.mergeTitle)}
                      onClick={act(async () => {
                        if (!(await mayTake(current))) return;
                        await library.mergeBranch(current.id, b);
                        await showNewest(current);
                      })}
                    >
                      {strings.t(M.merge)}
                    </button>
                  </div>
                ))}
              </div>
            )}
            {syncNote && (
              <p
                data-library-sync-note
                style={{
                  ...mono,
                  margin: "6px 0 0",
                  color: "var(--pg-muted-fg)",
                }}
              >
                {syncNote}
              </p>
            )}
          </div>
        )}
      </TabPanel>

      <TabPanel
        selected={tab === "recent"}
        labelledBy={`${ids}-recent`}
        data-library-view="recent"
      >
        {failed ||
          (others.length === 0 ? (
            <p
              data-library-no-documents
              style={{ margin: 0, color: "var(--pg-muted-fg)" }}
            >
              {strings.t(M.noOtherDocuments)}
            </p>
          ) : (
            <ul
              data-library-documents
              style={{ listStyle: "none", margin: 0, padding: 0 }}
            >
              {others.map((d) => (
                <li
                  key={d.id}
                  data-library-document={d.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "3px 0",
                  }}
                >
                  <span>{d.name}</span>
                  <span
                    style={{ display: "flex", gap: 6, alignItems: "center" }}
                  >
                    <span style={{ ...mono, color: "var(--pg-muted-fg)" }}>
                      {when(d.updatedAt, strings.locale)}
                    </span>
                    <button
                      type="button"
                      data-library-open
                      style={button}
                      onClick={act(() => open(d))}
                    >
                      {strings.t(M.open)}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          ))}
      </TabPanel>
      {error && (
        <div data-library-error style={{ marginTop: 8 }}>
          <Refusal
            text={error.text}
            details={error.details}
            onDismiss={() => setError(null)}
          />
        </div>
      )}
    </div>
  );
}

/** A push of the open document to paged.server, reported to its save
 *  status as the save's remote step (editor ADR 1203, decision 3: the
 *  library holds the versions, the server is the target): syncing while it
 *  runs, then synced, or saved locally · not synced with the server's
 *  words when it fails. A push of another library document leaves the
 *  open document's status alone, and so does a push after a save the
 *  library did not keep (Direct Layout 15.08): the library's versions are
 *  older than that save, so neither copy holds it. Outside the component:
 *  the compiler does not lower a `try` with a conditional (ADR 229). */
export async function pushReported<R>(
  scope: EditorScope,
  doc: DocumentEntry,
  remote: { url: string; repo: string; token: string },
  push: (remote: { url: string; repo: string; token: string }) => Promise<R>,
): Promise<R> {
  if (currentLibraryDocument(scope)?.id !== doc.id) return push(remote);
  const store = saveStateOf(scope);
  const missed = store
    .get()
    .saved?.notes.some((n) => n.kind === "library-failed");
  if (missed) return push(remote);
  const target = { kind: "remote", repo: remote.repo } as const;
  store.dispatch({ type: "save-started", at: Date.now() });
  store.dispatch({ type: "stored", destination: { kind: "library" } });
  store.dispatch({ type: "sync-started", target });
  try {
    const result = await push(remote);
    store.dispatch({ type: "stored", destination: target });
    store.dispatch({ type: "save-finished", at: Date.now() });
    return result;
  } catch (err) {
    store.dispatch({
      type: "sync-failed",
      target,
      code: "remote-failed",
      detail: err instanceof Error ? err.message : String(err),
      at: Date.now(),
    });
    store.dispatch({ type: "save-finished", at: Date.now() });
    throw err;
  }
}
