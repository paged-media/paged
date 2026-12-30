# 1546: A masked item is deleted with its mask

- Status: Accepted 2026-12-30
- Extends: the opacity masks of C-28; follows the deletion of a container with its content (C-76)

## Context

Deleting an item that carries an opacity mask was refused: "the item carries an opacity mask — release
it before removing". A deletion would have left the mask's artwork in no z-order, where nobody sees or
reaches it. The refusal reached every selection with such an item in it, a group of placed PDF artwork
among them, and a caller that deletes what it has just placed: the PDF module puts a page in again with
its text as outlines when the document has no such font, and with a mask on the page it could not, so the
text stayed live in a font the document does not have.

## Decision

`RemoveNode` of a masked item is the batch the caller could have sent: the mask is released, its artwork
is removed, then the item. The undo is that batch's: both items return and the one masks the other again.
The deletion of a layer already did the same.

Deleting the artwork of a mask by itself is still refused.

## Consequences

- `deleteFrame` and `deleteItems` take a masked item, alone or in a group, in one undo step.

## Evidence

- `paged-mutate/tests/it/item_snippet.rs` (`a_masked_named_item_pastes_with_its_mask_and_name…`): the
  mask leaves with its item, and the undo gives the document that was there.
- `modules/publish/packages/pdf-bundle/test/headless/place-vectors.spec.ts`: a page with an opacity mask
  and text in a missing font.
