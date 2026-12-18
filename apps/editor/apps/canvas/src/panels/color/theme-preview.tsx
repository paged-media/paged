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

// The Theme panel's preview (Direct Layout 19.11): a proposed theme shown
// against the document's before anything is written. The twelve slots,
// current against proposed (a slot expands to its two values); the viewed
// page drawn with the theme applied, by the engine's dry run on a copy of
// the document (`client.preview` with a snapshot: the document, its
// history and its revision stay as they are); the spot swatches that stay
// fixed; the styles that follow the headings or body font. Cancel drops
// the proposal, Apply theme writes it (one `setTheme`, one undo step).
//
// Which swatches follow which slot is not shown: the engine's swatch rows
// carry no theme link, so the linked tints cannot be listed or counted,
// and the preview says so instead of guessing. The picture is optional:
// when the dry run cannot draw the page, the palette stands alone and a
// line says why, never a blank.

import { useEffect, useState } from "react";

import { useCanvasClient } from "@paged-media/shell";
import type { Mutation } from "@paged-media/client";
import { refusalText } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import type { ThemeRow } from "./theme-panel";

const M = defineMessages("app.themePreview", {
  title: "Preview · {name}",
  linkedColors: "Linked colors",
  current: "Current",
  proposed: "Proposed",
  noSlot: "none",
  slotValues: "Current {current} · Proposed {proposed}",
  slotTints:
    "Tints that follow this slot: not reported, the engine gives a swatch no theme link.",
  picture: "The viewed page with {name}",
  drawing: "Drawing the viewed page with this theme…",
  noPage: "No page is viewed, so no picture: the palette above is the preview.",
  noPicture:
    "The viewed page could not be drawn with this theme ({reason}): the palette above is the preview.",
  notDrawn: "the dry run returned no picture",
  fixed: "{name} stays fixed · Spot inks cannot follow a theme slot.",
  styleFonts: "Style fonts",
  fontChange: "{which} {current} → {proposed}",
  headings: "Headings",
  body: "Body",
  followMajor: "Follow the headings font: {styles}",
  followMinor: "Follow the body font: {styles}",
  affects:
    "The preview affects {count, plural, =0 {no text styles} one {# text style} other {# text styles}}.",
  tintsGated:
    "Linked tints are not counted: the engine does not report which swatches follow a theme slot.",
  cancel: "Cancel",
  apply: "Apply theme",
});

/** A slot with its words. */
export interface PreviewSlot {
  slot: string;
  label: string;
}

/** A style that follows a theme font. */
export interface PreviewStyle {
  id: string;
  name: string;
  fontRef: "major" | "minor";
}

/** The page picture's width, in pixels. */
const PICTURE_PX = 240;

const hexOf = (t: ThemeRow | null, slot: string) => {
  const v = t?.colors.find((c) => c.slot === slot)?.value;
  return v ? `#${v.toLowerCase()}` : null;
};

export function ThemePreview({
  current,
  proposed,
  spec,
  slots,
  spots,
  styles,
  pageId,
  onCancel,
  onApply,
}: {
  current: ThemeRow | null;
  proposed: ThemeRow;
  /** `setTheme`'s argument for `proposed` (kept with the proposal, so the
   *  picture is drawn once per proposal). */
  spec: unknown;
  slots: readonly PreviewSlot[];
  /** The spot swatches: they keep their colour. */
  spots: ReadonlyArray<{ id: string; name: string }>;
  styles: readonly PreviewStyle[];
  /** The page in view, drawn with the theme; null when none is. */
  pageId: string | null;
  onCancel: () => void;
  onApply: () => void;
}) {
  const strings = useStrings();
  const [open, setOpen] = useState<string | null>(null);
  const none = strings.t(M.noSlot);
  const fonts = (["major", "minor"] as const).map((which) => {
    const was = current?.[which].latin ?? "";
    const will = proposed[which].latin ?? "";
    const following = styles.filter((s) => s.fontRef === which);
    return { which, was, will, following, changes: was !== will };
  });
  const affected = fonts
    .filter((f) => f.changes)
    .reduce((n, f) => n + f.following.length, 0);
  const label = "text-[10px] uppercase tracking-wide text-muted-foreground";
  const button = "text-xs border border-input rounded px-2 py-0.5";

  return (
    <section
      className="flex flex-col gap-2 border border-input rounded p-2"
      data-theme-preview={proposed.name}
      aria-label={strings.t(M.title, { name: proposed.name })}
    >
      <div className="text-xs font-medium">
        {strings.t(M.title, { name: proposed.name })}
      </div>

      <div className={label}>{strings.t(M.linkedColors)}</div>
      <ul className="flex flex-col text-xs" data-theme-compare="">
        {slots.map(({ slot, label: words }) => {
          const was = hexOf(current, slot);
          const will = hexOf(proposed, slot);
          const expanded = open === slot;
          return (
            <li
              key={slot}
              data-theme-compare-slot={slot}
              data-changed={was !== will ? "" : undefined}
            >
              <button
                type="button"
                className="flex w-full items-center gap-2 py-0.5 text-left"
                aria-expanded={expanded}
                onClick={() => setOpen(expanded ? null : slot)}
              >
                <span className="flex-1 truncate">{words}</span>
                <Chip hex={was} title={strings.t(M.current)} />
                <span aria-hidden>→</span>
                <Chip hex={will} title={strings.t(M.proposed)} />
              </button>
              {expanded && (
                <div
                  className="flex flex-col gap-0.5 pb-1 pl-2 text-[11px] text-muted-foreground"
                  data-theme-slot-detail={slot}
                >
                  <span className="pg-value">
                    {strings.t(M.slotValues, {
                      current: was ?? none,
                      proposed: will ?? none,
                    })}
                  </span>
                  <span data-theme-gated="slot-tints">
                    {strings.t(M.slotTints)}
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {pageId === null ? (
        <div
          className="text-[11px] text-muted-foreground"
          data-theme-picture="none"
        >
          {strings.t(M.noPage)}
        </div>
      ) : (
        <ThemePicture
          key={pageId}
          spec={spec}
          pageId={pageId}
          alt={strings.t(M.picture, { name: proposed.name })}
        />
      )}

      {spots.map((s) => (
        <div
          key={s.id}
          className="text-[11px] text-muted-foreground"
          role="note"
          data-theme-fixed={s.id}
        >
          {strings.t(M.fixed, { name: s.name })}
        </div>
      ))}

      <div className={label}>{strings.t(M.styleFonts)}</div>
      <ul className="flex flex-col gap-0.5 text-xs" data-theme-style-fonts="">
        {fonts.map((f) => (
          <li key={f.which} data-theme-font-change={f.which}>
            <div>
              {strings.t(M.fontChange, {
                which: strings.t(f.which === "major" ? M.headings : M.body),
                current: f.was || none,
                proposed: f.will || none,
              })}
            </div>
            {f.following.length > 0 && (
              <div className="text-[11px] text-muted-foreground">
                {strings.t(
                  f.which === "major" ? M.followMajor : M.followMinor,
                  { styles: f.following.map((s) => s.name).join(", ") },
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="text-[11px]" data-theme-affects={affected}>
        {strings.t(M.affects, { count: affected })}
      </div>
      <div
        className="text-[11px] text-muted-foreground"
        data-theme-gated="linked-tints"
      >
        {strings.t(M.tintsGated)}
      </div>

      <div className="flex justify-end gap-2">
        <button
          type="button"
          className={button}
          data-action="cancel-theme"
          onClick={onCancel}
        >
          {strings.t(M.cancel)}
        </button>
        <button
          type="button"
          className={button}
          data-action="apply-theme"
          onClick={onApply}
        >
          {strings.t(M.apply)}
        </button>
      </div>
    </section>
  );
}

function Chip({ hex, title }: { hex: string | null; title: string }) {
  return (
    <span
      className="inline-block h-3 w-6 rounded-sm border border-input"
      title={hex ? `${title} ${hex}` : title}
      data-hex={hex ?? ""}
      style={{
        background:
          hex ??
          "repeating-linear-gradient(45deg, var(--pg-muted) 0 2px, transparent 2px 4px)",
      }}
    />
  );
}

type Picture =
  | { kind: "drawing" }
  | { kind: "ready"; url: string }
  /** `reason` null: the dry run drew no picture. */
  | { kind: "failed"; reason: string | null };

/** The viewed page drawn from a copy of the document with the theme set.
 *  Mounted per proposal and page, so it starts drawing. */
function ThemePicture({
  spec,
  pageId,
  alt,
}: {
  spec: unknown;
  pageId: string;
  alt: string;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const [picture, setPicture] = useState<Picture>({ kind: "drawing" });
  useEffect(() => {
    let live = true;
    let url: string | null = null;
    const mutation = { op: "setTheme", args: { theme: spec } } as Mutation;
    client
      .preview({
        mutation,
        snapshot: { pageId: pageId as never, targetWidthPx: PICTURE_PX },
      })
      .then(
        (report) => {
          if (!live) return;
          const bytes = report.snapshot?.pngBytes ?? [];
          if (!report.applied || bytes.length === 0) {
            setPicture({
              kind: "failed",
              reason: report.refused ?? null,
            });
            return;
          }
          url = URL.createObjectURL(
            new Blob([new Uint8Array(bytes)], { type: "image/png" }),
          );
          setPicture({ kind: "ready", url });
        },
        (err: unknown) => {
          if (live) setPicture({ kind: "failed", reason: refusalText(err) });
        },
      );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [client, spec, pageId]);

  if (picture.kind === "ready")
    return (
      <img
        src={picture.url}
        alt={alt}
        width={PICTURE_PX}
        className="max-w-full self-center border border-input"
        data-theme-picture="ready"
      />
    );
  return (
    <div
      className="text-[11px] text-muted-foreground"
      role="status"
      data-theme-picture={picture.kind}
    >
      {picture.kind === "drawing"
        ? strings.t(M.drawing)
        : strings.t(M.noPicture, {
            reason: picture.reason ?? strings.t(M.notDrawn),
          })}
    </div>
  );
}
