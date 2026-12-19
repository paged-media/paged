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

// THE Swatches browser (Direct Layout 19.10, 19.03; editor ADR 1248): one
// searchable list or grid of the document's swatches and gradients, under
// the destination it colours. The panel's other views are drawers that
// load the first time one opens: a swatch's Definition (19.09) and a
// group's details (19.02). Groups are collapsible sections of the list
// with their counts (19.03); the panels Color groups, Color group options
// and Swatch options were retired into this one by id
// (`deprecated-ids.json`).
//
//   · The destination comes first (`ColorDestinationBar`, the shell's,
//     shared with the Fill and stroke picker and the rail): Text or Frame,
//     Fill or Stroke, and with nothing selected an explicit New object
//     default. A press applies the swatch there and nowhere else.
//   · The list is the shell's one swatch chooser (the rail's picker is
//     the same component): each row says what the swatch is beyond its
//     colour (process and its space, spot, tint, gradient, registration).
//     Cmd or Ctrl and Shift pick rows for Move… and New group without
//     applying them.
//
// ADR 023, unchanged in substance: the rows come through the provider-first
// collection read, an edit context may serve them, every write offers
// core's own op to the active providers first, and each capability gate is
// a boolean question (`useCollectionOpOffered`). A write that does not
// land says what failed and why.

import {
  Suspense,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
} from "react";

import {
  asPropertyFields,
  CatalogRegistryProvider,
  type ChooserSelect,
  ColorDestinationBar,
  CompositionRenderer,
  Icon,
  lazyPart,
  PAGED_INPUT_NUMERIC_SCRUB,
  PAGED_LAYOUT_SECTION,
  SwatchChooser,
  swatchIdentity,
  useActiveBindingProviders,
  useBindingProviderHost,
  useCanvasClient,
  useChipPaint,
  useCollectionOpOffered,
  useCollectionRead,
  useColorDestination,
  useFormattingAffects,
  useProvidedCollection,
  useProviderFirstMutate,
  useProviderProperty,
  writeSelectionProperty,
} from "@paged-media/shell";
import {
  FieldSelect,
  IconButton,
  LoadFailed,
  Refusal,
  refusalText,
} from "@paged-media/panel-kit";
import type {
  ColorGroupSummary,
  GradientSummary,
  Mutation,
  SwatchSummary,
} from "@paged-media/client";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import { appCatalogRegistry } from "../catalog-registry";
import {
  moveToGroup,
  type SwatchContext,
  type SwatchView,
  type SwatchWrite,
} from "./swatch-model";

// The swatch libraries menu loads after the panel paints: it is a menu the
// panel offers, not part of the first paint.
const LibrariesMenu = lazyPart(() =>
  import("./swatch-libraries").then((m) => ({ default: m.LibrariesMenu })),
);

const M = defineMessages("app.swatchesBrowser", {
  find: "Find a swatch",
  showAs: "Show as",
  list: "List",
  grid: "Grid",
  mixed: "Mixed",
  none: "None",
  newSwatch: "New swatch",
  newSwatchName: "New swatch",
  cannotCreate: "The active content type does not own new document swatches",
  newGroup: "New group",
  newGroupHint: "A new group of the selected swatches",
  newGroupName: "Color group",
  noGroups: "The active content type does not serve color groups",
  selected:
    "{count, plural, one {# swatch selected} other {# swatches selected}}",
  moveTo: "Move to…",
  noGroup: "No group",
  clearSelection: "Clear selection",
  definition: "Definition of {name}",
  groupDetails: "Details of {name}",
  loadFailed: "The document's swatches could not be read.",
  writeFailed: "{what} was not changed: {reason}",
  tint: "Tint",
  swatches: "Swatches",
});

export const SWATCHES_PANEL_ID = "paged.swatches";

const SwatchDefinition = lazyPart(() =>
  import("./swatch-definition").then((m) => ({ default: m.SwatchDefinition })),
);
const ColorGroupDrawer = lazyPart(() =>
  import("./color-group-drawer").then((m) => ({
    default: m.ColorGroupDrawer,
  })),
);

/** The selection, as a provider target (module-level: the hook keys on
 *  it). */
const SELECTION = { kind: "selection", scope: "element" } as const;

export function SwatchesPanel() {
  const strings = useStrings();
  const [view, setView] = useState<SwatchView>({ kind: "list" });
  const [, startTransition] = useTransition();
  const open = (next: SwatchView) => startTransition(() => setView(next));

  // The ONE declaration ADR 023 turns on: core collection names, which
  // the active edit context may answer instead of the engine.
  const swatchRead = useProvidedCollection<SwatchSummary>("swatches");
  const groupRead = useProvidedCollection<ColorGroupSummary>("colorGroups");
  const gradientRead = useCollectionRead<GradientSummary>("gradients");
  const swatches = swatchRead.rows ?? [];
  const groups = groupRead.rows ?? [];

  const mutate = useProviderFirstMutate();
  const [failure, setFailure] = useState<string | null>(null);
  const write: SwatchWrite = async (mutation, what, objectOps) => {
    setFailure(null);
    const out = await mutate(mutation, objectOps);
    if (out.applied) return { applied: true, reason: null };
    const reason = refusalText(out.error ?? out.provider ?? "refused");
    setFailure(strings.t(M.writeFailed, { what, reason }));
    return { applied: false, reason };
  };

  const canCreate = useCollectionOpOffered("swatches", "createSwatch");
  const canEdit = useCollectionOpOffered("swatches", "editSwatch");
  const canDelete = useCollectionOpOffered("swatches", "deleteSwatch");
  // Asked of the owner of the SWATCH rows: a group's members are swatch
  // ids, so the authority on whether these rows may be grouped is
  // whoever served them.
  const canGroup = useCollectionOpOffered("swatches", "editColorGroup");
  const ctx: SwatchContext = {
    swatches,
    groups,
    write,
    provided: swatchRead.provider !== null,
    canCreate,
    canEdit,
    canDelete,
    canGroup,
    open,
  };

  const body =
    view.kind === "definition" ? (
      <SwatchDefinition
        key={view.id}
        id={view.id}
        focus={view.focus}
        ctx={ctx}
      />
    ) : view.kind === "group" ? (
      <ColorGroupDrawer
        key={view.id}
        id={view.id}
        focus={view.focus}
        ctx={ctx}
      />
    ) : (
      <SwatchBrowser
        ctx={ctx}
        gradients={
          gradientRead.error !== null ? [] : (gradientRead.items ?? [])
        }
        provider={swatchRead.provider}
        loadError={swatchRead.error ?? null}
        retry={swatchRead.retry}
        loaded={swatchRead.rows !== null}
      />
    );

  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <div
        className="p-3 flex flex-col gap-3"
        data-swatches-panel="ready"
        data-swatches-view={view.kind}
      >
        <Suspense fallback={<div data-panel-loading="" aria-busy="true" />}>
          {body}
        </Suspense>
        <Refusal text={failure} attr="data-swatch-write-error" />
      </div>
    </CatalogRegistryProvider>
  );
}

function SwatchBrowser({
  ctx,
  gradients,
  provider,
  loadError,
  retry,
  loaded,
}: {
  ctx: SwatchContext;
  gradients: readonly GradientSummary[];
  provider: string | null;
  loadError: string | null;
  retry?: () => void;
  loaded: boolean;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const destination = useColorDestination();
  const { activeWell } = useFormattingAffects();
  const { swatches, groups, write } = ctx;
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [layout, setLayout] = useState<"list" | "grid">("list");
  const [picked, setPicked] = useState<{
    ids: ReadonlySet<string>;
    anchor: string | null;
  }>(() => ({ ids: new Set(), anchor: null }));
  const present = new Set(swatches.map((s) => s.selfId));
  const selected = new Set([...picked.ids].filter((id) => present.has(id)));

  // WP4.10 — an edit context that OWNS the selection's colours (paged.image:
  // the foreground and background) takes the pick on its own wells.
  const fillOwner = useProviderProperty("frameFillColor", SELECTION);
  const providerHost = useBindingProviderHost();
  const owner = fillOwner.source === "provider" && providerHost;

  const onPick = (id: string | null) => {
    if (owner && id !== null) {
      void writeSelectionProperty(
        providerHost,
        activeWell === "stroke" ? "frameStrokeColor" : "frameFillColor",
        "element",
        { type: "colorRef", value: id },
      );
      return;
    }
    destination.apply?.(id);
  };

  // A plain press applies the swatch where there is a destination, and
  // only picks the row where there is none; Cmd or Ctrl and Shift pick
  // rows without applying them.
  const applies = Boolean(owner) || destination.apply !== null;
  const order = swatches.map((s) => s.selfId);
  const onSelect = (id: string, how: ChooserSelect) => {
    setPicked((prev) => {
      if (how === "only")
        return applies
          ? { ids: new Set(), anchor: id }
          : { ids: new Set([id]), anchor: id };
      if (how === "toggle") {
        const ids = new Set(prev.ids);
        if (ids.has(id)) ids.delete(id);
        else ids.add(id);
        return { ids, anchor: id };
      }
      const from = prev.anchor ? order.indexOf(prev.anchor) : -1;
      const to = order.indexOf(id);
      if (from < 0 || to < 0) return { ids: new Set([id]), anchor: id };
      const [a, b] = from < to ? [from, to] : [to, from];
      return { ids: new Set(order.slice(a, b + 1)), anchor: prev.anchor };
    });
  };
  const clear = () => setPicked({ ids: new Set(), anchor: null });

  const newSwatch = async () => {
    // From the destination's colour, as InDesign's New Swatch takes the
    // selection's; process black otherwise.
    const from = destination.value
      ? await client.colorPreview(destination.value).catch(() => null)
      : null;
    const seed = from?.value && from.space ? from : null;
    const spec = {
      name: strings.t(M.newSwatchName),
      space: seed?.space ?? "CMYK",
      value: seed ? [...seed.value!] : [0, 0, 0, 100],
      model: "Process",
    };
    const out = await write(
      { op: "createSwatch", args: { spec } } as Mutation,
      strings.t(M.newSwatch),
    );
    if (!out.applied) return;
    const list = await client.collection<SwatchSummary>("swatches");
    const made = list[list.length - 1];
    if (made) ctx.open({ kind: "definition", id: made.selfId, focus: "name" });
  };

  // A new group takes the picked colours out of the groups they were in:
  // a colour belongs to one group. One batch, one undo step.
  const newGroup = async () => {
    const create = {
      op: "createColorGroup",
      args: {
        spec: { name: strings.t(M.newGroupName), members: [...selected] },
      },
    } as Mutation;
    const leave = moveToGroup(groups, [...selected], null);
    const out = await write(
      leave
        ? ({
            op: "batch",
            args: {
              ops: [
                create,
                ...(leave.op === "batch"
                  ? (leave.args as { ops: Mutation[] }).ops
                  : [leave]),
              ],
            },
          } as Mutation)
        : create,
      strings.t(M.newGroup),
    );
    if (!out.applied) return;
    const list = await client.collection<ColorGroupSummary>("colorGroups");
    const made = list[list.length - 1];
    clear();
    if (made) ctx.open({ kind: "group", id: made.selfId, focus: "name" });
  };

  const move = (target: string | null) => {
    const mutation = moveToGroup(groups, [...selected], target);
    if (mutation) void write(mutation, strings.t(M.moveTo));
  };

  // "Provided by": which content type the list is, DISPLAY ONLY (ADR
  // 023: no code reads it).
  const active = useActiveBindingProviders();
  const ownerEntry = provider
    ? active.find((p) => p.plugin === provider)
    : undefined;
  const ownerNote = provider
    ? ownerEntry
      ? `${provider} · ${ownerEntry.contextType}`
      : provider
    : null;
  const canImport = useCollectionOpOffered("swatches", "importSwatchLibrary");

  if (loadError !== null) {
    return (
      <LoadFailed
        message={strings.t(M.loadFailed)}
        detail={loadError}
        onRetry={() => retry?.()}
        attr="data-swatches-load-failed"
      />
    );
  }

  const swatchIds = new Set(swatches.map((s) => s.selfId));
  const nameOf = (id: string) =>
    swatches.find((s) => s.selfId === id)?.name ?? id;

  return (
    <>
      <ColorDestinationBar destination={destination} />
      <CurrentColour
        swatches={swatches}
        gradients={gradients}
        value={destination.value}
        mixed={destination.mixed}
        shown={destination.target !== null && destination.blocked === null}
      />
      {destination.target === "frameFill" && (
        <CompositionRenderer composition={tintComposition(strings)} />
      )}
      <div className="flex items-center gap-2">
        <input
          ref={searchRef}
          type="search"
          value={query}
          placeholder={strings.t(M.find)}
          aria-label={strings.t(M.find)}
          data-swatch-search=""
          onChange={(e) => setQuery(e.target.value)}
          style={searchStyle}
        />
        <span role="group" aria-label={strings.t(M.showAs)} style={toggleGroup}>
          {(["list", "grid"] as const).map((v) => (
            <IconButton
              key={v}
              label={strings.t(v === "list" ? M.list : M.grid)}
              aria-pressed={layout === v}
              data-swatch-layout={v}
              onClick={() => setLayout(v)}
              style={{
                ...toggleButton,
                background:
                  layout === v ? "var(--pg-selected-ref)" : "transparent",
              }}
            >
              <Icon name={v === "list" ? "ui-list" : "ui-grid"} size={14} />
            </IconButton>
          ))}
        </span>
      </div>
      <div
        data-swatch-collection={loaded ? "ready" : "loading"}
        data-swatches-provider={provider ?? "core"}
      >
        {ownerNote && (
          <div className="text-xs" data-swatches-source style={muted}>
            {ownerNote}
          </div>
        )}
        <SwatchChooser
          view={layout}
          swatches={swatches}
          gradients={gradients}
          groups={groups}
          query={query}
          onClearQuery={() => setQuery("")}
          searchRef={searchRef}
          current={destination.value}
          none={
            destination.target !== null &&
            !destination.target.startsWith("text")
          }
          onPick={onPick}
          pickBlocked={owner ? null : destination.blocked}
          selected={selected}
          onSelect={onSelect}
          rowEnd={(id) =>
            swatchIds.has(id) ? (
              <IconButton
                label={strings.t(M.definition, { name: nameOf(id) })}
                data-action="edit-swatch"
                onClick={() => ctx.open({ kind: "definition", id })}
                style={rowButton}
              >
                <Icon name="ui-detail" size={12} />
              </IconButton>
            ) : null
          }
          groupEnd={(g) => (
            <IconButton
              label={strings.t(M.groupDetails, { name: g.name })}
              data-action="open-group"
              onClick={() => ctx.open({ kind: "group", id: g.selfId })}
              style={rowButton}
            >
              <Icon name="ui-detail" size={12} />
            </IconButton>
          )}
        />
      </div>
      {selected.size > 0 && (
        <div
          className="flex flex-wrap items-center gap-2 text-xs"
          data-swatch-selection={selected.size}
        >
          <span>{strings.t(M.selected, { count: selected.size })}</span>
          {groups.length > 0 && (
            <FieldSelect
              aria-label={strings.t(M.moveTo)}
              data-action="move-to-group"
              value=""
              disabled={!ctx.canGroup}
              title={ctx.canGroup ? undefined : strings.t(M.noGroups)}
              onChange={(e) =>
                move(e.target.value === "\u0000" ? null : e.target.value)
              }
              style={selectStyle}
            >
              <option value="" disabled>
                {strings.t(M.moveTo)}
              </option>
              {groups.map((g) => (
                <option key={g.selfId} value={g.selfId}>
                  {g.name}
                </option>
              ))}
              <option value={"\u0000"}>{strings.t(M.noGroup)}</option>
            </FieldSelect>
          )}
          <button
            type="button"
            data-action="new-group"
            disabled={!ctx.canGroup}
            title={
              ctx.canGroup ? strings.t(M.newGroupHint) : strings.t(M.noGroups)
            }
            onClick={() => void newGroup()}
            style={buttonStyle}
          >
            {strings.t(M.newGroup)}
          </button>
          <button
            type="button"
            data-action="clear-selection"
            onClick={clear}
            style={buttonStyle}
          >
            {strings.t(M.clearSelection)}
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-action="add-swatch"
          disabled={!ctx.canCreate}
          title={
            ctx.canCreate ? strings.t(M.newSwatch) : strings.t(M.cannotCreate)
          }
          onClick={() => void newSwatch()}
          style={buttonStyle}
        >
          {strings.t(M.newSwatch)}
        </button>
        <Suspense fallback={null}>
          <LibrariesMenu enabled={canImport} />
        </Suspense>
      </div>
    </>
  );
}

/** The destination's colour: its chip, name and what it is. */
function CurrentColour({
  swatches,
  gradients,
  value,
  mixed,
  shown,
}: {
  swatches: readonly SwatchSummary[];
  gradients: readonly GradientSummary[];
  value: string | null;
  mixed: boolean;
  shown: boolean;
}) {
  const strings = useStrings();
  const swatch = value ? swatches.find((s) => s.selfId === value) : undefined;
  const gradient = value
    ? gradients.find((g) => g.selfId === value)
    : undefined;
  const { previews, ramps } = useChipPaint(
    swatch ? [swatch.selfId] : [],
    gradient ? [gradient.selfId] : [],
  );
  if (!shown) return null;
  const words = mixed
    ? strings.t(M.mixed)
    : swatch
      ? `${swatch.name} · ${swatchIdentity(strings, swatch)}`
      : gradient
        ? `${gradient.name} · ${swatchIdentity(strings, { kind: "gradient" })}`
        : strings.t(M.none);
  const paint = swatch
    ? (previews.get(swatch.selfId)?.rgbHex ?? "var(--pg-muted)")
    : gradient
      ? (ramps.get(gradient.selfId) ?? "var(--pg-muted)")
      : "var(--pg-panel)";
  return (
    <div
      className="flex items-center gap-2 text-xs"
      data-swatch-current-value={value ?? ""}
    >
      <span
        aria-hidden
        style={{
          width: 18,
          height: 18,
          borderRadius: 3,
          border: "1px solid var(--pg-field-outline)",
          background: mixed
            ? "linear-gradient(135deg, var(--pg-panel) 47%, var(--pg-field-outline) 47%, var(--pg-field-outline) 53%, var(--pg-panel) 53%)"
            : paint,
        }}
      />
      <span data-swatch-current="">{words}</span>
    </div>
  );
}

/** The frame fill's tint, the one tint the engine sets per object. */
function tintComposition(strings: Strings) {
  return asPropertyFields({
    catalogId: PAGED_LAYOUT_SECTION,
    props: {},
    bindings: {},
    children: [
      {
        catalogId: PAGED_INPUT_NUMERIC_SCRUB,
        props: { label: strings.t(M.tint), suffix: "%" },
        bindings: {
          value: {
            kind: "selectionProperty",
            scope: "element",
            path: "frameFillTint",
          },
        },
      },
    ],
  });
}

const muted: CSSProperties = { color: "var(--pg-text-secondary)" };

const searchStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  height: 28,
  padding: "0 8px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontSize: 12,
};

const toggleGroup: CSSProperties = {
  display: "inline-flex",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  overflow: "hidden",
};

const toggleButton: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 28,
  height: 26,
  border: "none",
  color: "var(--pg-text-primary)",
  cursor: "pointer",
};

const rowButton: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 22,
  height: 22,
  border: "none",
  borderRadius: 4,
  background: "transparent",
  color: "var(--pg-text-secondary)",
  cursor: "pointer",
};

const buttonStyle: CSSProperties = {
  height: 26,
  padding: "0 10px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "transparent",
  color: "var(--pg-text-primary)",
  fontSize: 12,
  cursor: "pointer",
};

const selectStyle: CSSProperties = {
  height: 26,
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontSize: 12,
};
