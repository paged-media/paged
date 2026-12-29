// SELECT ▸ Modify, and the magic wand / paint bucket options.

import type { SelectionModifyOp } from "../../engine";
import { Checkbox, Slider } from "@paged-media/panel-kit";
import type { ImageSession } from "../../session";
import type { WandOptions } from "../../selection-machine";
import { defineMessages, t } from "@paged-media/strings";

import { mono, note, sectionTitle } from "./styles";

const M = defineMessages("image.selectModify", {
  title: "Selection",
  modifyBy: "Modify by",
  expand: "Expand",
  contract: "Contract",
  border: "Border",
  smooth: "Smooth",
  tolerance: "Wand / bucket tolerance",
  contiguous: "Contiguous",
  note:
    "Expand, contract and border make a hard-edged selection; smooth rounds " +
    "corners and drops specks smaller than about the radius.",
});

/** The operations and their message keys (read through `t` at render). */
const OPS: Array<[SelectionModifyOp, string]> = [
  ["expand", M.expand],
  ["contract", M.contract],
  ["border", M.border],
  ["smooth", M.smooth],
];

export function SelectModifySection({
  session,
  hasSelection,
  radius,
  onRadius,
  wand,
}: {
  session: ImageSession;
  hasSelection: boolean;
  radius: number;
  onRadius: (r: number) => void;
  wand: WandOptions;
}) {
  return (
    <>
      <div style={sectionTitle}>{t(M.title)}</div>
      <div className="pg-slider-row">
        <label htmlFor="pg-image-modify-radius">{t(M.modifyBy)}</label>
        <Slider
          id="pg-image-modify-radius"
          min={1}
          max={50}
          step={1}
          value={radius}
          onChange={onRadius}
        />
        <span style={mono}>{radius} px</span>
      </div>
      <div className="pg-row">
        {OPS.map(([op, label]) => (
          <button
            key={op}
            type="button"
            data-image-modify={op}
            disabled={!hasSelection}
            onClick={() => session.modifySelection(op, radius)}
          >
            {t(label)}
          </button>
        ))}
      </div>
      <div className="pg-slider-row">
        <label htmlFor="pg-image-wand-tolerance">{t(M.tolerance)}</label>
        <Slider
          id="pg-image-wand-tolerance"
          min={0}
          max={255}
          step={1}
          value={wand.tolerance}
          onChange={(v) => session.setWandOptions({ tolerance: v })}
        />
        <span style={mono}>{wand.tolerance}</span>
      </div>
      <div className="pg-row">
        <label htmlFor="pg-image-wand-contiguous">{t(M.contiguous)}</label>
        <Checkbox
          label={null}
          checked={wand.contiguous}
          onChange={(on) => session.setWandOptions({ contiguous: on })}
          inputProps={{ id: "pg-image-wand-contiguous" }}
        />
      </div>
      <div style={note}>{t(M.note)}</div>
    </>
  );
}
