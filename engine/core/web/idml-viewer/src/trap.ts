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

/**
 * Did `err` come out of a trapped wasm instance? A Rust panic (the engine
 * aborts on one), an out-of-bounds access or an exhausted stack reaches
 * JavaScript as a `WebAssembly.RuntimeError`. The call was abandoned half
 * way, its borrows never released, so nothing may call the instance again.
 *
 * An ordinary `Error` of the glue (a refused argument) is not a trap: the
 * engine never ran, and only that call fails.
 */
export function isEngineTrap(err: unknown): boolean {
  if (
    typeof WebAssembly !== "undefined" &&
    err instanceof WebAssembly.RuntimeError
  ) {
    return true;
  }
  // One that crossed a realm keeps its name.
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { name?: unknown }).name === "RuntimeError"
  );
}
