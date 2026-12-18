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

// "Move panel…" (the brief's 07.02): the destinations a drag offers, as a
// form, so a keyboard user can do everything a drag can. It lists each
// group of each dock ("Right · Paragraph · 2 tabs") and a new group at the
// end of each dock, the position among the chosen group's tabs ("After
// Text wrap"), and "Keep <panel> visible" (the pin). Moving is one
// workspace undo step, the moved tab takes the focus, and the toast offers
// Undo (Window ▸ Undo workspace change too).
//
// Opened from a group's ⋯ menu and from the command `paged.workspace.
// movePanel` (the palette), for the panel shown last.

import { useStrings } from "@paged-media/strings";
import { useId, useRef, useState, type CSSProperties } from "react";
import { FieldSelect } from "@paged-media/panel-kit";
import { KitCheckbox } from "@paged-media/ui";

import {
  ModalDialog,
  ModalDialogTitle,
} from "../../components/ui/modal-dialog";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { describePlace } from "./DockDrag";
import { useDirectLayout } from "./direct-layout-state";
import {
  moveChoices,
  placeInGroup,
  positionOf,
  toDestination,
  type DropPlace,
} from "./docking";
import { locate } from "./layout-model";
import { DL } from "./messages";

export function MovePanelDialog() {
  const layout = useDirectLayout();
  const tabId = layout.moveRequest;
  if (tabId === null || !locate(layout.workspace, tabId)) return null;
  return <MoveForm key={tabId} tabId={tabId} />;
}

function MoveForm({ tabId }: { tabId: string }) {
  const strings = useStrings();
  const layout = useDirectLayout();
  const registries = useRegistries();
  const panels = useRegistryView(registries.panels);
  const features = useRegistryView(registries.features);
  const ids = useId();
  const shows = (id: string) =>
    panels.get(id) !== undefined && features.allows("panel", id);
  const title = (id: string) => panels.get(id)?.title ?? id;
  const { workspace } = layout;
  const { groups, newGroups } = moveChoices(workspace, tabId, shows);
  const at = locate(workspace, tabId)!;
  const current = groups.find((g) => g.current);
  const [choice, setChoice] = useState<string>(
    current?.id ?? groups[0]?.id ?? `new:${newGroups[0]?.dock ?? "right"}`,
  );
  const chosen = groups.find((g) => g.id === choice) ?? null;
  const [positions, setPositions] = useState<Record<string, number>>({});
  const position =
    chosen === null
      ? 0
      : (positions[chosen.id] ??
        (chosen.current
          ? positionOf(workspace, tabId, chosen)
          : chosen.others.length));
  const [keep, setKeep] = useState(true);
  const moved = useRef(false);

  const side = (dock: string) =>
    strings.t(dock === "left" ? DL.sideLeft : DL.sideRight);
  const place: DropPlace = chosen
    ? placeInGroup(chosen, position)
    : { kind: "group", dock: choice.slice("new:".length), before: null };
  // What stays shown where the panel was.
  const stays = at.group.tabs
    .map((t) => t.id)
    .filter((id) => id !== tabId && shows(id));
  const neighbour =
    chosen?.id === at.group.id
      ? null
      : (stays[Math.max(0, at.index - 1)] ?? null);
  // The dock's groups as drawn, for the toast's words.
  const drawnIn = (dock: string) =>
    (workspace.docks[dock]?.groups ?? [])
      .map((g) => ({
        id: g.id,
        tabs: g.tabs.filter((t) => shows(t.id)).map((t) => ({ id: t.id })),
      }))
      .filter((g) => g.tabs.length > 0);
  const close = () => layout.requestMove(null);
  const submit = () => {
    const to = toDestination(workspace, place);
    if (to)
      moved.current = layout.moveTo(tabId, to, {
        pin: keep,
        announce: describePlace(
          strings,
          place,
          drawnIn(place.dock),
          tabId,
          title,
        ),
      });
    close();
  };

  const titleId = `${ids}-title`;
  return (
    <ModalDialog
      onClose={close}
      data-dl-move-dialog={tabId}
      aria-labelledby={titleId}
      // The moved tab takes the focus, not the menu that opened this.
      onCloseAutoFocus={(e) => {
        if (moved.current) e.preventDefault();
      }}
      style={dialogStyle}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        style={{ display: "grid", gap: 12 }}
      >
        <ModalDialogTitle id={titleId} style={titleStyle}>
          {strings.t(DL.movePanelTitle, { panel: title(tabId) })}
        </ModalDialogTitle>
        <fieldset style={fieldsetStyle}>
          <legend style={legendStyle}>{strings.t(DL.moveTo)}</legend>
          {groups.map((g) => (
            <label key={g.id} style={optionStyle}>
              <input
                type="radio"
                name={`${ids}-to`}
                value={g.id}
                data-dl-move-to={g.id}
                checked={choice === g.id}
                onChange={() => setChoice(g.id)}
              />
              {strings.t(DL.moveGroupChoice, {
                side: side(g.dock),
                group: title(g.name),
                count: g.others.length + (g.current ? 1 : 0),
              })}
            </label>
          ))}
          {newGroups.map((n) => (
            <label key={n.dock} style={optionStyle}>
              <input
                type="radio"
                name={`${ids}-to`}
                value={`new:${n.dock}`}
                data-dl-move-to={`new:${n.dock}`}
                checked={choice === `new:${n.dock}`}
                onChange={() => setChoice(`new:${n.dock}`)}
              />
              {n.below === null
                ? strings.t(DL.moveNewGroup, { side: side(n.dock) })
                : strings.t(DL.moveNewGroupBelow, {
                    side: side(n.dock),
                    group: title(n.below),
                  })}
            </label>
          ))}
        </fieldset>
        {chosen && (
          <label style={rowStyle}>
            <span>{strings.t(DL.position)}</span>
            <FieldSelect
              data-dl-move-position
              value={position}
              onChange={(e) =>
                setPositions({
                  ...positions,
                  [chosen.id]: Number(e.target.value),
                })
              }
              style={selectStyle}
            >
              <option value={0}>{strings.t(DL.positionFirst)}</option>
              {chosen.others.map((id, i) => (
                <option key={id} value={i + 1}>
                  {strings.t(DL.positionAfter, { tab: title(id) })}
                </option>
              ))}
            </FieldSelect>
          </label>
        )}
        <KitCheckbox
          data-dl-move-keep
          checked={keep}
          onChange={(e) => setKeep(e.target.checked)}
          labelProps={{ style: rowStyle }}
        >
          <span>{strings.t(DL.keepVisible, { panel: title(tabId) })}</span>
        </KitCheckbox>
        <p data-dl-move-hint style={hintStyle}>
          {neighbour !== null
            ? strings.t(DL.moveHintStays, { panel: title(neighbour) })
            : strings.t(DL.moveHint)}
        </p>
        <div style={buttonsStyle}>
          <button type="button" onClick={close} style={secondaryStyle}>
            {strings.t(DL.cancel)}
          </button>
          <button type="submit" data-dl-move-confirm style={primaryStyle}>
            {strings.t(DL.moveConfirm, { panel: title(tabId) })}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}

// ── visuals: theme roles and density variables only ──────────────────

const dialogStyle: CSSProperties = {
  width: 380,
  padding: "16px 18px",
  background: "var(--pg-panel)",
  color: "var(--pg-text-primary)",
  border: "1px solid var(--pg-group-perimeter)",
  borderRadius: "var(--density-panel-radius)",
  boxShadow: "var(--shadow-floating)",
  fontFamily: "var(--font-sans)",
  fontSize: 13,
};

const titleStyle: CSSProperties = { margin: 0, fontSize: 15, fontWeight: 600 };

const fieldsetStyle: CSSProperties = {
  display: "grid",
  gap: 6,
  margin: 0,
  padding: 0,
  border: "none",
};

const legendStyle: CSSProperties = {
  marginBottom: 6,
  color: "var(--pg-text-secondary)",
  fontSize: 12,
};

const optionStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
};

const rowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
};

const selectStyle: CSSProperties = {
  flex: 1,
  height: "var(--density-control-h)",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontFamily: "var(--font-sans)",
  fontSize: 13,
};

const hintStyle: CSSProperties = {
  margin: 0,
  color: "var(--pg-text-secondary)",
  fontSize: 12,
};

const buttonsStyle: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 8,
};

const secondaryStyle: CSSProperties = {
  height: "var(--density-control-h)",
  padding: "0 12px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius)",
  background: "transparent",
  color: "var(--pg-text-primary)",
  fontFamily: "var(--font-sans)",
  fontSize: 13,
  cursor: "pointer",
};

const primaryStyle: CSSProperties = {
  ...secondaryStyle,
  border: "none",
  background: "var(--pg-tool-active)",
  color: "var(--pg-tool-active-fg)",
  fontWeight: 600,
};
