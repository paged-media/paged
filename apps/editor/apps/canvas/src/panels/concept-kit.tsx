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

// Panel-gallery pass — shared chrome for the CONCEPT panels (the
// InDesign-parity + output/a11y surfaces from INDESIGN_PARITY.md).
// A concept panel is an HONEST SEAM at panel scale: the gallery's
// exact field layout, visibly disabled, with the Concept badge up
// top and the kit's "Target ·" end-state footnote pinned below —
// the roadmap reads honestly, nothing fake-interactive.

import { useId, type ReactNode } from "react";

import {
  FieldInput,
  LabelledBy,
  Segment,
  Switch,
  Segments,
} from "@paged-media/panel-kit";
import { Icon, PanelTarget, StatusBadge } from "@paged-media/shell";
import { KitSelect } from "@paged-media/ui";

/** `{ "data-<testId>": "ready" }`, the attribute specs wait for. Built
 *  outside the component: the React Compiler does not lower a computed
 *  template-literal key (ADR 229). */
function readyProbe(testId: string): Record<string, string> {
  return { [`data-${testId}`]: "ready" };
}
export function ConceptShell({
  testId,
  target,
  live,
  children,
}: {
  /** `data-<testId>="ready"` root hook. */
  testId: string;
  /** The gallery's Target footnote text. */
  target: ReactNode;
  /** "partial" when parts are live (Glyphs); default concept. */
  live?: boolean;
  children: ReactNode;
}) {
  const probe = readyProbe(testId);
  return (
    <div {...probe} className="flex flex-col h-full min-h-0">
      <div className="flex justify-end px-3 pt-2">
        <StatusBadge status={live ? "partial" : "concept"} />
      </div>
      <div className="flex-1 overflow-y-auto px-3 pb-3 flex flex-col gap-2">
        {children}
      </div>
      <PanelTarget>{target}</PanelTarget>
    </div>
  );
}

export function Row({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  // The label names the row's controls (the panel kit's LabelledBy).
  const labelId = useId();
  return (
    <div className="pg-field">
      <span id={labelId} className="pg-field-name">
        {label}
      </span>
      <LabelledBy id={labelId}>{children}</LabelledBy>
    </div>
  );
}

export function Kicker({ children }: { children: ReactNode }) {
  return <div className="pg-panel-heading pt-2 pg-rule-top">{children}</div>;
}

export function SeamSelect({ value }: { value: string }) {
  return (
    <KitSelect value="" soft disabled data-seam>
      <option value="">{value}</option>
    </KitSelect>
  );
}

export function SeamNum({ value, icon }: { value: string; icon?: string }) {
  return (
    <span
      data-seam
      className="inline-flex h-[28px] items-stretch overflow-hidden rounded-[6px] border border-input bg-background opacity-55"
    >
      {icon && (
        <span className="inline-flex items-center border-r border-input bg-muted px-[7px] text-muted-foreground">
          <Icon name={icon} size={13} />
        </span>
      )}
      <FieldInput
        disabled
        value={value}
        readOnly
        className="pg-input w-full min-w-0 flex-1 font-mono"
      />
    </span>
  );
}

export function SeamSeg({
  options,
  active,
}: {
  options: string[];
  active?: string;
}) {
  return (
    <Segments className="w-full" data-seam>
      {options.map((o) => (
        <Segment key={o} pressed={o === active} disabled>
          {o}
        </Segment>
      ))}
    </Segments>
  );
}

/** A switch of a setting this build cannot write, named by its row. */
export function SeamSwitch({ on }: { on?: boolean }) {
  return <Switch checked={!!on} disabled data-seam="" />;
}
