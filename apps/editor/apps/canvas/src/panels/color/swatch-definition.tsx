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

// Swatches → Definition (Direct Layout 19.09; was the Swatch options
// panel, `paged.swatch-options`, and the row's edit popover): the editor
// attached to one swatch. It loads the first time a definition opens.
//
//   · A reserved swatch (None, Paper, Black, Registration) says why it is
//     locked and offers Duplicate: the copy is an ordinary process colour
//     with the same channels, under its own name, and nothing that uses
//     the original changes.
//   · Name, ink type and colour each change only what they name. Over the
//     engine they are the object model's `name`, `model` and `color` of
//     `swatch:<id>`, so the tint, the alternate, the alpha and a theme
//     link stay as they are; an edit context that serves the row takes
//     core's own `editSwatch` (ADR 023).
//   · How many objects use the swatch, and Remove and replace on delete,
//     need the engine's use count of a swatch (protocol 92); until it is
//     there the drawer says so and deletes without a replacement, after a
//     confirmation that names the swatch.

import { useEffect, useRef, useState, type CSSProperties } from "react";

import {
  Icon,
  isReservedSwatch,
  swatchIdentity,
  useCanvasClient,
} from "@paged-media/shell";
import { ConfirmButton, FieldSelect, IconButton } from "@paged-media/panel-kit";
import { ColorMixer, type MixerValue } from "@paged-media/ui";
import type {
  ColorPreview,
  Mutation,
  SwatchSummary,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import { swatchAddress, type SwatchContext } from "./swatch-model";

const M = defineMessages("app.swatchDefinition", {
  back: "Back to swatches",
  definition: "Definition",
  name: "Name",
  inkType: "Ink type",
  process: "Process",
  spot: "Spot",
  color: "Color",
  usage: "Usage",
  usageWaits:
    "How many objects use this swatch is counted by a later engine version.",
  duplicate: "Duplicate",
  copyName: "{name} copy",
  delete: "Delete swatch",
  deleteQuestion: "Delete the swatch {name}?",
  deleteDetails:
    "Objects that use it lose this color. Remove and replace, which re-colors them with another swatch, waits for the engine's swatch uses.",
  reservedWhy:
    "{name} is reserved: every document has it, and its color cannot change. Duplicate it to make a color you can edit.",
  noEdits: "The active content type does not serve swatch edits",
  noDeletion: "The active content type does not serve swatch deletion",
  removed: "This swatch is no longer in the document.",
  rename: "Rename",
});

export function SwatchDefinition({
  id,
  focus,
  ctx,
}: {
  id: string;
  focus?: "name";
  ctx: SwatchContext;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const swatch = ctx.swatches.find((s) => s.selfId === id);
  const back = () => ctx.open({ kind: "list" });

  // The swatch as the engine has it: its raw channels and its tint, read
  // again after every change of the document.
  const [read, setRead] = useState<{
    preview: ColorPreview | null;
    tint: number;
  } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      void Promise.all([
        client.colorPreview(id).catch(() => null),
        readTint(client, id),
      ]).then(([preview, tint]) => {
        if (!cancelled) setRead({ preview, tint });
      });
    load();
    const off = onDocumentChange(client, load);
    return () => {
      cancelled = true;
      off();
    };
  }, [client, id]);

  if (!swatch) {
    return (
      <div className="flex flex-col gap-2" data-swatch-definition="removed">
        <Header title={id} onBack={back} />
        <div className="text-xs" role="status" style={muted}>
          {strings.t(M.removed)}
        </div>
      </div>
    );
  }

  const reserved = isReservedSwatch(swatch.kind);
  const pattern = swatch.kind === "pattern";
  const editable = !reserved && !pattern && ctx.canEdit;

  const duplicate = async () => {
    const seed = rawSeed(read?.preview ?? null, read?.tint ?? 100);
    const out = await ctx.write(
      {
        op: "createSwatch",
        args: {
          // An ordinary colour: a reserved swatch's copy is process.
          spec: {
            name: strings.t(M.copyName, { name: swatch.name }),
            space: seed.space,
            value: [...seed.value],
            model: swatch.kind === "spot" ? "Spot" : "Process",
            ...(seed.tint < 100 ? { tint: seed.tint } : {}),
          },
        },
      } as Mutation,
      strings.t(M.duplicate),
    );
    if (!out.applied) return;
    const list = await client.collection<SwatchSummary>("swatches");
    const made = list[list.length - 1];
    if (made) ctx.open({ kind: "definition", id: made.selfId, focus: "name" });
  };

  const rename = (name: string) => {
    const next = name.trim();
    if (!next || next === swatch.name) return;
    void ctx.write(
      {
        op: "editSwatch",
        args: {
          swatchId: id,
          spec: specOf(swatch, read, { name: next }),
        },
      } as Mutation,
      strings.t(M.rename),
      [{ op: "set", address: swatchAddress(id), path: "name", value: next }],
    );
  };

  const setInk = (model: "Process" | "Spot") =>
    void ctx.write(
      {
        op: "editSwatch",
        args: { swatchId: id, spec: specOf(swatch, read, { model }) },
      } as Mutation,
      strings.t(M.inkType),
      [{ op: "set", address: swatchAddress(id), path: "model", value: model }],
    );

  const setColour = (v: MixerValue) => {
    const tint = v.tint < 100 ? v.tint : null;
    void ctx.write(
      {
        op: "editSwatch",
        args: {
          swatchId: id,
          spec: specOf(swatch, read, {
            space: v.space,
            value: [...v.value],
            tint,
          }),
        },
      } as Mutation,
      strings.t(M.color),
      [
        {
          op: "set",
          address: swatchAddress(id),
          path: "color",
          value: { space: v.space, value: [...v.value], model: null, tint },
        },
        // A colour at full strength has no tint: the colour write keeps
        // the old one, so it is taken off on its own.
        ...(tint === null && (read?.tint ?? 100) < 100
          ? [
              {
                op: "set" as const,
                address: swatchAddress(id),
                path: "tint",
                value: null,
              },
            ]
          : []),
      ],
    );
  };

  const remove = () =>
    void ctx
      .write(
        { op: "deleteSwatch", args: { swatchId: id } } as Mutation,
        strings.t(M.delete),
      )
      .then((out) => {
        if (out.applied) back();
      });

  return (
    <div
      className="flex flex-col gap-3"
      data-swatch-definition={id}
      data-swatch-reserved={reserved || undefined}
    >
      <Header title={swatch.name} onBack={back} />
      <div className="text-xs" style={muted} data-swatch-definition-identity="">
        {swatchIdentity(strings, swatch)}
      </div>
      {reserved && (
        <div className="flex flex-col gap-2" data-swatch-locked="">
          <div className="flex items-start gap-2 text-xs" role="note">
            <Icon name="ui-lock" size={12} />
            <span>{strings.t(M.reservedWhy, { name: swatch.name })}</span>
          </div>
        </div>
      )}
      <label className="flex flex-col gap-1 text-xs">
        <span style={muted}>{strings.t(M.name)}</span>
        <NameField
          key={swatch.name}
          name={swatch.name}
          disabled={!editable}
          autoFocus={focus === "name"}
          onCommit={rename}
        />
      </label>
      {!reserved && !pattern && (
        <label className="flex flex-col gap-1 text-xs">
          <span style={muted}>{strings.t(M.inkType)}</span>
          <FieldSelect
            data-swatch-ink-type=""
            value={swatch.kind === "spot" ? "Spot" : "Process"}
            disabled={!editable}
            title={editable ? undefined : strings.t(M.noEdits)}
            onChange={(e) => setInk(e.target.value as "Process" | "Spot")}
            style={fieldStyle}
          >
            <option value="Process">{strings.t(M.process)}</option>
            <option value="Spot">{strings.t(M.spot)}</option>
          </FieldSelect>
        </label>
      )}
      {!pattern && (
        <div className="flex flex-col gap-1 text-xs">
          <span style={muted}>{strings.t(M.color)}</span>
          {editable ? (
            <div data-swatch-editor="">
              {/* A new read (an undo, another panel) starts a new draft. */}
              <ColourEditor
                key={JSON.stringify(
                  rawSeed(read?.preview ?? null, read?.tint ?? 100),
                )}
                seed={rawSeed(read?.preview ?? null, read?.tint ?? 100)}
                onCommit={setColour}
              />
            </div>
          ) : (
            <div className="flex items-center gap-2" data-swatch-readout="">
              <span
                aria-hidden
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 3,
                  border: "1px solid var(--pg-field-outline)",
                  background: read?.preview?.rgbHex ?? "var(--pg-muted)",
                }}
              />
              <span className="pg-value">
                {read?.preview?.cmyk
                  ? read.preview.cmyk.map((c) => `${Math.round(c)}%`).join(" ")
                  : (read?.preview?.rgbHex ?? "")}
              </span>
            </div>
          )}
        </div>
      )}
      <div className="flex flex-col gap-1 text-xs" data-swatch-usage="gated">
        <span style={muted}>{strings.t(M.usage)}</span>
        <span>{strings.t(M.usageWaits)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-action="duplicate-swatch"
          disabled={!ctx.canCreate || pattern}
          onClick={() => void duplicate()}
          style={buttonStyle}
        >
          {strings.t(M.duplicate)}
        </button>
        {!reserved && (
          <ConfirmButton
            label={strings.t(M.delete)}
            data-action="remove-swatch"
            disabled={!ctx.canDelete}
            title={ctx.canDelete ? undefined : strings.t(M.noDeletion)}
            question={strings.t(M.deleteQuestion, { name: swatch.name })}
            details={strings.t(M.deleteDetails)}
            target={id}
            recheck={() =>
              ctx.swatches.some((s) => s.selfId === id)
                ? null
                : strings.t(M.removed)
            }
            onConfirm={remove}
            style={buttonStyle}
          />
        )}
      </div>
    </div>
  );
}

function Header({ title, onBack }: { title: string; onBack: () => void }) {
  const strings = useStrings();
  return (
    <div className="flex items-center gap-2">
      <IconButton
        label={strings.t(M.back)}
        data-action="swatch-back"
        onClick={onBack}
        style={backStyle}
      >
        <Icon name="ui-chevron-left" size={14} />
      </IconButton>
      <span
        className="font-semibold text-sm truncate"
        data-swatch-definition-title=""
      >
        {title}
      </span>
    </div>
  );
}

/** The name, committed on Enter or when focus leaves; Escape puts the
 *  shown name back. */
function NameField({
  name,
  disabled,
  autoFocus,
  onCommit,
}: {
  name: string;
  disabled: boolean;
  autoFocus: boolean;
  onCommit: (name: string) => void;
}) {
  const [draft, setDraft] = useState(name);
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.select();
  }, [autoFocus]);
  return (
    <input
      ref={ref}
      autoFocus={autoFocus}
      value={draft}
      disabled={disabled}
      data-swatch-rename-input=""
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onCommit(draft);
        if (e.key === "Escape") {
          e.stopPropagation();
          setDraft(name);
        }
      }}
      onBlur={() => onCommit(draft)}
      style={fieldStyle}
    />
  );
}

/** The mixer over a draft of the swatch's colour, in its own model. */
function ColourEditor({
  seed,
  onCommit,
}: {
  seed: MixerValue;
  onCommit: (v: MixerValue) => void;
}) {
  const [mix, setMix] = useState<MixerValue>(seed);
  return (
    <ColorMixer
      value={mix}
      onChange={setMix}
      onCommit={(v) => {
        setMix(v);
        onCommit(v);
      }}
      showTint
    />
  );
}

/** The swatch's authored tint in percent (100: none). The preview carries
 *  the raw channels but not the tint. */
function readTint(
  client: ReturnType<typeof useCanvasClient>,
  id: string,
): Promise<number> {
  return client
    .send({
      kind: "requestGet",
      payload: { address: swatchAddress(id), path: "color" },
    })
    .then(
      (reply) => {
        const r = reply as {
          kind: string;
          payload?: { value?: { value?: { tint?: unknown } } | null };
        };
        const tint =
          r.kind === "propertyValue" ? r.payload?.value?.value?.tint : null;
        return typeof tint === "number" ? tint : 100;
      },
      () => 100,
    );
}

/** The mixer's seed from the RAW authored channels (lossless: a Lab
 *  swatch edits in Lab), with the authored tint. */
export function rawSeed(preview: ColorPreview | null, tint = 100): MixerValue {
  const space = preview?.space;
  const value = preview?.value;
  if (
    value &&
    (space === "CMYK" || space === "RGB" || space === "LAB" || space === "Gray")
  ) {
    return { space, value: [...value], tint };
  }
  if (preview?.cmyk)
    return { space: "CMYK", value: [...preview.cmyk], tint: 100 };
  return { space: "CMYK", value: [0, 0, 0, 100], tint: 100 };
}

/** A whole spec for core's `editSwatch` (the edit context's lane): the
 *  swatch as read, with `patch` over it. */
function specOf(
  swatch: SwatchSummary,
  read: { preview: ColorPreview | null; tint: number } | null,
  patch: Partial<{
    name: string;
    model: string;
    space: string;
    value: number[];
    tint: number | null;
  }>,
) {
  const seed = rawSeed(read?.preview ?? null, read?.tint ?? 100);
  return {
    selfId: swatch.selfId,
    name: patch.name ?? swatch.name,
    space: patch.space ?? seed.space,
    value: patch.value ?? [...seed.value],
    model: patch.model ?? (swatch.kind === "spot" ? "Spot" : "Process"),
    alternateSpace: null,
    alternateValue: [],
    tint:
      patch.tint !== undefined
        ? patch.tint
        : seed.tint < 100
          ? seed.tint
          : null,
    alpha: null,
  };
}

const muted: CSSProperties = { color: "var(--pg-text-secondary)" };

const fieldStyle: CSSProperties = {
  height: 28,
  padding: "0 8px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontSize: 12,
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

const backStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 24,
  height: 24,
  border: "none",
  borderRadius: 4,
  background: "transparent",
  color: "var(--pg-text-primary)",
  cursor: "pointer",
};
