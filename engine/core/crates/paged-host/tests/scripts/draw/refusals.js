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

// Every command with nothing named, with an object that is not there, and with
// one of a kind most cannot use; what a call must say is made up from its type.

const line2 = [
  [120, 120],
  [180, 120],
];
const SAMPLES = {
  point: () => line2[0],
  bool: () => false,
  color: () => "Color/Black",
  text: () => "none",
  ref: () => "none",
  enum: (type) => type.members[0],
  list: ({ of }) => (of.kind === "point" ? line2 : [sample(of), sample(of)]),
  struct: ({ fields }) =>
    Object.fromEntries(
      Object.entries(fields)
        .filter(([, f]) => !f.optional && f.default === undefined)
        .map(([name, f]) => [name, sample(f)]),
    ),
};
const sample = (type) => (SAMPLES[type.kind] ?? (() => 10))(type);
const commands = JSON.parse(await paged.commands("media.paged.draw"));
for (const { id, args } of commands.sort((a, b) => (a.id < b.id ? -1 : 1))) {
  const name = id.split(".").pop();
  const text = paged.insertTextFrame(pid, [100, 100, 150, 300]);
  const left = Object.keys(args.fields).filter(
    (f) => args.fields[f].default === "" && f !== "page",
  );
  const calls = [sample(args)];
  if (left.length > 0)
    calls.push({
      ...calls[0],
      ...Object.fromEntries(left.map((f) => [f, "none"])),
    });
  if (args.fields.targets)
    for (const target of ["polygon:none", text])
      calls.push({ ...calls[0], targets: [target] });
  for (const call of calls) say(name, await no(name, call));
}
