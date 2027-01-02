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

// The questions of an application's own files (state/kind-save-questions.ts,
// editor ADR 1266): the file's name and format, where the browser cannot ask
// for a place itself, what a format would leave out, and what a new document
// is to be (KindNewQuestion.tsx).

import { useId, useState, useSyncExternalStore } from "react";
import type { NewDocumentAnswers } from "@paged-media/plugin-api";
import { defineMessages, useStrings } from "@paged-media/strings";
import { KitSelect } from "@paged-media/ui";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { useEditorScope } from "../../state/editor-scope";
import {
  kindQuestions,
  type KindDestination,
  type LossAnswer,
  type LossRequest,
  type NameRequest,
} from "../../state/kind-save-questions";
import { KindNewQuestion } from "./KindNewQuestion";
import {
  columnStyle,
  defStyle,
  factsStyle,
  fieldStyle,
  noteStyle,
  termStyle,
} from "./styles";

const M = defineMessages("shell.kindSave", {
  saveAs: "Save as",
  saveCopy: "Save a copy",
  nameBody:
    "This browser saves files as downloads. Later saves download the file again.",
  copyBody: "The copy is downloaded. The open document keeps its own file.",
  fileName: "File name",
  format: "Format",
  download: "Download",
  cancel: "Cancel",
  lossTitle: "{name} cannot hold everything",
  lossBody:
    "These parts of the document are not in an {format} file. They stay in the open document until you close it.",
  write: "Save without them",
  otherFormat: "Choose another format…",
});

export function KindSaveDialog() {
  const questions = kindQuestions(useEditorScope());
  const pending = useSyncExternalStore(
    questions.subscribe,
    questions.current,
    questions.current,
  );
  if (!pending) return null;
  const { request } = pending;
  if (request.question === "new")
    return (
      <KindNewQuestion
        key={pending.id}
        request={request}
        answer={pending.answer as (a: NewDocumentAnswers | null) => void}
      />
    );
  return request.question === "name" ? (
    <NameQuestion
      key={pending.id}
      request={request}
      answer={pending.answer as (a: KindDestination | null) => void}
    />
  ) : (
    <LossQuestion
      key={pending.id}
      request={request}
      answer={pending.answer as (a: LossAnswer) => void}
    />
  );
}

function NameQuestion({
  request,
  answer,
}: {
  request: NameRequest;
  answer: (a: KindDestination | null) => void;
}) {
  const { t } = useStrings();
  const id = useId();
  const [name, setName] = useState(request.baseName);
  const [formatId, setFormatId] = useState(request.format.id);
  const format =
    request.formats.find((f) => f.id === formatId) ?? request.format;
  const extension = format.extensions[0] ?? "";
  const typed = name.trim() || request.baseName;
  const fileName = typed.toLowerCase().endsWith(extension)
    ? typed
    : `${typed}${extension}`;
  return (
    <Dialog open onOpenChange={(open) => !open && answer(null)}>
      <DialogContent
        data-testid="kind-save-dialog"
        className="max-w-md"
        closeButton={false}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <form
          style={columnStyle}
          onSubmit={(e) => {
            e.preventDefault();
            answer({ format, fileName });
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {t(request.purpose === "copy" ? M.saveCopy : M.saveAs)}
            </DialogTitle>
            <DialogDescription>
              {t(request.purpose === "copy" ? M.copyBody : M.nameBody)}
            </DialogDescription>
          </DialogHeader>
          <dl style={factsStyle}>
            <dt style={termStyle}>
              <label htmlFor={`${id}-name`}>{t(M.fileName)}</label>
            </dt>
            <dd style={{ ...defStyle, display: "flex" }}>
              <input
                id={`${id}-name`}
                data-testid="kind-save-name"
                style={fieldStyle}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </dd>
            {request.formats.length > 1 && (
              <>
                <dt style={termStyle}>
                  <label htmlFor={`${id}-format`}>{t(M.format)}</label>
                </dt>
                <dd style={defStyle}>
                  <KitSelect
                    id={`${id}-format`}
                    data-testid="kind-save-format"
                    value={format.id}
                    onChange={(e) => setFormatId(e.target.value)}
                  >
                    {request.formats.map((f) => (
                      <option key={f.id} value={f.id}>
                        {`${f.label} (${f.extensions[0]})`}
                      </option>
                    ))}
                  </KitSelect>
                </dd>
              </>
            )}
          </dl>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              data-testid="kind-save-cancel"
              onClick={() => answer(null)}
            >
              {t(M.cancel)}
            </Button>
            <Button type="submit" data-testid="kind-save-write">
              {t(M.download)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LossQuestion({
  request,
  answer,
}: {
  request: LossRequest;
  answer: (a: LossAnswer) => void;
}) {
  const { t } = useStrings();
  return (
    <Dialog open onOpenChange={(open) => !open && answer("cancel")}>
      <DialogContent
        data-testid="kind-loss-dialog"
        className="max-w-md"
        closeButton={false}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>
            {t(M.lossTitle, { name: request.fileName })}
          </DialogTitle>
          <DialogDescription>
            {t(M.lossBody, { format: request.format.extensions[0] ?? "" })}
          </DialogDescription>
        </DialogHeader>
        <ul style={{ ...noteStyle, margin: 0, paddingLeft: 18 }}>
          {request.losses.map((loss) => (
            <li key={loss}>{loss}</li>
          ))}
        </ul>
        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            data-testid="kind-loss-cancel"
            onClick={() => answer("cancel")}
          >
            {t(M.cancel)}
          </Button>
          <Button
            type="button"
            variant="outline"
            data-testid="kind-loss-other"
            onClick={() => answer("other-format")}
          >
            {t(M.otherFormat)}
          </Button>
          <Button
            type="button"
            data-testid="kind-loss-write"
            onClick={() => answer("write")}
          >
            {t(M.write)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
