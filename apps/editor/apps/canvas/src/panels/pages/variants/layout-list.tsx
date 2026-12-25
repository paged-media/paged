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

// The layouts of a publication (Direct Layout 18.10): the main layout and
// the variant under review as scaled previews, then every layout as a row
// with its page size and its version — a variant names the version of main
// it was made from — and, under the chosen row, what can be done with it.

import { useState } from "react";

import type { VariantEntry } from "@paged-media/repository";
import { CockpitBtn, usePaged } from "@paged-media/shell";
import { useConfirm } from "@paged-media/panel-kit";
import { useStrings, type Strings } from "@paged-media/strings";
import { formatLengthPair, Icon, useDocumentUnit } from "@paged-media/ui";

import type { Layouts, VariantLayout } from "../../../variants/layouts";
import { openVariant, promoteVariant } from "../../../variants/variants";
import { M } from "./messages";
import { MUTED, Preview, type Cards } from "./parts";

/** A layout's version in words: main's own number, the version a variant
 *  was made from. */
export function versionWords(
  strings: Strings,
  layouts: Layouts,
  layout: VariantLayout | null,
): string {
  if (!layout)
    return layouts.main
      ? strings.t(M.version, { n: layouts.main.n })
      : strings.t(M.notSaved);
  return layout.from.n === null
    ? strings.t(M.fromOlder)
    : strings.t(M.fromVersion, { n: layout.from.n });
}

export function LayoutList({
  layouts,
  cards,
  target,
  chosen,
  openRef,
  onChoose,
  onCompare,
  onRemove,
  onChanged,
}: {
  layouts: Layouts;
  cards: Cards;
  /** The variant beside main in the previews. */
  target: VariantLayout | null;
  /** The chosen row: a variant's ref, or `main`. */
  chosen: string;
  /** The open layout: a variant's ref; null: main. */
  openRef: string | null;
  onChoose: (ref: string) => void;
  onCompare: (ref: string) => void;
  onRemove: (variant: VariantEntry) => void;
  onChanged: () => void;
}) {
  const strings = useStrings();
  const unit = useDocumentUnit();
  const main = strings.t(M.main);
  const rows = [null, ...layouts.variants];
  const cardOf = (layout: VariantLayout | null) => {
    const commit = layout ? layout.commit : layouts.main?.commit;
    return commit ? cards[commit] : null;
  };
  const caption = (layout: VariantLayout | null) =>
    `${layout?.variant.name ?? main} · ${versionWords(strings, layouts, layout)}`;
  return (
    <>
      {target && (
        <div
          data-variant-previews=""
          className="mx-3.5 mb-2 flex items-end gap-2 rounded-[6px] px-2 py-2.5"
          style={{ background: "var(--pg-muted)" }}
        >
          <Preview
            name={main}
            caption={caption(null)}
            card={cardOf(null)}
            current={chosen === "main"}
          />
          <span
            className="mb-10 shrink-0"
            style={{ color: "var(--pg-primary)" }}
          >
            <Icon name="ui-arrow-right" size={18} />
          </span>
          <Preview
            name={target.variant.name}
            caption={caption(target)}
            card={cardOf(target)}
            current={chosen === target.variant.ref}
          />
        </div>
      )}
      <ul className="m-0 flex list-none flex-col p-0 px-2 pb-1">
        {rows.map((layout) => {
          const ref = layout?.variant.ref ?? "main";
          const isOpen = layout ? openRef === ref : openRef === null;
          const isChosen = chosen === ref;
          const size = cardOf(layout)?.size;
          return (
            <li
              key={ref}
              data-variant-row={layout?.variant.slug ?? "main"}
              data-variant-open={isOpen ? "true" : undefined}
              className="rounded-[6px]"
              style={
                isChosen ? { background: "var(--pg-primary-soft)" } : undefined
              }
            >
              <button
                type="button"
                data-variant-choose=""
                aria-pressed={isChosen}
                onClick={() => onChoose(ref)}
                className="flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-1.5 py-1.5 text-left"
                style={{
                  color: isChosen ? "var(--pg-primary)" : "var(--pg-fg)",
                }}
              >
                <Icon name={layout ? "ui-page" : "ui-doc"} size={16} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[12.5px] font-semibold">
                    {layout?.variant.name ?? main}
                  </span>
                  <span
                    data-variant-facts=""
                    className="truncate text-[11.5px]"
                    style={isChosen ? undefined : MUTED}
                  >
                    {[
                      ...(size
                        ? [formatLengthPair(size[0], size[1], unit)]
                        : []),
                      versionWords(strings, layouts, layout),
                    ].join(" · ")}
                  </span>
                </span>
                {isOpen && (
                  <span className="shrink-0 text-[11px]" style={MUTED}>
                    {strings.t(M.openNow)}
                  </span>
                )}
              </button>
              {isChosen && (layout || !isOpen) && (
                <RowActions
                  variant={layout?.variant ?? null}
                  isOpen={isOpen}
                  onCompare={() => onCompare(ref)}
                  onRemove={onRemove}
                  onChanged={onChanged}
                />
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** What can be done with the chosen layout (`variant` null: main). */
function RowActions({
  variant,
  isOpen,
  onCompare,
  onRemove,
  onChanged,
}: {
  variant: VariantEntry | null;
  isOpen: boolean;
  onCompare: () => void;
  onRemove: (variant: VariantEntry) => void;
  onChanged: () => void;
}) {
  const strings = useStrings();
  const paged = usePaged();
  const [promoting, setPromoting] = useState(false);
  const confirm = useConfirm({ target: variant?.slug });
  if (variant && promoting)
    return (
      <div
        data-variant-promote-confirm=""
        className="flex flex-col gap-1.5 px-1.5 pb-2 text-[11.5px]"
      >
        <span>{strings.t(M.promoteConfirm, { name: variant.name })}</span>
        <div className="flex gap-1.5">
          <CockpitBtn
            sm
            testId="variant-promote-go"
            onClick={() => {
              setPromoting(false);
              void promoteVariant(paged, variant).then(onChanged);
            }}
          >
            {strings.t(M.promote)}
          </CockpitBtn>
          <CockpitBtn sm onClick={() => setPromoting(false)}>
            {strings.t(M.cancel)}
          </CockpitBtn>
        </div>
      </div>
    );
  return (
    <div className="flex flex-wrap gap-1.5 px-1.5 pb-2">
      {!isOpen && (
        <CockpitBtn
          sm
          testId="variant-open"
          onClick={() => void openVariant(paged, variant).then(onChanged)}
        >
          {strings.t(M.open)}
        </CockpitBtn>
      )}
      {variant && (
        <>
          <CockpitBtn sm testId="variant-compare" onClick={onCompare}>
            {strings.t(M.compareMain)}
          </CockpitBtn>
          <CockpitBtn
            sm
            testId="variant-promote"
            onClick={() => setPromoting(true)}
          >
            {strings.t(M.promote)}
          </CockpitBtn>
          {!isOpen && (
            <CockpitBtn
              sm
              testId="variant-remove"
              onClick={() =>
                confirm.confirm("remove", () => onRemove(variant), {
                  question: strings.t(M.removeQuestion, {
                    name: variant.name,
                  }),
                  details: strings.t(M.removeDetails),
                  action: strings.t(M.remove),
                })
              }
            >
              {strings.t(M.remove)}
            </CockpitBtn>
          )}
          {confirm.dialogFor("remove")}
        </>
      )}
    </div>
  );
}
