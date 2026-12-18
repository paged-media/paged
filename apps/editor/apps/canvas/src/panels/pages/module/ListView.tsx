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

// Pages → List (Direct Layout 18.18): the page map as rows, by section.
// The title goes to the page; the checkbox picks it. The eye marks the
// page in view and moves when the canvas scrolls; the selection does not.
// The verbs below the rows act on the page they name ("Actions on page 8"):
// the last page picked, else the page in view. A refused verb says why in
// the engine's words and leaves the selection as it was. Delete opens the
// Remove-pages confirmation (DG-2's), never a second one; in a one-page
// document it is unavailable, as Layout ▸ Delete pages… is.
//
// Each row can start a numbering section on its page (Direct Layout
// 18.15): the form opens under the row, so the physical page is explicit.

import { useState } from "react";

import { StatusLine } from "@paged-media/panel-kit";
import {
  Icon,
  pickPage,
  setPageSelection,
  useCanvasClient,
  useEditorScope,
  useRegistries,
} from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";
import { KitCheckbox } from "@paged-media/ui";

import { PAGED_INSERT_NEW_PAGE } from "../../../commands/insert/ids";
import {
  DELETE_PAGES,
  DeletePagesDialog,
  pinPages,
  type PagesPin,
} from "../delete-pages-dialog";
import { useHighlightedMaster } from "./master-highlight";
import { M } from "./messages";
import type { MapPage } from "./page-map";
import { duplicatePage, movePageBy, type VerbOutcome } from "./page-verbs";
import { SectionForm } from "./SectionForm";
import { groupBySection, sectionTitle } from "./sections";
import * as s from "./styles";
import type { PagesModuleState } from "./use-pages-module";

export function ListView({ state }: { state: PagesModuleState }) {
  const strings = useStrings();
  const client = useCanvasClient();
  const scope = useEditorScope();
  const { commands } = useRegistries();
  const { map, picked, viewed, target, order } = state;
  const highlighted = useHighlightedMaster();
  const [refusal, setRefusal] = useState<string | null>(null);
  const [sectionAt, setSectionAt] = useState<string | null>(null);
  const [pin, setPin] = useState<PagesPin | null>(null);
  const onePage = map.pages.length <= 1;

  const units = map.pages.map((p) => ({
    id: p.id,
    pages: [p],
    folios: p.folio,
    positions: String(p.position),
    section: p.section,
    items: null,
  }));

  const answer = (done: VerbOutcome, words: string) => {
    if (!done.ok) {
      setRefusal(strings.t(words, { reason: done.refusal }));
      return;
    }
    setRefusal(null);
    if (done.created.length > 0)
      setPageSelection(scope, done.created, done.order);
  };

  const row = (page: MapPage) => {
    const isViewed = viewed?.id === page.id;
    const isPicked = picked.includes(page.id);
    const master = page.masterId ? map.master.get(page.masterId) : undefined;
    const title = state.titleOf(page);
    const startsSection = map.sections.some(
      (sec) => sec.id !== null && sec.start === page.position - 1,
    );
    return (
      <div key={page.id}>
        <div
          data-page-row={page.id}
          data-viewed={isViewed || undefined}
          data-selected={isPicked || undefined}
          data-master-use={
            highlighted !== null && page.masterId === highlighted
              ? ""
              : undefined
          }
          style={s.row(isPicked)}
        >
          <KitCheckbox
            data-page-check={page.id}
            checked={isPicked}
            aria-label={strings.t(M.selectPage, { folio: page.folio })}
            onChange={() => pickPage(scope, page.id, "toggle", order)}
          />
          <button
            type="button"
            data-page-go={page.id}
            aria-label={strings.t(M.goToPage, { folio: page.folio })}
            onClick={() => state.camera.fit([page.id], "fitPage")}
            style={s.rowTitle}
          >
            <span className="pg-value">{page.folio}</span>
            {title ? ` · ${title}` : ""}
          </button>
          <span style={s.rowTrail}>
            {isViewed ? (
              <span data-viewing-mark title={strings.t(M.viewing)}>
                <Icon name="ui-eye" size={12} />
              </span>
            ) : null}
            {isPicked ? (
              <span data-selected-mark>{strings.t(M.selected)}</span>
            ) : master ? (
              <span data-page-master={master.id}>
                {master.prefix || master.name}
              </span>
            ) : null}
          </span>
          <button
            type="button"
            data-start-section={page.id}
            aria-label={strings.t(
              startsSection ? M.editSection : M.startSection,
              {
                folio: page.folio,
              },
            )}
            aria-expanded={sectionAt === page.id}
            onClick={() => setSectionAt(sectionAt === page.id ? null : page.id)}
            style={s.iconButton}
          >
            <Icon name="ui-list-ordered" size={12} />
          </button>
        </div>
        {sectionAt === page.id ? (
          <SectionForm
            map={map}
            page={page}
            onClose={() => setSectionAt(null)}
          />
        ) : null}
      </div>
    );
  };

  const t = target;
  const move = (delta: -1 | 1) => {
    if (!t) return;
    const running = movePageBy(client, t.id, order, delta);
    if (!running) {
      setRefusal(
        strings.t(delta < 0 ? M.firstAlready : M.lastAlready, {
          folio: t.folio,
        }),
      );
      return;
    }
    void running.then((done) => answer(done, M.refusedMove));
  };
  const duplicate = () => {
    if (!t) return;
    void duplicatePage(client, t.id).then((done) =>
      answer(done, M.refusedDuplicate),
    );
  };
  const atStart = t ? t.position === 1 : true;
  const atEnd = t ? t.position === map.pages.length : true;
  const toDelete = picked.length > 0 ? picked : t ? [t.id] : [];

  return (
    <div data-pages-list-view style={s.viewColumn}>
      <div data-pages-list style={s.scroller}>
        {groupBySection(units).map(({ section, spreads }) => (
          <section key={section} data-page-section={section} style={s.section}>
            {map.sections.length > 1 || map.sections[0]?.id ? (
              <h4 style={s.heading}>{sectionTitle(strings, map, section)}</h4>
            ) : null}
            {spreads.map((u) => row(u.pages[0]!))}
          </section>
        ))}
      </div>
      {t ? (
        <div data-page-actions={t.id} style={s.footer}>
          <h4 style={{ ...s.heading, margin: 0 }}>
            {strings.t(M.actionsOn, { folio: t.folio })}
          </h4>
          <span className="pg-value" style={s.note}>
            {strings.t(M.insertAfterTarget, { folio: t.folio })}
          </span>
          <div
            style={s.footerButtons}
            role="toolbar"
            aria-label={strings.t(M.actionsOn, { folio: t.folio })}
          >
            <button
              type="button"
              data-page-verb="insert"
              aria-label={strings.t(M.insertAfterPage, { folio: t.folio })}
              onClick={() => void commands.invoke(PAGED_INSERT_NEW_PAGE)}
              style={s.iconButton}
            >
              <Icon name="ui-plus" size={14} />
            </button>
            <button
              type="button"
              data-page-verb="duplicate"
              aria-label={strings.t(M.duplicatePage, { folio: t.folio })}
              onClick={duplicate}
              style={s.iconButton}
            >
              <Icon name="ui-copy" size={14} />
            </button>
            <button
              type="button"
              data-page-verb="earlier"
              disabled={atStart}
              aria-label={strings.t(M.moveEarlier, { folio: t.folio })}
              title={
                atStart
                  ? strings.t(M.firstAlready, { folio: t.folio })
                  : undefined
              }
              onClick={() => move(-1)}
              style={s.iconButton}
            >
              <Icon name="ui-arrow-up" size={14} />
            </button>
            <button
              type="button"
              data-page-verb="later"
              disabled={atEnd}
              aria-label={strings.t(M.moveLater, { folio: t.folio })}
              title={
                atEnd ? strings.t(M.lastAlready, { folio: t.folio }) : undefined
              }
              onClick={() => move(1)}
              style={s.iconButton}
            >
              <Icon name="ui-arrow-down" size={14} />
            </button>
            <button
              type="button"
              data-page-verb="delete"
              disabled={onePage}
              aria-label={strings.t(M.deletePage, { folio: t.folio })}
              title={onePage ? strings.t(DELETE_PAGES.keepOne) : undefined}
              onClick={() => setPin(pinPages(toDelete, order))}
              style={s.iconButton}
            >
              <Icon name="ui-trash" size={14} />
            </button>
          </div>
          {onePage ? (
            <p data-delete-unavailable style={s.note}>
              {strings.t(DELETE_PAGES.keepOne)}
            </p>
          ) : null}
          {refusal ? (
            <div data-page-refusal role="alert">
              <StatusLine tone="error">{refusal}</StatusLine>
            </div>
          ) : null}
          <div style={s.footerButtons}>
            <span style={{ flex: 1 }} />
            <button
              type="button"
              data-page-goto={t.id}
              onClick={() => state.camera.fit([t.id], "fitPage")}
              style={s.secondaryButton}
            >
              {strings.t(M.goTo, { folio: t.folio })}
            </button>
            <button
              type="button"
              data-page-duplicate={t.id}
              onClick={duplicate}
              style={s.primaryButton}
            >
              {strings.t(M.duplicatePage, { folio: t.folio })}
            </button>
          </div>
        </div>
      ) : null}
      {pin ? (
        <DeletePagesDialog pin={pin} onClose={() => setPin(null)} />
      ) : null}
    </div>
  );
}
