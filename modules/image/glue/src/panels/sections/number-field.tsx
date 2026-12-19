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

// The image panel's numbers: the host's one numeric field
// (`host.widgets.NumericField`: typed errors, expressions, an arrow step and
// a commit on Enter or blur), never a raw number input. The panel hands its
// host's widget catalog down through `ImageWidgets`; a section rendered
// without one (its own tests) gets plugin-sdk's plain field. The field takes
// no attributes of its own, so a test hook sits on the span around it.

import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import type {
  BundleHost,
  NumericFieldProps,
  WidgetSurface,
} from "@paged-media/plugin-api";
import { FALLBACK_WIDGETS } from "@paged-media/plugin-sdk";

const Widgets = createContext<WidgetSurface>(FALLBACK_WIDGETS);

/** The host's widget catalog, for every section below the panel. */
export function ImageWidgets({
  host,
  children,
}: {
  host: BundleHost | undefined;
  children: ReactNode;
}) {
  return (
    <Widgets.Provider value={host?.widgets ?? FALLBACK_WIDGETS}>
      {children}
    </Widgets.Provider>
  );
}

type Hook = { [data: `data-${string}`]: string | number | boolean };

export type NumberFieldProps = Omit<NumericFieldProps, "onCommit"> & {
  /** A committed number. */
  onChange(value: number): void;
  /** The test hook, on the span around the field. */
  hook?: Hook;
  /** A tooltip, on the span around the field. */
  title?: string;
};

/** The host's numeric field, showing as many places as its step has
 *  unless `precision` says otherwise. */
export function NumberField({
  onChange,
  hook,
  title,
  ...field
}: NumberFieldProps) {
  const { NumericField } = useContext(Widgets);
  return (
    <span {...hook} title={title}>
      <NumericField
        {...field}
        precision={field.precision ?? placesOf(field.step ?? 1)}
        onCommit={(value) => onChange(value)}
      />
    </span>
  );
}

/** The decimal places of a step: 0 for 1, 2 for 0.01. */
export function placesOf(step: number): number {
  const text = String(step);
  const dot = text.indexOf(".");
  return dot < 0 ? 0 : text.length - dot - 1;
}
