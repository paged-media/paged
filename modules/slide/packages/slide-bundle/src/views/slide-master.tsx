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

// Presentations ▸ Slide master (slide ADR 712): the deck's slide masters, each with
// its layouts under it, in place of the canvas (a module view). The rail
// on the left lists them with a thumbnail of each (the engine draws a
// master page as a page, over the master it is based on); the selected one
// is shown large, with its placeholders, and the bar edits it: Insert
// Placeholder, Rename, Preserve, Delete (a layout no slide uses), and the
// text style of a placeholder, which the slides made from the layout follow
// where they kept the layout's. Every change is one undo step.

import { hostHere } from "@paged-media/helpers";
import type {
  BundleHost,
  MutationInput,
  ViewProps,
} from "@paged-media/plugin-api";
import { useStrings } from "@paged-media/strings";
import * as React from "react";

import { Checkbox, color, FieldSelect } from "@paged-media/panel-kit";

import { edit } from "../edit.js";
import { PLACEHOLDER_TYPES, type Master } from "../masters-model.js";
import { MASTERS } from "../messages.js";
import type { DeckModel } from "../model.js";

const PH_LABEL: Record<string, keyof typeof MASTERS> = {
  body: "phBody",
  title: "phTitle",
  pic: "phPic",
  chart: "phChart",
  tbl: "phTbl",
  media: "phMedia",
  dt: "phDt",
  ftr: "phFtr",
  sldNum: "phSldNum",
};

const bar: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 8,
  padding: "8px 12px",
  borderBottom: `1px solid ${color.border}`,
  background: "var(--pg-bg, #fff)",
};

/** Thumbnails of master pages, kept until the document changes. */
class Thumbs {
  private readonly urls = new Map<string, string>();
  private readonly pending = new Set<string>();
  constructor(
    private readonly host: BundleHost,
    private readonly changed: () => void,
  ) {}
  get(pageId: string, widthPx: number): string | null {
    const key = `${pageId}@${widthPx}`;
    const hit = this.urls.get(key);
    if (hit) return hit;
    if (this.pending.has(key)) return null;
    this.pending.add(key);
    void this.host.render
      .snapshot(pageId, { widthPx })
      .then((shot) => {
        if (!shot) return;
        this.urls.set(
          key,
          URL.createObjectURL(
            new Blob([shot.png as Uint8Array<ArrayBuffer>], {
              type: "image/png",
            }),
          ),
        );
        this.changed();
      })
      .catch(() => {})
      .finally(() => this.pending.delete(key));
    return null;
  }
  clear(): void {
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }
}

export function makeSlideMaster(
  host: BundleHost,
  model: DeckModel,
): React.ComponentType<ViewProps> {
  const run = (command: string, args: object) =>
    void model.attempt(command, args);
  const mutate = (m: MutationInput) =>
    void edit(hostHere(host), m).catch((e: unknown) =>
      host.log.warn(`paged.slide master view: ${String(e)}`),
    );
  const read = async (): Promise<Master[]> => {
    const out = await model
      .run<{ masters: Master[] }>("masters", {}, host)
      .catch(() => null); // no deck
    return out?.masters ?? [];
  };

  const View: React.FC<ViewProps> = ({ close }) => {
    const { t } = useStrings();
    const [masters, setMasters] = React.useState<Master[] | null>(null);
    const [selected, setSelected] = React.useState<string | null>(null);
    const [phType, setPhType] = React.useState<string>("body");
    const [size, setSize] = React.useState<number | null>(null);
    const NumericField = host.widgets.NumericField;
    const [fontStyle, setFontStyle] = React.useState<string>("");
    const [styled, setStyled] = React.useState<unknown>(null);
    const [, repaint] = React.useReducer((n: number) => n + 1, 0);
    const [thumbs] = React.useState(() => new Thumbs(host, repaint));

    React.useEffect(() => {
      let live = true;
      const load = () =>
        void read().then((m) => {
          if (live) setMasters(m);
        });
      load();
      const sub = host.document.onDidChange(() => {
        thumbs.clear();
        load();
      });
      return () => {
        live = false;
        sub.dispose();
        thumbs.clear();
      };
    }, [thumbs]);

    if (masters === null) return <div data-slide-master="loading" />;
    if (masters.length === 0)
      return (
        <div data-slide-master="empty" style={{ padding: 24, opacity: 0.7 }}>
          {t(MASTERS.empty)}
        </div>
      );
    const current =
      masters.find((m) => m.id === selected) ??
      masters.find((m) => m.kind === "layout") ??
      masters[0]!;
    const layout = current.id;
    const ph =
      current.placeholders.find((p) => p.item.id === styled) ??
      current.placeholders[0] ??
      null;
    const [w, h] = current.sizePt;

    return (
      <div
        data-slide-master="ready"
        style={{ display: "flex", flexDirection: "column", height: "100%" }}
      >
        <div style={bar} role="toolbar" aria-label={t(MASTERS.slideMaster)}>
          <button type="button" data-master="close" onClick={close}>
            {t(MASTERS.closeMaster)}
          </button>
          <span style={{ width: 12 }} />
          <label style={{ fontSize: "var(--dock-text, 14px)" }}>
            {t(MASTERS.insertPlaceholder)}{" "}
            <FieldSelect
              data-master="placeholder-type"
              value={phType}
              onChange={(e) => setPhType(e.target.value)}
            >
              {PLACEHOLDER_TYPES.map((k) => (
                <option key={k} value={k}>
                  {t(MASTERS[PH_LABEL[k]!])}
                </option>
              ))}
            </FieldSelect>
          </label>
          <button
            type="button"
            data-master="insert-placeholder"
            disabled={current.kind !== "layout"}
            onClick={() => run("insertPlaceholder", { layout, type: phType })}
          >
            {t(MASTERS.insertPlaceholder)}
          </button>
          <Checkbox
            label={t(MASTERS.preserve)}
            checked={current.preserve}
            onChange={(preserve) => run("setPreserve", { layout, preserve })}
            labelProps={{ style: { fontSize: "var(--dock-text, 14px)" } }}
            inputProps={{ "data-master": "preserve" }}
          />
          <button
            type="button"
            data-master="delete"
            disabled={current.needed !== null}
            title={current.needed ?? undefined}
            onClick={() => run("deleteLayout", { layout })}
          >
            {t(MASTERS.deleteLayout)}
          </button>
        </div>
        <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
          <div
            role="listbox"
            aria-label={t(MASTERS.slideMaster)}
            style={{
              width: 220,
              overflowY: "auto",
              borderRight: `1px solid ${color.border}`,
              padding: 8,
            }}
          >
            {masters.map((m) => (
              <div
                key={m.id}
                role="option"
                aria-selected={m.id === current.id}
                data-master-row={m.id}
                data-master-kind={m.kind}
                onClick={() => setSelected(m.id)}
                style={{
                  marginLeft: m.kind === "layout" ? 24 : 0,
                  marginBottom: 8,
                  cursor: "pointer",
                  outline:
                    m.id === current.id
                      ? "3px solid var(--overlay-selection, #e0218a)"
                      : `1px solid ${color.border}`,
                }}
              >
                <div
                  style={{
                    aspectRatio: `${m.sizePt[0]} / ${m.sizePt[1]}`,
                    background: color.muted,
                  }}
                >
                  {thumbs.get(m.pageId, 240) && (
                    <img
                      src={thumbs.get(m.pageId, 240)!}
                      alt=""
                      style={{ width: "100%", display: "block" }}
                    />
                  )}
                </div>
                <div
                  style={{
                    fontSize: "var(--dock-text-2, 13px)",
                    padding: "2px 4px",
                  }}
                >
                  {m.name}
                  <span style={{ opacity: 0.6 }}>
                    {" · "}
                    {m.kind === "master"
                      ? t(MASTERS.master)
                      : m.slides > 0
                        ? t(MASTERS.usedBy, { count: m.slides })
                        : t(MASTERS.unused)}
                  </span>
                </div>
              </div>
            ))}
          </div>
          <div style={{ flex: 1, overflow: "auto", padding: 16 }}>
            <input
              key={`${current.id}:${current.name}`}
              aria-label={t(MASTERS.rename)}
              data-master="name"
              defaultValue={current.name}
              className="pg-input"
              style={{ marginBottom: 8 }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
              onBlur={(e) => {
                const name = e.target.value.trim();
                if (name !== current.name)
                  run("renameLayout", { layout, name });
              }}
            />
            <div
              data-master-preview={current.id}
              style={{
                maxWidth: 800,
                aspectRatio: w > 0 && h > 0 ? `${w} / ${h}` : "16 / 9",
                background: color.muted,
                border: `1px solid ${color.border}`,
              }}
            >
              {thumbs.get(current.pageId, 960) && (
                <img
                  src={thumbs.get(current.pageId, 960)!}
                  alt=""
                  style={{ width: "100%", display: "block" }}
                />
              )}
            </div>
            <h3
              style={{
                fontSize: "var(--dock-text, 14px)",
                margin: "12px 0 4px",
              }}
            >
              {t(MASTERS.placeholders)}
            </h3>
            <ul
              data-master="placeholders"
              style={{ listStyle: "none", padding: 0, margin: 0 }}
            >
              {current.placeholders.map((p) => (
                <li
                  key={JSON.stringify(p.item)}
                  data-placeholder={p.type}
                  style={{
                    display: "flex",
                    gap: 8,
                    alignItems: "center",
                    fontSize: "var(--dock-text, 14px)",
                    padding: "2px 0",
                    fontWeight: ph === p ? 600 : 400,
                  }}
                >
                  <span
                    style={{ cursor: "pointer", flex: 1 }}
                    onClick={() => setStyled(p.item.id)}
                  >
                    {t(MASTERS[PH_LABEL[p.type] ?? "phBody"])} · {p.name}
                  </span>
                  <button
                    type="button"
                    data-placeholder-delete
                    title={t(MASTERS.deletePlaceholder)}
                    onClick={() =>
                      mutate({
                        op: "deletePlaceholder",
                        args: { item: p.item },
                      })
                    }
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
            {ph && (
              <div
                data-master="style"
                style={{
                  display: "flex",
                  gap: 8,
                  marginTop: 8,
                  fontSize: "var(--dock-text, 14px)",
                }}
              >
                <label>
                  {t(MASTERS.textSize)}{" "}
                  <span data-master="style-size">
                    <NumericField
                      value={size}
                      min={1}
                      ariaLabel={t(MASTERS.textSize)}
                      onCommit={(v) => setSize(v)}
                    />
                  </span>
                </label>
                <label>
                  {t(MASTERS.textStyle)}{" "}
                  <FieldSelect
                    data-master="style-font"
                    value={fontStyle}
                    onChange={(e) => setFontStyle(e.target.value)}
                  >
                    <option value="">—</option>
                    {["Regular", "Bold", "Italic", "Bold Italic"].map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </FieldSelect>
                </label>
                <button
                  type="button"
                  data-master="style-apply"
                  disabled={size === null && fontStyle === ""}
                  onClick={() =>
                    run("setPlaceholderStyle", {
                      layout,
                      type: ph.type,
                      idx: ph.idx ?? undefined,
                      ...(size !== null && size > 0 ? { size } : {}),
                      ...(fontStyle !== "" ? { fontStyle } : {}),
                    })
                  }
                >
                  {t(MASTERS.apply)}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };
  return View;
}
