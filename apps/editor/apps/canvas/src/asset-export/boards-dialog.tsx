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

// The dialog of File ▸ Export artboards… (draw ADR 385): the boards in their
// order, each to take or leave; what they are written as; and, before an SVG
// is written that does not hold everything, what it loses.

import { useState } from "react";

import {
  Checkbox,
  Segment,
  Segments,
  color,
  space,
} from "@paged-media/panel-kit";
import {
  ModalDialog,
  ModalDialogTitle,
  usePaged,
  useCollection,
  useEscapeHandler,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";
import { artboardsOf, type PageSummaryLike } from "@paged-media/tools";
import { formatLengthPair, KitSelect, useDocumentUnit } from "@paged-media/ui";

import { downloadBytes } from "../document/shell-file-saver";
import { M as ARTBOARDS } from "../commands/artboards";
import {
  BOARD_EXPORT,
  boardClashes,
  makeBoardFiles,
  type BoardExport,
  type BoardFormat,
} from "./boards";
import { archiveName, problemLine } from "./commands";
import { formatScale, SCALE_PRESETS } from "./model";
import { deliverAssets, type AssetExportResult } from "./run";
import { svgLossText } from "./svg-losses";

const M = defineMessages("app.exportArtboards", {
  title: "Export artboards",
  boards: "Artboards",
  all: "All artboards",
  format: "Format",
  scale: "Size",
  scaleOption: "{scale}× ({width} × {height} px)",
  scaleOnly: "{scale}×",
  transparent: "Transparent background",
  text: "Text",
  textOutlines: "As outlines",
  textText: "As text",
  outlinesNote:
    "The text looks the same everywhere. In the SVG it can no longer be edited as text.",
  textNote:
    "The text can be edited in the SVG. Without the same font it looks different there.",
  files: "Files",
  together: "One file with all artboards",
  apart: "One file for each artboard",
  clash:
    "{names} would be written more than once. Give the artboards different names.",
  none: "Select an artboard to export.",
  cancel: "Cancel",
  export: "Export",
  lossTitle: "An SVG cannot hold everything",
  lossNote: "The drawing itself stays as it is.",
  back: "Back",
  anyway: "Export anyway",
});

const FORMATS: readonly BoardFormat[] = ["svg", "png", "pdf"];

type Step =
  | { at: "choose"; problem?: string }
  | { at: "busy" }
  | { at: "losses"; made: AssetExportResult };

export function ExportArtboards({ onClose }: { onClose: () => void }) {
  const { t } = useStrings();
  const paged = usePaged();
  const unit = useDocumentUnit();
  const pages = useCollection<PageSummaryLike>("pages");
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [how, setHow] = useState<BoardExport>(BOARD_EXPORT);
  const [step, setStep] = useState<Step>({ at: "choose" });
  useEscapeHandler({
    id: "paged.exportArtboards",
    tier: "modal",
    isActive: () => true,
    resolve: onClose,
  });

  const boards = artboardsOf(pages ?? [], (n) =>
    t(ARTBOARDS.defaultName, { n }),
  );
  const chosen = boards.filter((b) => !left.has(b.pageId));
  const patch = (change: Partial<BoardExport>) => setHow({ ...how, ...change });
  const clashes = boardClashes(paged, chosen, how);
  const why =
    boards.length > 0 && chosen.length === 0
      ? t(M.none)
      : clashes.length > 0
        ? t(M.clash, { names: clashes.join(", ") })
        : step.at === "choose"
          ? step.problem
          : undefined;
  const blocked =
    chosen.length === 0 || clashes.length > 0 || step.at !== "choose";

  const write = (made: AssetExportResult) => {
    deliverAssets(
      made.files,
      { zipped: true, archiveName: archiveName(paged) },
      downloadBytes,
    );
    onClose();
  };
  const run = () => {
    setStep({ at: "busy" });
    void makeBoardFiles(paged, chosen, how).then(
      (made) => {
        if (made.problems.length > 0)
          setStep({
            at: "choose",
            problem: made.problems.map(problemLine).join(" "),
          });
        else if (made.svgLosses.length > 0) setStep({ at: "losses", made });
        else write(made);
      },
      (error: unknown) => setStep({ at: "choose", problem: String(error) }),
    );
  };

  if (step.at === "losses")
    return (
      <ModalDialog
        onClose={onClose}
        data-export-artboards="losses"
        style={dialogStyle}
      >
        <ModalDialogTitle style={titleStyle}>{t(M.lossTitle)}</ModalDialogTitle>
        <ul data-export-losses style={listStyle}>
          {step.made.svgLosses.map(({ fileName, losses }) => (
            <li key={fileName}>
              <strong>{fileName}</strong>
              <ul style={{ paddingLeft: space[4] }}>
                {losses.map((loss) => (
                  <li key={loss.code}>{svgLossText(loss)}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <p style={noteStyle}>{t(M.lossNote)}</p>
        <div style={buttonsStyle}>
          <button
            type="button"
            className="pg-outline-button"
            data-export-back
            onClick={() => setStep({ at: "choose" })}
          >
            {t(M.back)}
          </button>
          <button
            type="button"
            className="pg-outline-button pg-primary-button"
            data-export-anyway
            onClick={() => write(step.made)}
          >
            {t(M.anyway)}
          </button>
        </div>
      </ModalDialog>
    );

  const first = chosen[0];
  return (
    <ModalDialog
      onClose={onClose}
      data-export-artboards={step.at}
      style={dialogStyle}
    >
      <ModalDialogTitle style={titleStyle}>{t(M.title)}</ModalDialogTitle>
      <fieldset style={fieldsetStyle} data-export-boards>
        <legend className="pg-panel-heading">{t(M.boards)}</legend>
        {boards.length > 1 ? (
          <Checkbox
            checked={left.size === 0}
            onChange={(on) =>
              setLeft(new Set(on ? [] : boards.map((b) => b.pageId)))
            }
            label={t(M.all)}
            inputProps={{ "data-export-all": "" } as never}
          />
        ) : null}
        {boards.map((b) => (
          <Checkbox
            key={b.pageId}
            checked={!left.has(b.pageId)}
            onChange={(on) => {
              const next = new Set(left);
              if (on) next.delete(b.pageId);
              else next.add(b.pageId);
              setLeft(next);
            }}
            label={`${b.name} · ${formatLengthPair(b.w, b.h, unit)}`}
            inputProps={{ "data-export-board": b.pageId } as never}
          />
        ))}
      </fieldset>
      <div className="pg-field">
        <span className="pg-field-name">{t(M.format)}</span>
        <Segments label={t(M.format)}>
          {FORMATS.map((format) => (
            <Segment
              key={format}
              data-export-format={format}
              pressed={how.format === format}
              onClick={() => patch({ format })}
            >
              {format.toUpperCase()}
            </Segment>
          ))}
        </Segments>
      </div>
      {how.format === "png" ? (
        <>
          <label className="pg-field">
            <span className="pg-field-name">{t(M.scale)}</span>
            <KitSelect
              data-export-scale
              value={String(how.scale)}
              onChange={(e) => patch({ scale: Number(e.target.value) })}
            >
              {SCALE_PRESETS.map((scale) => (
                <option key={scale} value={String(scale)}>
                  {first && chosen.length === 1
                    ? t(M.scaleOption, {
                        scale: formatScale(scale),
                        width: Math.round(first.w * scale),
                        height: Math.round(first.h * scale),
                      })
                    : t(M.scaleOnly, { scale: formatScale(scale) })}
                </option>
              ))}
            </KitSelect>
          </label>
          <Checkbox
            checked={how.transparent}
            onChange={(transparent) => patch({ transparent })}
            label={t(M.transparent)}
            inputProps={{ "data-export-transparent": "" } as never}
          />
        </>
      ) : null}
      {how.format === "svg" ? (
        <>
          <label className="pg-field">
            <span className="pg-field-name">{t(M.text)}</span>
            <KitSelect
              data-export-text
              value={how.svgText}
              onChange={(e) =>
                patch({ svgText: e.target.value as BoardExport["svgText"] })
              }
            >
              <option value="outlines">{t(M.textOutlines)}</option>
              <option value="text">{t(M.textText)}</option>
            </KitSelect>
          </label>
          <p style={noteStyle} data-export-text-note>
            {t(how.svgText === "outlines" ? M.outlinesNote : M.textNote)}
          </p>
        </>
      ) : null}
      {how.format === "pdf" && boards.length > 1 ? (
        <label className="pg-field">
          <span className="pg-field-name">{t(M.files)}</span>
          <KitSelect
            data-export-together
            value={how.together ? "together" : "apart"}
            onChange={(e) => patch({ together: e.target.value === "together" })}
          >
            <option value="together">{t(M.together)}</option>
            <option value="apart">{t(M.apart)}</option>
          </KitSelect>
        </label>
      ) : null}
      {why ? (
        <p
          role="alert"
          data-export-why
          style={{ ...noteStyle, color: color.fg }}
        >
          {why}
        </p>
      ) : null}
      <div style={buttonsStyle}>
        <button
          type="button"
          className="pg-outline-button"
          data-export-cancel
          onClick={onClose}
        >
          {t(M.cancel)}
        </button>
        <button
          type="button"
          className="pg-outline-button pg-primary-button"
          data-export-run
          aria-disabled={blocked}
          aria-busy={step.at === "busy"}
          onClick={() => {
            if (!blocked) run();
          }}
        >
          {t(M.export)}
        </button>
      </div>
    </ModalDialog>
  );
}

const dialogStyle = {
  width: 400,
  maxHeight: "80vh",
  overflow: "auto",
  padding: space[4],
} as const;
const titleStyle = { fontWeight: 600, marginBottom: space[3] } as const;
const fieldsetStyle = {
  border: 0,
  padding: 0,
  margin: `0 0 ${space[3]}`,
  display: "flex",
  flexDirection: "column",
  gap: space[1],
} as const;
const listStyle = { maxHeight: 240, overflow: "auto" } as const;
const noteStyle = { color: color.mutedFg, margin: `${space[1]} 0` } as const;
const buttonsStyle = {
  display: "flex",
  justifyContent: "flex-end",
  gap: space[2],
  marginTop: space[4],
} as const;
