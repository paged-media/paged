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

// Direct Layout 18.17 (ADR 1248) — the corner diagram: pick ONE corner on
// the drawing, give it a type and a radius, and link the four. Linking
// corners that differ first says what it will do ("Linking will copy 3 mm
// to the other three corners.") and waits for Apply corners; the copy is
// one batch, so one undo returns the other three to what they were.
// Writes go over every selected item, one batch per gesture, through the
// same corner paths the Transform panel's Shape section writes (editor
// ADR 310).

// The fields are plain controls, not the bindable PropertyFields: the
// panel lays those out below, one per path (ADR 323).
import {
  mutateReported,
  useCanvasClient,
  useObjectBinding,
  useSelection,
} from "@paged-media/shell";
import {
  KitSelect,
  LengthInput,
  formatLength,
  useDocumentUnit,
} from "@paged-media/ui";
import { useState } from "react";
import type { Mutation, Value } from "@paged-media/client";
import { CORNERS, type CornerSuffix } from "@paged-media/tools";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  CORNER_NAMES,
  DEFAULT_RADIUS,
  OPTIONS,
  num,
  set,
  text,
} from "./object-shape-section";
import { STEP } from "../../commands/step-names";

const M = defineMessages("app.cornerOptions", {
  editCorner: "Edit corner",
  type: "Type",
  radius: "Radius",
  linkCorners: "Link corners",
  linkNote: "Linking will copy {radius} to the other three corners.",
  linkNoteType:
    "Linking will copy {type} at {radius} to the other three corners.",
  apply: "Apply corners",
  cancel: "Cancel",
  noFrame: "Select a frame to edit its corners.",
});

const bind = (suffix: CornerSuffix, what: "Option" | "Radius") => ({
  scope: "element" as const,
  path: `frameCorner${what}${suffix}`,
});

const B = {
  optTopLeft: bind("TopLeft", "Option"),
  optTopRight: bind("TopRight", "Option"),
  optBottomRight: bind("BottomRight", "Option"),
  optBottomLeft: bind("BottomLeft", "Option"),
  radTopLeft: bind("TopLeft", "Radius"),
  radTopRight: bind("TopRight", "Radius"),
  radBottomRight: bind("BottomRight", "Radius"),
  radBottomLeft: bind("BottomLeft", "Radius"),
};

const length = (value: number | null): Value =>
  ({ type: "length", value }) as Value;
const word = (value: string): Value => ({ type: "text", value }) as Value;

/** Where each corner's pick sits on the drawing. */
const PLACE: Record<CornerSuffix, React.CSSProperties> = {
  TopLeft: { top: -6, left: -6 },
  TopRight: { top: -6, right: -6 },
  BottomRight: { bottom: -6, right: -6 },
  BottomLeft: { bottom: -6, left: -6 },
};

const RADIUS_CSS: Record<CornerSuffix, string> = {
  TopLeft: "borderTopLeftRadius",
  TopRight: "borderTopRightRadius",
  BottomRight: "borderBottomRightRadius",
  BottomLeft: "borderBottomLeftRadius",
};

export function CornerOptions() {
  const strings = useStrings();
  const client = useCanvasClient();
  const unit = useDocumentUnit();
  const { elementSelection } = useSelection();
  const f = {
    optTopLeft: useObjectBinding(B.optTopLeft),
    optTopRight: useObjectBinding(B.optTopRight),
    optBottomRight: useObjectBinding(B.optBottomRight),
    optBottomLeft: useObjectBinding(B.optBottomLeft),
    radTopLeft: useObjectBinding(B.radTopLeft),
    radTopRight: useObjectBinding(B.radTopRight),
    radBottomRight: useObjectBinding(B.radBottomRight),
    radBottomLeft: useObjectBinding(B.radBottomLeft),
  };
  const [edit, setEdit] = useState<CornerSuffix>("TopLeft");
  // Linked while the four agree, unless the user unlinked them.
  const [unlinked, setUnlinked] = useState(false);
  const [pending, setPending] = useState(false);

  if (
    elementSelection.length === 0 ||
    f.optTopLeft.bindingState === "none" ||
    f.optTopLeft.bindingState === "absent"
  ) {
    return (
      <p
        className="py-1 text-xs"
        style={{ color: "var(--pg-muted-fg)" }}
        data-corner-options="none"
      >
        {strings.t(M.noFrame)}
      </p>
    );
  }

  const corners = CORNERS.map(({ suffix }) => {
    const opt = f[`opt${suffix}`];
    const rad = f[`rad${suffix}`];
    const option = text(opt.value) || "None";
    const radius = num(rad.value) ?? DEFAULT_RADIUS;
    return { suffix, opt, rad, option, radius: option === "None" ? 0 : radius };
  });
  const edited = corners.find((c) => c.suffix === edit)!;
  const equal = corners.every(
    (c) => c.option === edited.option && c.radius === edited.radius,
  );
  const linked = !unlinked && equal;
  const others = corners.filter((c) => c.suffix !== edit);

  const write = (ops: Mutation[]) => {
    if (ops.length === 0) return;
    void mutateReported(
      client,
      ops.length === 1 ? ops[0]! : ({ op: "batch", args: { ops } } as Mutation),
      { label: strings.t(STEP.corners) },
    );
  };
  const each = (build: (id: (typeof elementSelection)[number]) => Mutation[]) =>
    elementSelection.flatMap(build);
  const targets = linked ? corners : [edited];
  // A radius on a square corner rounds it (the Shape section's rule).
  const commitRadius = (r: number) =>
    write(
      each((id) =>
        targets.flatMap((c) => [
          set(id, `frameCornerRadius${c.suffix}`, length(Math.max(0, r))),
          ...(c.option === "None" && r > 0
            ? [set(id, `frameCornerOption${c.suffix}`, word("RoundedCorner"))]
            : []),
        ]),
      ),
    );
  const commitOption = (option: string) =>
    write(
      each((id) =>
        targets.map((c) =>
          set(id, `frameCornerOption${c.suffix}`, word(option)),
        ),
      ),
    );
  const applyLink = () => {
    write(
      each((id) =>
        others.flatMap((c) => [
          set(id, `frameCornerOption${c.suffix}`, word(edited.option)),
          set(id, `frameCornerRadius${c.suffix}`, length(edited.radius)),
        ]),
      ),
    );
    setPending(false);
    setUnlinked(false);
  };
  const toggleLink = () => {
    if (linked) {
      setUnlinked(true);
      setPending(false);
    } else if (equal) setUnlinked(false);
    else setPending(!pending);
  };

  const typeLabel = (token: string) =>
    strings.t(OPTIONS.find(([t]) => t === token)?.[1] ?? OPTIONS[0][1]);
  const shownRadius = (c: (typeof corners)[number]) =>
    pending && c.suffix !== edit ? edited.radius : c.radius;
  const scale = 40 / Math.max(1, ...corners.map(shownRadius), 12);

  return (
    <div className="flex flex-col gap-2 pb-2" data-corner-options="ready">
      <div className="flex items-center gap-3">
        <div
          className="relative shrink-0"
          style={{ width: 72, height: 52, margin: 6 }}
          data-corner-diagram=""
          data-corner-preview={pending ? "" : undefined}
        >
          <div
            aria-hidden
            className="absolute inset-0"
            style={{
              border: `1.5px ${pending ? "dashed" : "solid"} var(--pg-fg)`,
              ...Object.fromEntries(
                corners.map((c) => [
                  RADIUS_CSS[c.suffix],
                  Math.min(24, shownRadius(c) * scale * 0.5),
                ]),
              ),
            }}
          />
          {corners.map((c) => {
            const picked = c.suffix === edit;
            return (
              <button
                key={c.suffix}
                type="button"
                data-corner-pick={c.suffix}
                aria-pressed={picked}
                aria-label={strings.t(CORNER_NAMES[c.suffix])}
                title={strings.t(CORNER_NAMES[c.suffix])}
                className="absolute h-[12px] w-[12px] rounded-full border"
                style={{
                  ...PLACE[c.suffix],
                  background: picked ? "var(--pg-primary)" : "var(--pg-bg)",
                  borderColor: picked ? "var(--pg-primary)" : "var(--pg-fg)",
                }}
                onClick={() => setEdit(c.suffix)}
              />
            );
          })}
        </div>
        <div className="flex min-w-0 flex-col gap-0.5 text-xs">
          <span style={{ color: "var(--pg-muted-fg)" }}>
            {strings.t(M.editCorner)}
          </span>
          <span data-corner-edited={edit} style={{ color: "var(--pg-fg)" }}>
            {linked ? strings.t(M.linkCorners) : strings.t(CORNER_NAMES[edit])}
          </span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div data-corner-field="type">
          <KitSelect
            value={edited.option}
            aria-label={strings.t(M.type)}
            disabled={edited.opt.onCommit == null}
            onChange={(e) => commitOption(e.target.value)}
          >
            {OPTIONS.map(([token, label]) => (
              <option key={token} value={token}>
                {strings.t(label)}
              </option>
            ))}
          </KitSelect>
        </div>
        <div data-corner-field="radius">
          <LengthInput
            valuePt={edited.radius}
            min={0}
            disabled={edited.rad.onCommit == null}
            onChangePt={() => {}}
            onCommitPt={commitRadius}
            aria-label={strings.t(M.radius)}
          />
        </div>
      </div>
      <label className="flex items-center justify-between text-xs">
        <span>{strings.t(M.linkCorners)}</span>
        <button
          type="button"
          role="switch"
          aria-checked={linked}
          aria-label={strings.t(M.linkCorners)}
          data-link-corners={linked ? "true" : "false"}
          className="h-[18px] w-[30px] rounded-full border border-input"
          style={{
            background:
              linked || pending ? "var(--pg-primary)" : "var(--pg-muted)",
          }}
          onClick={toggleLink}
        />
      </label>
      {pending && (
        <div
          className="flex flex-col gap-1.5 rounded-[6px] p-2 text-xs"
          style={{ background: "var(--pg-muted)" }}
          data-corner-link-preview=""
          role="status"
        >
          <span data-corner-link-note>
            {edited.option === "RoundedCorner" || edited.option === "None"
              ? strings.t(M.linkNote, {
                  radius: formatLength(edited.radius, unit),
                })
              : strings.t(M.linkNoteType, {
                  type: typeLabel(edited.option),
                  radius: formatLength(edited.radius, unit),
                })}
          </span>
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              data-corner-link-cancel=""
              className="h-[24px] rounded-[6px] border border-input px-2"
              onClick={() => setPending(false)}
            >
              {strings.t(M.cancel)}
            </button>
            <button
              type="button"
              data-corner-link-apply=""
              className="h-[24px] rounded-[6px] border-0 px-2 font-semibold"
              style={{
                background: "var(--pg-primary)",
                color: "var(--pg-primary-fg)",
              }}
              onClick={applyLink}
            >
              {strings.t(M.apply)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
