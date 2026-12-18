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

// The undo history's depth (editor ADR 285; Direct Layout PN-2, the brief's
// 22.07): how many steps the engine keeps. It is a preference, set in
// Settings ▸ History and storage, not in the timeline: the History panel
// shows it and links there. The engine takes the depth: the preference
// moves only to the depth it applied, and a refusal says why and keeps
// both where they were.

import { useState } from "react";

import {
  NUMBER_CODEC,
  registerSettingsPage,
  SettingRow,
  storedSetting,
  useCanvasClient,
  useEditorScope,
  type EditorScope,
} from "@paged-media/shell";
import { color, FieldSelect, status } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { HISTORY_DEPTHS, historyStoreOf } from "./history-store";

/** Where the depth preference is kept (the editor's storage adapter). */
export const HISTORY_DEPTH_KEY = "paged.history.depth";

/** The undo depth the engine applied last, as its decimal text; unset
 *  (nothing sent to the worker) until the user picks one. */
export const HISTORY_DEPTH_SETTING = storedSetting<number>(
  HISTORY_DEPTH_KEY,
  10000,
  (depth) =>
    typeof depth === "number" &&
    Number.isInteger(depth) &&
    depth >= 1 &&
    depth <= 10000,
  { codec: NUMBER_CODEC },
);

const M = defineMessages("app.historyPanel", {
  depth: "History depth",
  depthValue: "{count, plural, one {# step} other {# steps}}",
  depthRefused:
    "The history depth was not changed: the engine did not take it ({reason}).",
});

function readDepthPref(scope: EditorScope): number | null {
  return HISTORY_DEPTH_SETTING.peek(scope) ?? null;
}

/** Ask the engine for history depth `depth`, and keep the depth it applied
 *  as the preference (storage refused: it still applies for this session).
 *  A refusal or a failure stores nothing: `applied` is null and `reason`
 *  says why. */
export async function applyDepth(
  scope: EditorScope,
  store: { setDepth(depth: number): Promise<number> },
  depth: number,
): Promise<{ applied: number | null; reason: string }> {
  try {
    const applied = await store.setDepth(depth);
    HISTORY_DEPTH_SETTING.write(scope, applied);
    return { applied, reason: "" };
  } catch (err) {
    return {
      applied: null,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Editor ADR 285 — hand the stored history depth to the worker, which
 *  keeps it across document loads. The app calls it once when its client
 *  is up; nothing is sent while the preference is unset. */
export function applyHistoryDepthPreference(
  scope: EditorScope,
  client: { setHistoryDepth(depth: number): Promise<number> },
): void {
  const depth = readDepthPref(scope);
  if (depth !== null) void client.setHistoryDepth(depth).catch(() => {});
}

/** The depth's control: the choices, and why the engine refused one. */
export function HistoryDepthControl() {
  const strings = useStrings();
  const scope = useEditorScope();
  const client = useCanvasClient();
  // The preference as stored; the editor applied it at boot
  // (`applyHistoryDepthPreference`), and the worker keeps it across loads.
  const [depth, setDepth] = useState<number | null>(() => readDepthPref(scope));
  // A depth the engine did not take: why, until the next choice.
  const [error, setError] = useState<string | null>(null);
  const choose = (next: number) => {
    setError(null);
    void applyDepth(scope, historyStoreOf(client), next).then((outcome) => {
      if (outcome.applied !== null) setDepth(outcome.applied);
      else setError(outcome.reason);
    });
  };
  return (
    <>
      <label
        style={{
          display: "flex",
          gap: 8,
          alignItems: "center",
          fontSize: 12,
          color: color.mutedFg,
        }}
      >
        {strings.t(M.depth)}
        <FieldSelect
          data-history-depth
          aria-label={strings.t(M.depth)}
          value={String(depth ?? 10000)}
          onChange={(e) => choose(Number(e.currentTarget.value))}
        >
          {HISTORY_DEPTHS.map((d) => (
            <option key={d} value={String(d)}>
              {strings.t(M.depthValue, { count: d })}
            </option>
          ))}
        </FieldSelect>
      </label>
      {error !== null ? (
        <div
          data-history-depth-error
          role="status"
          style={{ padding: "4px 0", color: status.error, fontSize: 11 }}
        >
          {strings.t(M.depthRefused, { reason: error })}
        </div>
      ) : null}
    </>
  );
}

/** Settings ▸ History and storage ▸ Undo history: the depth. */
function HistoryPage() {
  return (
    <SettingRow id={HISTORY_DEPTH_KEY}>
      <HistoryDepthControl />
    </SettingRow>
  );
}

registerSettingsPage("history", HistoryPage);
