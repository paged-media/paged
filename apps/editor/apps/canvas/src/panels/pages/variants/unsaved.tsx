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

// Layout variants of a publication that is in no library yet (Direct
// Layout 18.10): why a variant needs it there, and one action that saves
// it and makes the variant, its destination and names seen before anything
// is saved.

import { useId, useState } from "react";

import { CockpitBtn, documentNameOf, usePaged } from "@paged-media/shell";
import { FieldInput } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";
import { Icon } from "@paged-media/ui";

import { saveAndCreateVariant } from "../../../variants/variants";
import { M } from "./messages";
import { FIELD, MUTED } from "./parts";

export function Unsaved({ canSave }: { canSave: boolean }) {
  const strings = useStrings();
  const [asking, setAsking] = useState(false);
  return (
    <div data-variants-unsaved="" className="flex flex-col gap-2 px-3.5 pb-3">
      <p className="m-0 text-[12px]" style={MUTED}>
        {strings.t(canSave ? M.unsaved : M.noLibrary)}
      </p>
      {canSave &&
        (asking ? (
          <SaveForm onCancel={() => setAsking(false)} />
        ) : (
          <CockpitBtn
            sm
            primary
            testId="variants-save-and-create"
            onClick={() => setAsking(true)}
          >
            {strings.t(M.saveAndCreate)}
          </CockpitBtn>
        ))}
    </div>
  );
}

function SaveForm({ onCancel }: { onCancel: () => void }) {
  const strings = useStrings();
  const paged = usePaged();
  const id = useId();
  const [publication, setPublication] = useState(() =>
    documentNameOf(paged.scope, strings),
  );
  const [variant, setVariant] = useState("");
  const [saving, setSaving] = useState(false);
  const ready = publication.trim() !== "" && variant.trim() !== "" && !saving;
  return (
    <form
      data-variants-save-form=""
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        setSaving(true);
        void saveAndCreateVariant(
          paged,
          publication.trim(),
          variant.trim(),
        ).finally(() => setSaving(false));
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || saving) return;
        e.stopPropagation();
        onCancel();
      }}
    >
      <div className="flex items-start gap-2 text-[12px]">
        <Icon name="ui-drive" size={16} />
        <div data-variants-destination="" className="min-w-0">
          <div>
            {strings.t(M.destination)} · {strings.t(M.library)}
          </div>
          <div className="text-[11px]" style={MUTED}>
            {strings.t(M.libraryHint)}
          </div>
        </div>
      </div>
      <label className="flex flex-col gap-1 text-[11.5px]" htmlFor={`${id}p`}>
        {strings.t(M.publication)}
        <FieldInput
          id={`${id}p`}
          data-variants-publication=""
          className={FIELD}
          value={publication}
          maxLength={120}
          onChange={(e) => setPublication(e.currentTarget.value)}
        />
      </label>
      <label className="flex flex-col gap-1 text-[11.5px]" htmlFor={`${id}v`}>
        {strings.t(M.variant)}
        <FieldInput
          id={`${id}v`}
          autoFocus
          data-variant-name=""
          className={FIELD}
          placeholder={strings.t(M.placeholder)}
          value={variant}
          maxLength={60}
          onChange={(e) => setVariant(e.currentTarget.value)}
        />
      </label>
      <div className="flex justify-end gap-2">
        <CockpitBtn sm disabled={saving} onClick={onCancel}>
          {strings.t(M.cancel)}
        </CockpitBtn>
        <CockpitBtn
          sm
          primary
          submit
          testId="variants-save-go"
          disabled={!ready}
        >
          {strings.t(saving ? M.saving : M.saveAndCreateGo)}
        </CockpitBtn>
      </div>
    </form>
  );
}
