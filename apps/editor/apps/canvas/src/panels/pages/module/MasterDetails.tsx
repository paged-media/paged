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

// Masters → Definition (Direct Layout 18.12): a master's name, edited in
// this one place, what it is based on, its size, the pages assigned to it
// with their local overrides, and the masters based on it. "Replace or
// delete" counts every dependent exactly, previews the replacement (which
// pages move, which local overrides stay as page items) and replaces and
// deletes in ONE undo step: undo brings back the master, its assignments
// and the pages' local edits.

import { useState } from "react";

import { StatusLine } from "@paged-media/panel-kit";
import { useCanvasClient } from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";
import { KitSelect } from "@paged-media/ui";
import type { Mutation } from "@paged-media/client";

import { refusalOf } from "../../../commands/object/report";
import { MM } from "./messages";
import {
  bareMasterId,
  folioRange,
  masterText,
  type MapMaster,
  type PageMap,
} from "./page-map";
import * as s from "./styles";

export function MasterDetails({
  map,
  master,
}: {
  map: PageMap;
  master: MapMaster;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  // The name field's draft follows the master's name: after an undo, or a
  // rename made elsewhere, it shows the name the master has now, so a blur
  // cannot write the earlier draft back.
  const [edit, setEdit] = useState({
    label: master.label,
    draft: master.label,
  });
  const draft = edit.label === master.label ? edit.draft : master.label;
  const setDraft = (value: string) =>
    setEdit({ label: master.label, draft: value });
  const [replacement, setReplacement] = useState<string>("");
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = masterText(master);
  const basedOn = master.basedOn ? map.master.get(master.basedOn) : undefined;
  const [w, h] = master.sizesPt[0] ?? [0, 0];
  const assigned = master.usedOn.map((id) => map.page.get(id)!).filter(Boolean);
  const withOverrides = assigned.filter((p) => p.overrides > 0);
  const overrides = withOverrides.reduce((n, p) => n + p.overrides, 0);
  const derived = master.derived
    .map((id) => map.master.get(bareMasterId(id)!))
    .filter((m): m is MapMaster => m !== undefined);
  const dependents = assigned.length + derived.length;
  const others = map.masters.filter(
    (m) => m.id !== master.id && !master.derived.includes(m.id),
  );
  const target =
    replacement === "" ? null : replacement === "none" ? null : replacement;
  const targetName =
    replacement === "none"
      ? strings.t(MM.none)
      : target
        ? masterText(map.master.get(bareMasterId(target)!)!)
        : "";

  const rename = async () => {
    const next = draft.trim();
    if (next === "" || next === master.label) {
      setDraft(master.label);
      return;
    }
    const reply = await client.mutate({
      op: "renameMaster",
      args: { master: master.id, name: next },
    });
    const refused = refusalOf(reply);
    if (refused) {
      setRefusal(strings.t(MM.renameRefused, { reason: refused }));
      setDraft(master.label);
    } else {
      setRefusal(null);
      // Written: the draft is the name now, and an undo shows the name
      // it restores.
      setEdit({ label: next, draft: next });
    }
  };

  const replaceAndDelete = async () => {
    setBusy(true);
    const ops: Mutation[] = [];
    // The pages that show it, and the masters based on it, move to the
    // replacement first: the engine refuses to delete a master in use.
    for (const p of assigned)
      ops.push({
        op: "applyMasterToPage",
        args: { page: p.id as never, master: target },
      });
    for (const d of derived)
      for (const pid of d.pageIds)
        ops.push({
          op: "applyMasterToPage",
          args: { page: pid as never, master: target },
        });
    ops.push({ op: "deleteMaster", args: { master: master.id } });
    const reply = await client.mutate(
      ops.length === 1 ? ops[0]! : { op: "batch", args: { ops } },
      { label: strings.t(MM.deleteMaster, { master: masterText(master) }) },
    );
    setBusy(false);
    const refused = refusalOf(reply);
    setRefusal(
      refused
        ? strings.t(MM.deleteRefused, { master: name, reason: refused })
        : null,
    );
  };

  return (
    <section data-master-details={master.id} style={{ padding: "4px 2px" }}>
      <h4 style={s.heading}>{strings.t(MM.details)}</h4>
      <dl
        style={{
          display: "grid",
          gridTemplateColumns: "auto 1fr",
          gap: "4px 8px",
          margin: 0,
        }}
      >
        <dt style={{ gridColumn: "1 / -1" }}>
          <label className="pg-field-name" htmlFor={`master-name-${master.id}`}>
            {strings.t(MM.name)}
          </label>
        </dt>
        <dd style={{ gridColumn: "1 / -1", margin: 0 }}>
          <input
            id={`master-name-${master.id}`}
            type="text"
            data-master-name
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => void rename()}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void rename();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setDraft(master.label);
              }
            }}
            className="pg-input w-full"
          />
        </dd>
        <dt style={s.note}>{strings.t(MM.basedOn)}</dt>
        <dd style={{ margin: 0 }} data-master-based-on>
          {basedOn ? masterText(basedOn) : strings.t(MM.none)}
        </dd>
        <dt style={s.note}>{strings.t(MM.size)}</dt>
        <dd style={{ margin: 0 }} className="pg-value">
          {strings.t(MM.sizePt, { w: Math.round(w), h: Math.round(h) })}
        </dd>
        <dt style={s.note}>{strings.t(MM.assigned)}</dt>
        <dd style={{ margin: 0 }} className="pg-value" data-master-assigned>
          {assigned.length > 0
            ? folioRange(master.usedOn, map)
            : strings.t(MM.assignedNone)}
        </dd>
        <dt style={s.note}>{strings.t(MM.localOverrides)}</dt>
        <dd style={{ margin: 0 }} className="pg-value" data-master-overrides>
          {overrides === 0
            ? strings.t(MM.localOverridesNone)
            : strings.t(MM.localOverridesCount, {
                count: overrides,
                pages: folioRange(
                  withOverrides.map((p) => p.id),
                  map,
                ),
              })}
        </dd>
        <dt style={s.note}>{strings.t(MM.derived)}</dt>
        <dd style={{ margin: 0 }} data-master-derived>
          {derived.length > 0
            ? derived.map(masterText).join(", ")
            : strings.t(MM.derivedNone)}
        </dd>
      </dl>
      <h5 style={s.heading}>{strings.t(MM.replaceOrDelete)}</h5>
      <p data-master-dependents style={s.note}>
        {strings.t(MM.dependents, {
          pages: assigned.length,
          derived: derived.length,
          master: name,
        })}
      </p>
      {dependents > 0 ? (
        <label style={s.fieldLabel}>
          <span>{strings.t(MM.replaceWith)}</span>
          <KitSelect
            data-master-replacement
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
          >
            <option value="" disabled>
              —
            </option>
            {others.map((m) => (
              <option key={m.id} value={m.id}>
                {masterText(m)}
              </option>
            ))}
            <option value="none">{strings.t(MM.none)}</option>
          </KitSelect>
        </label>
      ) : null}
      {dependents > 0 && replacement !== "" ? (
        <p data-master-replace-preview style={s.note}>
          {strings.t(MM.replacePreview, {
            pages: assigned.length,
            replacement: targetName,
            overrides,
          })}
        </p>
      ) : null}
      {refusal ? (
        <div role="alert" data-master-refusal>
          <StatusLine tone="error">{refusal}</StatusLine>
        </div>
      ) : null}
      <div style={s.footerButtons}>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          data-master-delete={master.id}
          disabled={busy || (dependents > 0 && replacement === "")}
          onClick={() => void replaceAndDelete()}
          style={s.secondaryButton}
        >
          {dependents > 0
            ? strings.t(MM.replaceAndDelete, { master: name })
            : strings.t(MM.deleteMaster, { master: name })}
        </button>
      </div>
    </section>
  );
}
