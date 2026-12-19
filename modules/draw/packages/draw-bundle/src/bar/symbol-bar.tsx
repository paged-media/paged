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

// DIRECT LAYOUT 09.46 — the symbol the Symbolism tools work with, and how
// many instances of it the document holds, on every tool of the family
// (Sprayer, Shifter, Scruncher, Sizer, Spinner, Stainer, Screener and the
// 9-slice guides): one set of controls for all eight, so switching tools
// keeps the symbol in view. The tools change instances only; the
// definition is changed by its own action (Edit definition…, the Symbols
// panel), never by a brush stroke.

import type { BundleHost, ControlContribution } from "@paged-media/plugin-api";
import { BarButton, BarReadout } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";

import { SYMBOLS_PANEL_ID } from "../commands/symbols";
import {
  chooseSymbol,
  currentSymbol,
  readEngineSymbols,
} from "../commands/symbols-engine";
import { SYMBOLISM_TOOL_IDS } from "../tools";
import { BAR } from "./messages";
import {
  createLiveRead,
  useBarStore,
  watchSelectionAndDocument,
  type LiveRead,
} from "./store";

export interface SymbolReading {
  symbols: readonly { id: string; name: string }[];
  /** The symbol the tools place and act on, with its instance count. */
  current: { id: string; name: string; instances: number } | null;
}

export type SymbolBar = LiveRead<SymbolReading>;

export async function readSymbolBar(host: BundleHost): Promise<SymbolReading> {
  const rows = await readEngineSymbols(host);
  const current = rows.length > 0 ? await currentSymbol(host) : null;
  return {
    symbols: rows.map((r) => ({ id: r.id, name: r.name })),
    current: current
      ? {
          id: current.id,
          name: current.name,
          instances: current.instances.length,
        }
      : null,
  };
}

export function createSymbolBar(host: BundleHost): SymbolBar {
  return createLiveRead<SymbolReading>(
    { symbols: [], current: null },
    () => readSymbolBar(host),
    (changed) => watchSelectionAndDocument(host, changed),
  );
}

function SymbolChooser({ host, bar }: { host: BundleHost; bar: SymbolBar }) {
  const reading = useBarStore(bar);
  const { Select } = host.widgets;
  if (!reading.current)
    return <BarReadout id="symbol.symbol" text={t(BAR.symbolNone)} />;
  return (
    <span data-draw-bar-field="symbol.symbol">
      <Select
        value={reading.current.id}
        options={reading.symbols.map((s) => ({ value: s.id, label: s.name }))}
        ariaLabel={t(BAR.symbol)}
        onChange={(id) => {
          chooseSymbol(host, id);
          bar.refresh();
        }}
      />
    </span>
  );
}

function InstanceCount({ bar }: { bar: SymbolBar }) {
  const reading = useBarStore(bar);
  return (
    <BarReadout
      id="symbol.instances"
      text={reading.current ? String(reading.current.instances) : "—"}
    />
  );
}

function EditDefinition({ host, bar }: { host: BundleHost; bar: SymbolBar }) {
  const reading = useBarStore(bar);
  const canOpen = host.supports("shell.openPanel@1");
  return (
    <span title={t(BAR.editDefinitionTitle)}>
      <BarButton
        id="symbol.editDefinition"
        label={t(BAR.editDefinition)}
        unavailable={
          !reading.current
            ? t(BAR.symbolNone)
            : canOpen
              ? null
              : t(BAR.editDefinitionTitle)
        }
        onClick={() => void host.shell.openPanel(SYMBOLS_PANEL_ID)}
      />
    </span>
  );
}

export const SYMBOL_GROUP = "media.paged.draw.bar.symbol";

export function symbolControls(
  host: BundleHost,
  bar: SymbolBar,
): ControlContribution[] {
  const contexts = SYMBOLISM_TOOL_IDS.map((id) => `paged.layout.tool:${id}`);
  const base = { contexts, group: SYMBOL_GROUP, type: "custom" as const };
  return [
    {
      ...base,
      id: "media.paged.draw.bar.symbol.symbol",
      label: t(BAR.symbol),
      minWidth: 140,
      priority: 95,
      render: () => <SymbolChooser host={host} bar={bar} />,
    },
    {
      ...base,
      id: "media.paged.draw.bar.symbol.instances",
      label: t(BAR.instances),
      minWidth: 56,
      priority: 90,
      render: () => <InstanceCount bar={bar} />,
    },
    {
      ...base,
      id: "media.paged.draw.bar.symbol.definition",
      label: t(BAR.definition),
      minWidth: 120,
      priority: 40,
      render: () => <EditDefinition host={host} bar={bar} />,
    },
  ];
}
