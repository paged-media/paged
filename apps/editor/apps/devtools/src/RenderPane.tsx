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

interface Props {
  /** The page as a PNG object URL, or why it did not render; null while
   *  nothing is rendered yet. */
  picture: { ok: true; value: string } | { ok: false; error: string } | null;
  pageIndex: number;
}

export function RenderPane(props: Props) {
  const { picture } = props;
  return (
    <div className="render-pane">
      {picture && !picture.ok ? (
        <div className="error">{picture.error}</div>
      ) : picture ? (
        <img src={picture.value} alt={`Page ${props.pageIndex + 1}`} />
      ) : (
        <div className="empty">Rendering…</div>
      )}
    </div>
  );
}
