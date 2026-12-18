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

// Swatches → Group (Direct Layout 19.02; was the Color group options
// panel, `paged.color-group-options`): one colour group's name and
// members, in a drawer of the Swatches browser that loads the first time
// a group opens.
//
//   · Remove from group takes the picked colours out of the group, as one
//     edit; the colours stay in the document, with every use they had.
//     It is not Delete, which only a swatch's Definition offers.
//   · Add swatches… lists the swatches the group does not hold, to pick
//     several and add them as one edit.
//   · Ungroup deletes the group and keeps every colour in Swatches.

import { useState, type CSSProperties } from "react";

import { Icon, SwatchChooser, type ChooserSelect } from "@paged-media/shell";
import { IconButton } from "@paged-media/panel-kit";
import type { Mutation } from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import { editGroup, type SwatchContext } from "./swatch-model";

const M = defineMessages("app.colorGroupDrawer", {
  back: "Back to swatches",
  name: "Group name",
  count: "{count, plural, one {# swatch} other {# swatches}}",
  members: "Swatches in {name}",
  removeFromGroup: "Remove from group",
  removeNote: "Removing a color here keeps it in the document.",
  addSwatches: "Add swatches…",
  addPicked:
    "{count, plural, =0 {Pick swatches to add} one {Add # swatch} other {Add # swatches}}",
  available: "Swatches not in {name}",
  cancel: "Cancel",
  ungroup: "Ungroup",
  ungroupNote: "Ungroup keeps all colors available in Swatches.",
  done: "Done",
  rename: "Rename group",
  removed: "This group is no longer in the document.",
  noGroups: "The active content type does not serve color groups",
});

export function ColorGroupDrawer({
  id,
  focus,
  ctx,
}: {
  id: string;
  focus?: "name";
  ctx: SwatchContext;
}) {
  const strings = useStrings();
  const group = ctx.groups.find((g) => g.selfId === id);
  const back = () => ctx.open({ kind: "list" });
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const [adding, setAdding] = useState<ReadonlySet<string> | null>(null);
  const [name, setName] = useState(group?.name ?? "");
  const [nameOf, setNameOf] = useState(group?.name ?? "");
  // The group renamed elsewhere (undo, a script): the field follows.
  if (group && group.name !== nameOf) {
    setNameOf(group.name);
    setName(group.name);
  }

  if (!group) {
    return (
      <div className="flex flex-col gap-2" data-color-group-drawer="removed">
        <Back onBack={back} />
        <div className="text-xs" role="status" style={muted}>
          {strings.t(M.removed)}
        </div>
      </div>
    );
  }

  const memberSet = new Set(group.members);
  const members = ctx.swatches.filter((s) => memberSet.has(s.selfId));
  const others = ctx.swatches.filter(
    (s) => !memberSet.has(s.selfId) && s.kind !== "none",
  );
  const live = new Set([...picked].filter((m) => memberSet.has(m)));

  const toggle =
    (set: (f: (prev: ReadonlySet<string>) => ReadonlySet<string>) => void) =>
    (sid: string, how: ChooserSelect) =>
      set((prev) => {
        if (how === "only")
          return prev.has(sid) && prev.size === 1 ? new Set() : new Set([sid]);
        const next = new Set(prev);
        if (next.has(sid)) next.delete(sid);
        else next.add(sid);
        return next;
      });

  const rename = () => {
    const next = name.trim();
    if (!next || next === group.name) return;
    void ctx.write(editGroup(group, group.members, next), strings.t(M.rename), [
      { op: "set", address: `colorGroup:${id}`, path: "name", value: next },
    ]);
  };
  const removePicked = () => {
    void ctx
      .write(
        editGroup(
          group,
          group.members.filter((m) => !live.has(m)),
        ),
        strings.t(M.removeFromGroup),
      )
      .then((out) => {
        if (out.applied) setPicked(new Set());
      });
  };
  const addPicked = () => {
    if (!adding || adding.size === 0) return;
    void ctx
      .write(
        editGroup(group, [...group.members, ...adding]),
        strings.t(M.addSwatches),
      )
      .then((out) => {
        if (out.applied) setAdding(null);
      });
  };
  const ungroup = () =>
    void ctx
      .write(
        { op: "deleteColorGroup", args: { groupId: id } } as Mutation,
        strings.t(M.ungroup),
      )
      .then((out) => {
        if (out.applied) back();
      });

  return (
    <div className="flex flex-col gap-3" data-color-group-drawer={id}>
      <Back onBack={back} />
      <label className="flex flex-col gap-1 text-xs">
        <span style={muted}>{strings.t(M.name)}</span>
        <input
          value={name}
          autoFocus={focus === "name"}
          disabled={!ctx.canGroup}
          data-color-group-name=""
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") rename();
            if (e.key === "Escape") {
              e.stopPropagation();
              setName(group.name);
            }
          }}
          onBlur={rename}
          onFocus={(e) => e.currentTarget.select()}
          style={fieldStyle}
        />
      </label>
      <div className="text-xs" data-color-group-count={members.length}>
        {strings.t(M.count, { count: members.length })}
      </div>
      {adding === null ? (
        <>
          <SwatchChooser
            view="list"
            label={strings.t(M.members, { name: group.name })}
            swatches={members}
            selected={live}
            onSelect={toggle(setPicked)}
          />
          <div className="text-xs" style={muted} role="note">
            {strings.t(M.removeNote)}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-action="remove-from-group"
              disabled={live.size === 0 || !ctx.canGroup}
              onClick={removePicked}
              style={buttonStyle}
            >
              <Icon name="ui-minus" size={12} /> {strings.t(M.removeFromGroup)}
            </button>
            <button
              type="button"
              data-action="add-swatches"
              disabled={!ctx.canGroup || others.length === 0}
              onClick={() => setAdding(new Set())}
              style={buttonStyle}
            >
              {strings.t(M.addSwatches)}
            </button>
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-2" data-color-group-adding="">
          <SwatchChooser
            view="list"
            label={strings.t(M.available, { name: group.name })}
            swatches={others}
            selected={adding}
            onSelect={toggle((f) => setAdding((prev) => f(prev ?? new Set())))}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-action="add-picked"
              disabled={adding.size === 0}
              onClick={addPicked}
              style={primaryStyle}
            >
              {strings.t(M.addPicked, { count: adding.size })}
            </button>
            <button
              type="button"
              data-action="cancel-add"
              onClick={() => setAdding(null)}
              style={buttonStyle}
            >
              {strings.t(M.cancel)}
            </button>
          </div>
        </div>
      )}
      <div className="flex flex-col gap-1 border-t border-input pt-2">
        <div className="text-xs" style={muted}>
          {strings.t(M.ungroupNote)}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-action="ungroup"
            disabled={!ctx.canGroup}
            title={ctx.canGroup ? undefined : strings.t(M.noGroups)}
            onClick={ungroup}
            style={buttonStyle}
          >
            {strings.t(M.ungroup)}
          </button>
          <button
            type="button"
            data-action="group-done"
            onClick={back}
            style={buttonStyle}
          >
            {strings.t(M.done)}
          </button>
        </div>
      </div>
    </div>
  );
}

function Back({ onBack }: { onBack: () => void }) {
  const strings = useStrings();
  return (
    <IconButton
      label={strings.t(M.back)}
      data-action="swatch-back"
      onClick={onBack}
      style={backStyle}
    >
      <Icon name="ui-chevron-left" size={14} />
    </IconButton>
  );
}

const muted: CSSProperties = { color: "var(--pg-text-secondary)" };

const fieldStyle: CSSProperties = {
  height: 28,
  padding: "0 8px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontSize: 12,
};

const buttonStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  height: 26,
  padding: "0 10px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "transparent",
  color: "var(--pg-text-primary)",
  fontSize: 12,
  cursor: "pointer",
};

const primaryStyle: CSSProperties = {
  ...buttonStyle,
  border: "1px solid var(--pg-focus)",
  background: "var(--pg-focus)",
  color: "var(--pg-selected-ref-fg, #fff)",
};

const backStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 24,
  height: 24,
  border: "none",
  borderRadius: 4,
  background: "transparent",
  color: "var(--pg-text-primary)",
  cursor: "pointer",
};
