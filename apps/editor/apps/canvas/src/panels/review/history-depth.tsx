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

// The undo history's depth (editor ADR 285; Direct Layout PN-2 and ST, the
// brief's 22.07, 12.27 and 12.28): how many steps the engine keeps. It is a
// preference, set in Settings ▸ History and storage, not in the timeline:
// the History panel shows it and links there. The engine takes the depth:
// the preference moves only to the depth it applied, and a refusal says
// why and keeps both where they were. A shallower depth than the open
// document's history is kept for the documents opened next unless the
// user shortens this one too, after a confirmation that is asked again
// when the history moves (./undo-history-settings, fetched when the page
// is first shown). A settings reset never shortens a history: the default
// is the deepest.

import { Suspense } from "react";

import {
  bindStoredSetting,
  type EditorScope,
  lazyPart,
  NUMBER_CODEC,
  registerSettingsPage,
  scoped,
  SettingRow,
  storedSetting,
  documentSessionsOf,
} from "@paged-media/shell";
import type { WorkerToMain } from "@paged-media/client";

/** Where the depth preference is kept (the editor's storage adapter). */
export const HISTORY_DEPTH_KEY = "paged.history.depth";

/** The deepest history the engine keeps (engine ADR 1030's clamp), and the
 *  default. */
export const DEEPEST_HISTORY = 10000;

/** The undo depth the user chose (the engine applied it, or it waits for
 *  the next document); unset (nothing sent to the worker) until the user
 *  picks one. */
export const HISTORY_DEPTH_SETTING = storedSetting<number>(
  HISTORY_DEPTH_KEY,
  DEEPEST_HISTORY,
  (depth) =>
    typeof depth === "number" &&
    Number.isInteger(depth) &&
    depth >= 1 &&
    depth <= DEEPEST_HISTORY,
  { codec: NUMBER_CODEC },
);

interface DepthClient {
  setHistoryDepth(depth: number): Promise<number>;
  subscribe?(listener: (msg: WorkerToMain) => void): () => void;
}

/** Per editor: the client the preference goes to, the editor's own client
 *  whose worker was told, and the depth sent there last (null: none yet).
 *  The depth is the engine's, for every open document (engine ADR 1396). */
const DEPTH_TARGET = scoped("history-depth-target", () => ({
  client: null as DepthClient | null,
  told: null as DepthClient | null,
  sent: null as number | null,
}));

function send(scope: EditorScope, client: DepthClient, depth: number): void {
  scope.get(DEPTH_TARGET).sent = depth;
  void client.setHistoryDepth(depth).catch(() => {});
}

// The Settings directory's binding: its reset forgets the choice and gives
// the worker the deepest history, which removes no step.
bindStoredSetting(HISTORY_DEPTH_SETTING, {
  onReset(scope) {
    const target = scope.get(DEPTH_TARGET);
    if (target.client && target.sent !== null)
      send(scope, target.client, DEEPEST_HISTORY);
  },
});

/** Ask the engine for history depth `depth` now (a shallower one removes
 *  the oldest steps of the open document), and keep the depth it applied
 *  as the preference (storage refused: it still applies for this
 *  session). A refusal or a failure stores nothing: `applied` is null and
 *  `reason` says why. */
export async function applyDepth(
  scope: EditorScope,
  store: { setDepth(depth: number): Promise<number> },
  depth: number,
): Promise<{ applied: number | null; reason: string }> {
  try {
    const applied = await store.setDepth(depth);
    scope.get(DEPTH_TARGET).sent = applied;
    HISTORY_DEPTH_SETTING.write(scope, applied);
    return { applied, reason: "" };
  } catch (err) {
    return {
      applied: null,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Keep `depth` for the documents opened next and leave the open one's
 *  history as it is: the worker gets it when the next document loads. */
export function keepDepthForNextDocuments(
  scope: EditorScope,
  depth: number,
): void {
  HISTORY_DEPTH_SETTING.write(scope, depth);
}

/** Editor ADR 285 — hand the stored history depth to the worker, which
 *  keeps it across document loads, and again whenever a document loads
 *  while a depth kept for the next documents waits. The app calls it once
 *  when its client is up, and for each document that comes on screen
 *  (editor ADR 1250), which sends nothing again; nothing is sent while the
 *  preference is unset. Returns the unsubscribe. */
export function applyHistoryDepthPreference(
  scope: EditorScope,
  client: DepthClient,
): () => void {
  const target = scope.get(DEPTH_TARGET);
  target.client = client;
  const sessions = documentSessionsOf(scope);
  const editor = sessions.root() ?? client;
  if (target.told !== editor) {
    target.told = editor;
    target.sent = null;
    const depth = HISTORY_DEPTH_SETTING.peek(scope);
    if (depth !== undefined) send(scope, client, depth);
  }
  // A loaded document starts without steps: the depth it gets removes none.
  // Beside others it would: theirs are shortened by the same message, so it
  // waits until one opens alone.
  const off = client.subscribe?.((msg) => {
    if (msg.kind !== "documentLoaded") return;
    if (sessions.snapshot().open.length > 1) return;
    const want = HISTORY_DEPTH_SETTING.read(scope);
    if (want !== (target.sent ?? DEEPEST_HISTORY)) send(scope, client, want);
  });
  return () => {
    off?.();
    if (target.client === client) target.client = null;
  };
}

const UndoHistorySettings = lazyPart(() =>
  import("./undo-history-settings").then((m) => ({
    default: m.UndoHistorySettings,
  })),
);

/** Settings ▸ History and storage ▸ Undo history: the depth. */
function HistoryPage() {
  return (
    <SettingRow id={HISTORY_DEPTH_KEY}>
      <Suspense fallback={null}>
        <UndoHistorySettings />
      </Suspense>
    </SettingRow>
  );
}

registerSettingsPage("history", HistoryPage);
