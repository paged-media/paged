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

// A schema COMMAND row (widget `paged.command`, plugin-api schema v1.3): a
// button that runs a registered command — the command does the write, the
// row is never a second write path — with an optional whole number the
// command takes ("Move to position · 6"). A number outside min…max is
// kept in the field and said ("Enter a whole number from 1 to 12."), and
// the button stays off: nothing runs. The payload is the spec's, or the
// one a published binding holds when the button runs.

import { useState } from "react";

import { NumericField } from "@paged-media/ui";
import { format, useStrings } from "@paged-media/strings";

import { Button } from "../components/ui/button";
import { useRegistries } from "../state/registries-context";
import { LeafRow } from "./leaves";
import { SCHEMA } from "./messages";
import { resolveNumber } from "./schema-arrange";
import type { BindingsSurface, SchemaCommandSpec } from "./schema-panel-types";

/** Loaded on demand (`schema-panel-renderer.tsx`), as the v1.3 property
 *  rows are. */
export default function SchemaCommandRow({
  spec,
  bindings,
  disabled,
}: {
  spec: SchemaCommandSpec;
  bindings: BindingsSurface;
  disabled: boolean;
}) {
  const strings = useStrings();
  const registries = useRegistries();
  const get = (name: string) => bindings.get(name);
  const input = spec.input;
  const min = resolveNumber(input?.min, get);
  const max = resolveNumber(input?.max, get);
  const initial = resolveNumber(input?.initial, get);
  // The typed number, until the number the row starts from changes (another
  // slide picked): then the field starts again from that one.
  const [typed, setTyped] = useState<{ from: number | null; n: number } | null>(
    null,
  );
  if (typed !== null && typed.from !== initial) setTyped(null);
  const value = typed?.n ?? initial;
  const inRange =
    value !== null &&
    Number.isInteger(value) &&
    (min === null || value >= min) &&
    (max === null || value <= max);
  const refused = input !== undefined && typed !== null && !inRange;
  // A plugin's own sentence (in its words) or the host's.
  const rangeText = input?.rangeMessage
    ? format(
        input.rangeMessage,
        { min: min ?? "", max: max ?? "" },
        strings.locale,
      )
    : strings.t(SCHEMA.range, { min: min ?? "", max: max ?? "" });

  const run = () => {
    const base =
      spec.payloadBind !== undefined ? get(spec.payloadBind) : spec.payload;
    let payload: unknown = base;
    if (input) {
      if (!inRange || value === null) return;
      payload = input.field
        ? {
            ...(base && typeof base === "object" ? base : {}),
            [input.field]: value,
          }
        : value;
    }
    void registries.commands.invoke(spec.command, payload).catch((err) => {
      console.warn(`schema command row: "${spec.command}" failed`, err);
    });
  };

  const button = (
    <Button
      type="button"
      size="sm"
      variant={spec.primary ? "default" : "outline"}
      disabled={disabled || (input !== undefined && !inRange)}
      data-schema-command-run=""
      onClick={run}
    >
      {spec.label}
    </Button>
  );
  if (!input) {
    return (
      <div className="flex justify-end" data-schema-command={spec.command}>
        {button}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-[6px]" data-schema-command={spec.command}>
      <LeafRow label={input.label}>
        <NumericField
          value={value}
          precision={0}
          step={1}
          disabled={disabled}
          aria-label={input.label}
          inputAttributes={{ "data-schema-command-input": "" }}
          onCommit={(n) => setTyped({ from: initial, n })}
        />
      </LeafRow>
      <div
        role={refused ? "alert" : undefined}
        className="text-[11px]"
        style={{
          color: refused ? "var(--pg-destructive)" : "var(--pg-muted-fg)",
          fontFamily: "var(--font-sans)",
        }}
        data-schema-command-range={refused ? "refused" : ""}
      >
        {rangeText}
      </div>
      <div className="flex justify-end">{button}</div>
    </div>
  );
}
