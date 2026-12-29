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
// The PDF settings of the output job (the brief's 21.04): its options with
// the presets, the export's own check and the file's preview. One body,
// shown by the Export PDF dialog and by the Export settings panel.

import type { Strings } from "@paged-media/strings";
import type { ReadinessCheck } from "../../lib/export-readiness";
import { OutputSection } from "./OutputSection";
import { PresetRows } from "./PresetRows";
import { PreviewSection } from "./PreviewSection";
import { ReadinessSection } from "./ReadinessSection";
import type { PdfJobForm } from "./use-pdf-job-form";

export function PdfJobSettings({
  strings,
  job,
  exporting,
  onFix,
}: {
  strings: Strings;
  job: PdfJobForm;
  exporting: boolean;
  /** Open the panel that makes a fix. */
  onFix: (check: ReadinessCheck) => void;
}) {
  return (
    <>
      <OutputSection
        strings={strings}
        form={job.form}
        set={job.set}
        exporting={exporting}
        pageCount={job.doc.pageCount}
        print={job.doc.print}
        profiles={job.profiles}
        presetRows={
          <PresetRows
            strings={strings}
            presets={job.presets}
            presetId={job.presetId}
            naming={job.naming}
            exporting={exporting}
            onApply={job.applyPreset}
            onName={job.setNaming}
            onSave={job.savePreset}
            onOpenProfile={() => void job.openProfile()}
            onSaveProfile={job.saveProfile}
            problem={job.profileProblem}
          />
        }
      />
      <ReadinessSection
        strings={strings}
        checks={job.checks}
        blockers={job.blockers}
        warnings={job.warnings}
        onFix={onFix}
      />
      <PreviewSection strings={strings} facts={job.facts} />
    </>
  );
}
