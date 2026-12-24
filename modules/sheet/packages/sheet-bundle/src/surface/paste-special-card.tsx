/*
 * This file is part of paged (https://paged.media).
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

// Paste special: the options card under the sheet bar.

import { Checkbox } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";
import { useState, type CSSProperties } from "react";

import { CARDS } from "../messages";
import type { FrameSurfaceSession } from "./sheet-frame-surface";

type PasteWhat = "all" | "formulas" | "values";
type PasteOperation = "none" | "add" | "subtract" | "multiply" | "divide";

const PASTE_WHAT: [PasteWhat, string][] = [
  ["all", CARDS.pasteAll],
  ["formulas", CARDS.pasteFormulas],
  ["values", CARDS.values],
];
const PASTE_OPERATIONS: [PasteOperation, string][] = [
  ["none", CARDS.pasteNone],
  ["add", CARDS.pasteAdd],
  ["subtract", CARDS.pasteSubtract],
  ["multiply", CARDS.pasteMultiply],
  ["divide", CARDS.pasteDivide],
];

export function PasteSpecialCard({
  session,
  style,
  button,
  done,
}: {
  session: FrameSurfaceSession;
  style: CSSProperties;
  button: CSSProperties;
  done: () => void;
}) {
  const { t } = useStrings();
  const [what, setWhat] = useState<PasteWhat>("all");
  const [operation, setOperation] = useState<PasteOperation>("none");
  const [skipBlanks, setSkipBlanks] = useState(false);
  const [transpose, setTranspose] = useState(false);
  const paste = () => {
    void session
      .pasteAtSelection({ what, operation, skipBlanks, transpose })
      .then(done);
  };
  const cancel = () => {
    session.closePasteSpecial();
    done();
  };
  const group: CSSProperties = {
    display: "flex",
    gap: 8,
    alignItems: "center",
    flexWrap: "wrap",
  };
  return (
    <div
      data-testid="sheet-paste-special"
      role="dialog"
      aria-label={t(CARDS.pasteSpecial)}
      style={{
        ...style,
        position: "absolute",
        top: "calc(100% + 4px)",
        left: 0,
        minWidth: 300,
        flexDirection: "column",
        alignItems: "stretch",
        gap: 8,
        padding: 10,
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          cancel();
        } else if (e.key === "Enter") {
          e.preventDefault();
          paste();
        }
      }}
    >
      <div role="radiogroup" aria-label={t(CARDS.paste)} style={group}>
        <strong>{t(CARDS.paste)}</strong>
        {PASTE_WHAT.map(([value, label]) => (
          <label key={value}>
            <input
              type="radio"
              name="paste-what"
              checked={what === value}
              onChange={() => setWhat(value)}
            />{" "}
            {t(label)}
          </label>
        ))}
      </div>
      <div role="radiogroup" aria-label={t(CARDS.operation)} style={group}>
        <strong>{t(CARDS.operation)}</strong>
        {PASTE_OPERATIONS.map(([value, label]) => (
          <label key={value}>
            <input
              type="radio"
              name="paste-operation"
              checked={operation === value}
              onChange={() => setOperation(value)}
            />{" "}
            {t(label)}
          </label>
        ))}
      </div>
      <div style={group}>
        <Checkbox
          label={t(CARDS.skipBlanks)}
          checked={skipBlanks}
          onChange={setSkipBlanks}
        />
        <Checkbox
          label={t(CARDS.transpose)}
          checked={transpose}
          onChange={setTranspose}
        />
      </div>
      <div style={{ ...group, justifyContent: "flex-end" }}>
        <button type="button" style={button} onClick={cancel}>
          {t(CARDS.cancel)}
        </button>
        <button
          type="button"
          data-testid="sheet-paste-special-ok"
          style={button}
          onClick={paste}
        >
          {t(CARDS.paste)}
        </button>
      </div>
    </div>
  );
}
