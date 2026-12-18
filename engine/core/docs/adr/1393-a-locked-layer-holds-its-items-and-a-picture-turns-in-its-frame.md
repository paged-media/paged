# ADR 1393 — A locked layer holds its items; a picture turns in its frame; X-Ray reads a picture's pixels and a master's hold

- **Status:** Accepted 2026-12-18.
- **Scope:** protocol v92 (with ADR 1392). `paged-mutate` (`apply/lock.rs`: the layer's hold;
  `OperationError::LayerLocked`; `apply/layer_ops.rs`: removing a layer;
  `PropertyPath::ImageContentRotationAngle` and `apply/set_property/image.rs`), `paged-model`
  (`Layer::locked`'s documentation), `paged-canvas` (`page_item_entries.rs`: the angle read;
  `explain.rs`: `LinkFacts.pixel_size`, `LockReason::Master`; `model/resources.rs`: a
  picture's pixels, a master's too; `model.rs`: the wire error),
  `paged-introspect` (the catalog row `imageContentRotationAngle`). Builds on the item lock
  (C-77, `apply/lock.rs`), X-Ray ([ADR 1309](1309-an-item-explains-itself-from-the-model.md),
  amended here) and protocol 91 ([ADR 1389](1389-protocol-91-revisions-provenance-and-dry-run-reads.md)).
  The editor's side is Direct Layout 11.33, 11.18 and 11.22.

## Context

A layer's lock held only the pointer: a click did not pick an item on a locked layer, but a
move typed into a field, a script or a plugin moved it, and a second editor open on the same
document said nothing, because nothing had been refused. An item's own lock (C-77) already
refused exactly the writes that move, reshape, restack or remove it; a layer's lock is the same
promise made for everything on the layer.

A picture placed in a frame turns with its own transform (`imageContentTransform`), which the
editor could only write whole: the rotation gesture turned it about the frame's centre, but a
typed angle had no path to go to, and composing the matrix in the editor would have been a
second implementation of the decomposition the engine already does for the frame's own
`frameRotationAngle`.

The inspector shows what the engine knows about a picture's source (X-Ray's `LinkFacts`:
effective and actual resolution, colour space) but not its size in pixels, and an item that
belongs to a master is locked on a document page by being on the master, which X-Ray did not
say.

## Decision

**A locked layer holds the items on it.** An item whose layer, or a layer that layer sits in,
is locked refuses exactly what its own lock refuses: a move, resize, rotation, scale, reshape,
restack or removal, with `OperationError::LayerLocked { node, layer, action }` (the layer's
name, else its id). Content pasted into a frame and the members of a group follow the frame's
or the group's layer. What acts on the layer itself still applies: its name and flags (unlocking
it among them), its place in the stack, an item's move to another layer (`itemLayer`), and
`RemoveLayer`, which removes everything on the layer: it applies its batch of removals with the
layer exempt (`with_layer_exempt`, a scoped guard), so the removal and its undo stay one step.
The item's attributes (fill, stroke, effects, text) change as on an item locked by itself.

On the wire a layer refusal is `WorkerError::Locked`, as an item's is, with the layer named in
its `action`; X-Ray's lock reasons already say `layer` with the layer's name, which is what the
editor's refusal reads (`lockRefusalOf`), so a host learns whose lock it is without a new kind.

**A picture turns about its frame's centre: `imageContentRotationAngle`.** A new property path
on rectangles, ovals and polygons, in degrees, read as the angle of the picture's own
transform (the same `decompose_angle` the frame's angle reads) and written by turning that
transform about the centre of the frame's box, in the frame's inner space, by the difference
from the current angle: the picture keeps its scale and its mirror, and the point under the
frame's centre stays where it is. The frame's own transform and box do not change. Its undo
writes back the exact previous transform. A picture with no transform of its own (one that
fills its frame) has nothing to turn and is refused (`InvalidValue`); the write is a move of
the content, so a locked frame refuses it (`moves_geometry`), and it is gated like the content
transform (`image.crop` in a template policy). The turn is about the frame's centre, as the
rotate-content gesture's is; a chosen reference point is the editor's to add once it has one.

**X-Ray reads a picture's size in pixels and a master's hold.** `LinkFacts.pixelSize`
(`[width, height]`) is the picture's size in pixels from its cached original or its embedded
bytes, absent when the engine has never decoded it. `LockReason::Master { id, name }` says an
item belongs to a master spread: on a document page it is not selectable and is edited on its
master, which the reason names, so the inspector can say "inherited from the master" and offer
the route to the master where the session allows it. Both are additive in the reply (optional
field, new reason kind).

**Protocol 92.** The new path is one an older worker cannot apply. It rides the bump to 92
that the package plan made ([ADR 1392](1392-a-package-is-the-engines-plan.md)), unreleased
when this landed, and so do the X-Ray additions.

## Consequences

- A layer lock is enforced on every surface (editor fields, scripts, plugins, the CLI), as an
  item lock is; a caller that used to move items on a locked layer now gets the refusal.
  Pinned by `paged-mutate`'s `tests/it/layer_lock.rs` (moves, restacking and removal refused
  with nothing changed; attributes and a move to another layer apply; pasted-in content and
  groups follow their layer; unlocking lets the same move through; removing a locked layer
  takes everything on it and undoes exactly) and the renamed C-35 test
  `a_locked_layer_still_takes_layer_writes`.
- `imageContentRotationAngle` is pinned by `paged-mutate`'s `tests/it/content_rotation.rs`
  (a mirrored picture keeps its mirror and scale; idempotent; exact undo; refused without a
  transform, in a locked frame, and on a text frame) and `paged-canvas`'s
  `tests/it/source_facts.rs` (the point under the frame's centre stays; the frame does not
  move), with the property sweep's read and write parity.
- `source_facts.rs` also pins the pixel size of an embedded picture and the master reason of
  a master's item.
- Amends [ADR 1309](1309-an-item-explains-itself-from-the-model.md): the lock reasons gain
  `master`, the link facts `pixelSize`.
