# ADR 495 — Adjustment layers are computed as Photoshop does

- **Status:** Accepted 2026-12-24, amended 2026-12-25 (Brightness/Contrast and Photo Filter). Amends [ADR 478](478-psd-write-depth.md) (which adjustments an import
  draws) and engine ADR 1037 (what these operations compute).
- **Scope:** `paged-kernels` (`adjust.color_balance`, `adjust.selective_color`, `adjust.gradient_map`),
  `paged-image-adjust`, `paged-model`'s `RasterOp::BlackWhite`, `paged-psd`'s `layer_pixels.rs`,
  `image-engine/src/psd_vector_mask.rs`.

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
- Still opened as one layer, by name: Vibrance; a Color Balance
  without Preserve Luminosity; a Gradient Map with uneven stops, moved midpoints, transparency, another
  smoothness or another interpolation than Classic.

## Amendment 2026-12-25 — Brightness/Contrast and Photo Filter

Both were recorded over many settings and are drawn; a PSD with one keeps its layers.

1. **Brightness/Contrast** is a curve that leaves black and white where they are, brightness first. A
   brighter setting `b` is a straight line of slope `m = 2^(b / 110)` up to the middle grey, then a cubic
   to white that arrives with slope `1 / (1 + 12 (m - 1))`, no less than 0.1. Above 100 the rest is applied
   after 100. A darker setting is the inverse of the brighter one. Contrast `c` is `x - 0.0152 c x (0.5 - x)`
   below the middle grey and its mirror image above. It is evaluated as an 8-bit table, as Levels is.
2. **`keepEnds`** on the `brightnessContrast` operation chooses that curve. Without it the operation stays the
   straight line that Office's `a:lum` defines, so Office pictures and stored documents look as before.
   A Brightness/Contrast layer made or edited in the Layers panel has it.
3. **Photo Filter** multiplies the light, in XYZ relative to D50: `1 + density (filter / white - 1)` per
   component. Preserve Luminosity then sets the source's 0.3/0.59/0.11 luminosity as the Color blend mode does.
   It is within 0.7 levels at 16 bits. In an 8-bit document Photoshop rounds the luminosity to a whole
   level first, which leaves up to 6 levels where a saturated colour is clipped (mean 0.5).
   This changes the one Photo Filter kernel, so documents that use it look different from before.

The colour sweep the first formulas were fitted to holds only full-value, fully saturated and neutral
colours. `adjustment-grid` records 16 hues by 32 values by 32 saturations, and
`adjustment_grid_photoshop.rs` holds the operations to it.

**Vibrance is not drawn.** Its saturation half is a mix with the ProPhoto luminance in linear light, exact
to 0.4 levels. Its vibrance half has a closed form at full value only; on mid-tones Photoshop moves the
largest and the smallest channel by rules that depend on value and saturation together. A formula fitted
to the sweep would be wrong for most of a photograph.
