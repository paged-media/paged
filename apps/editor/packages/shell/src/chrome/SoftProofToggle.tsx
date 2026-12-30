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

// Concept 2 — the soft-proof toggle (InDesign "Proof Colors"): a
// view-state control at the foot of the tool rail, sibling to the
// screen-mode selector. Flips the output-condition simulation on/off
// (`doc.proofProfile`); the device, intent and paper white live in
// Publication setup ▸ Color — this is the one-click switch. Off and on
// again brings back the proof as it was (the brief's 12.26): the engine
// keeps its setup while it is off (engine ADR 1398). Its target is that
// device, else the first registered profile; with neither the toggle
// stays disabled.

import { useEffect, useState, type CSSProperties } from "react";

import { useStrings } from "@paged-media/strings";

import { useObjectModel } from "../catalog/object-model";
import { useDocumentMeta } from "../catalog/use-collection";
import { useCanvasClient } from "../state/canvas-client-context";
import { SOFT_PROOF } from "./messages";

export function SoftProofToggle() {
  const strings = useStrings();
  const client = useCanvasClient();
  const model = useObjectModel();
  const meta = useDocumentMeta();
  const [profiles, setProfiles] = useState<string[]>([]);

  useEffect(
    () =>
      client.subscribe((msg) => {
        if (msg.kind !== "colorProfileRegistered") return;
        const { name } = msg.payload;
        setProfiles((prev) => (prev.includes(name) ? prev : [...prev, name]));
      }),
    [client],
  );

  const proofOn = meta?.proofProfileName != null;
  const target = meta?.proofDeviceName ?? profiles[0] ?? null;
  const disabled = !proofOn && target === null;

  const toggle = () =>
    void model?.objects
      .set("doc", "proofProfile", proofOn ? null : target)
      .catch(() => {});

  return (
    <button
      type="button"
      aria-label={strings.t(SOFT_PROOF.label)}
      aria-pressed={proofOn}
      data-soft-proof={proofOn ? "on" : "off"}
      title={
        disabled
          ? strings.t(SOFT_PROOF.needsProfile)
          : proofOn
            ? strings.t(SOFT_PROOF.on)
            : target === null
              ? strings.t(SOFT_PROOF.simulateOutput)
              : strings.t(SOFT_PROOF.simulate, { profile: target })
      }
      disabled={disabled}
      onClick={toggle}
      style={{
        ...btnStyle,
        background: proofOn ? "var(--chrome-slot-active)" : "var(--elevated)",
        color: proofOn
          ? "var(--chrome-icon-active)"
          : "var(--chrome-menu-text)",
        opacity: disabled ? 0.4 : 1,
      }}
    >
      ◑
    </button>
  );
}

const btnStyle: CSSProperties = {
  width: "max(30px, var(--target, 28px))",
  height: "var(--target, 28px)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  border: "1px solid var(--chrome-divider)",
  borderRadius: 4,
  cursor: "pointer",
  fontSize: "var(--dock-text)",
  padding: 0,
};
