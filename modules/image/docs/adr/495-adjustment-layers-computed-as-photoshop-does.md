# ADR 495 — Color Balance, Selective Color, Gradient Map and a tinted Black & White are Photoshop's

- **Status:** Accepted 2026-12-24. Amends [ADR 478](478-psd-write-depth.md) (which adjustments an import
  draws) and engine ADR 1037 (what these operations compute).
- **Scope:** `paged-kernels` (`adjust.color_balance`, `adjust.selective_color`, `adjust.gradient_map`),
  `paged-image-adjust`, `paged-model`'s `RasterOp::BlackWhite`, `paged-psd`'s `layer_pixels.rs`,
  `image-js/src/psd_vector_mask.rs`.

## Context

A PSD whose adjustment the stack did not draw as Photoshop does opened as one layer, the merged composite.
That was right, and it cost the person every layer. The distances were 109 levels for Color Balance, 50 for
Gradient Map and 47 for Selective Color. A tinted Black & White and a group with a vector mask were not
modelled at all.

## Decision

The formulas are fitted to Photoshop 27.10's recorded answers (`image-conformance/fixtures/photoshop`), and
the kernels compute them, on the GPU and in the CPU twins. There is one Color Balance in paged, so the
picture adjustments, the layers and a saved document use it too.

1. **Color Balance** (Preserve Luminosity on) is one curve per channel. The shadows set a black point,
   `(max(shadows) - shadow) / 255`, the highlights a white point, `1 - (highlight - min(highlights)) / 255`,
   and the midtones a power, `2^(((max + min of the midtones) / 2 - midtone) / 100)`.
2. **Selective Color** weighs all nine ranges on the source colour and adds their changes, in one pass. It ran
   the ranges one after the other, each on the last one's result.
3. **Gradient Map** reads 0.3/0.59/0.11 as its luma and draws a cubic through the stops, held between each
   pair of colours. Two stops make half a straight line and half a smoothstep. A duotone keeps Rec. 709 and
   its straight line, because Office and CSS define it so.
4. **A tint** moves the tint's colour to the grey's luminosity, as the Color blend mode does. It is a field
   of the Black & White operation (`tintColor`), in the layer's Properties, and saved to a PSD.
5. **A group's vector mask** is drawn into the group's mask, as a layer's is when it has a feather. The stack
   holds no paths for a group, so a layered export writes pixels there.

| Case | Largest distance, 8-bit levels | 99 % within |
| --- | --- | --- |
| Color Balance, all three tones | 3.3 | 1.5 |
| Selective Color, relative and absolute | 2.1 | 1.3 |
| Gradient Map, two and three stops | 1.8 | 1.1 |
| Black & White with a tint | 6.1, near white | 2.2 |
| Group with a vector mask | 0 | 0 |

## Consequences

- A document that already uses Color Balance, Selective Color or Gradient Map looks different after this
  change: it looks as it would in Photoshop.
- Still opened as one layer, by name: Brightness/Contrast, Vibrance and Photo Filter; a Color Balance
  without Preserve Luminosity; a Gradient Map with uneven stops, moved midpoints, transparency, another
  smoothness or another interpolation than Classic. One recorded setting each does not determine them.
