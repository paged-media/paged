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

import { useEffect } from "react";
import { useCanvasClient } from "../../state/canvas-client-context";
import { setMutationReportSink } from "../../state/mutate-reported";
import { useOperationFeedback } from "../../state/operation-feedback";
import { useRegistries } from "../../state/registries-context";

/** Editor ADR "Operation feedback" — wires the one toast channel to this
 *  editor: a write nobody waits for reports its refusal there, and a
 *  remedy runs as one of this editor's commands. */
export function useFeedbackWiring(): void {
  const client = useCanvasClient();
  const feedback = useOperationFeedback();
  const registries = useRegistries();
  // A write nobody waits for says its refusal here (state/mutate-reported).
  useEffect(() => {
    setMutationReportSink(client, (report) => feedback.report(report));
    return () => setMutationReportSink(client, null);
  }, [client, feedback]);
  // A remedy is a command of this editor.
  useEffect(() => {
    feedback.setCommandRunner((id, args) => {
      void registries.commands.invoke(id, args);
    });
  }, [feedback, registries]);
}
