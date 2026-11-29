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

// ------------------------------------------------------------------
// W0.3 — ItemTransform decomposition (gap 6/16)
// ------------------------------------------------------------------

/// W0.3 — the rotation / scale / flip / translation that compose an
/// IDML `ItemTransform` `[a, b, c, d, tx, ty]`. The matrix maps a
/// point `(x, y)` to `(a·x + c·y + tx, b·x + d·y + ty)`.
///
/// The decomposition is the standard QR-style polar form for the
/// linear 2×2 block `[[a, c], [b, d]]`:
///
/// 1. A negative determinant means the matrix includes a reflection.
///    One reflection has two readings: a mirror across the vertical
///    axis turned by θ (`flip_h`) or a mirror across the horizontal axis
///    turned by θ − 180° (`flip_v`), the same matrix. It reads as the
///    one that needs the smaller turn, `flip_h` on a tie (|θ| = 90°), so
///    an unturned item flipped vertically reads `flip_v` at 0°, not
///    `flip_h` at 180° (ADR 192). Both flips together are a 180° turn
///    and read as one.
/// 2. `angle_deg` is `atan2(b, a)` of the first basis vector (of the
///    de-reflected matrix), in (−180°, 180°].
/// 3. `scale_x` is `‖(a, b)‖` (always ≥ 0; the sign lives in the
///    flip flags); `scale_y` is the height of the parallelogram
///    (`det / scale_x`), also taken as a magnitude.
/// 4. `shear` is the off-axis skew (`(a·c + b·d) / scale_x²`),
///    captured for round-trip fidelity but NOT exposed as a wire
///    path — a sheared frame's `scale_y`/`angle` are only meaningful
///    once the shear is re-applied on recompose.
///
/// `recompose` is the exact left-inverse for the shear-free, single-
/// flip case (`recompose(decompose(m)) == m`); when both flips are
/// set it normalises to the equivalent 180°-rotation form, which is
/// the same matrix.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TransformDecomp {
    pub translate: [f32; 2],
    pub angle_deg: f32,
    pub scale_x: f32,
    pub scale_y: f32,
    pub shear: f32,
    pub flip_h: bool,
    pub flip_v: bool,
}

/// Decompose an IDML `ItemTransform` into rotation / scale / flip /
/// translation. `None` (no transform) decomposes to the identity.
pub fn decompose_transform(m: Option<[f32; 6]>) -> TransformDecomp {
    let [a, b, c, d, tx, ty] = m.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let det = a * d - b * c;
    // A negative determinant = the matrix mirrors. Fold the whole
    // reflection into the X axis so the polar decomposition below
    // operates on a proper (det ≥ 0) rotation·scale.
    let flip_h = det < 0.0;
    let sign = if flip_h { -1.0 } else { 1.0 };
    // Apply the X reflection up front: (a, b) → (sign·a, sign·b).
    let (a2, b2) = (sign * a, sign * b);
    let scale_x = (a2 * a2 + b2 * b2).sqrt();
    let angle_deg = if scale_x == 0.0 {
        0.0
    } else {
        b2.atan2(a2).to_degrees()
    };
    // The de-reflected determinant is non-negative; scale_y is the
    // parallelogram height. scale_x == 0 is a degenerate matrix; guard
    // the division.
    let det2 = sign * det; // == a2·d - b2·c, always ≥ 0
    let scale_y = if scale_x == 0.0 { 0.0 } else { det2 / scale_x };
    let shear = if scale_x == 0.0 {
        0.0
    } else {
        (a2 * c + b2 * d) / (scale_x * scale_x)
    };
    // The vertical reading of the same reflection: R(θ) = R(θ − 180°)
    // · (−I), so `R(θ) · [[−sx, k·sy], [0, sy]]` is
    // `R(θ − 180°) · [[sx, −k·sy], [0, −sy]]` — the same magnitudes and
    // shear, the turn 180° less, the mirror on Y.
    if flip_h && angle_deg.abs() > 90.0 + 1e-3 {
        let turned = if angle_deg > 0.0 {
            angle_deg - 180.0
        } else {
            angle_deg + 180.0
        };
        return TransformDecomp {
            translate: [tx, ty],
            angle_deg: turned,
            scale_x,
            scale_y,
            shear,
            flip_h: false,
            flip_v: true,
        };
    }
    TransformDecomp {
        translate: [tx, ty],
        angle_deg,
        scale_x,
        scale_y,
        shear,
        flip_h,
        flip_v: false,
    }
}

/// Recompose an `ItemTransform` from a [`TransformDecomp`], preserving
/// the translation. Inverse of [`decompose_transform`] for the
/// shear-free single-flip case. Order:
/// `T · R(angle) · shear · diag(±scale_x, ±scale_y)`.
pub fn recompose_transform(t: &TransformDecomp) -> [f32; 6] {
    let rad = t.angle_deg.to_radians();
    let (sin, cos) = rad.sin_cos();
    let sx = if t.flip_h { -t.scale_x } else { t.scale_x };
    let sy = if t.flip_v { -t.scale_y } else { t.scale_y };
    // First column = R · (sx, 0): the scaled+rotated X basis.
    let a = cos * sx;
    let b = sin * sx;
    // Second column = R · (shear·sx? , sy): fold shear into the Y
    // basis. shear is expressed in pre-rotation X units, so the
    // pre-rotation second column is (shear·? , sy) → we reconstruct
    // it as the rotated (shear-along-X, sy) vector.
    let pre_cx = t.shear * sy;
    let c = cos * pre_cx - sin * sy;
    let d = sin * pre_cx + cos * sy;
    [a, b, c, d, t.translate[0], t.translate[1]]
}

#[cfg(test)]
mod transform_decompose_tests {
    use super::*;

    fn approx(m1: [f32; 6], m2: [f32; 6]) {
        for i in 0..6 {
            assert!(
                (m1[i] - m2[i]).abs() < 1e-3,
                "component {i}: {} vs {}\n{m1:?}\n{m2:?}",
                m1[i],
                m2[i]
            );
        }
    }

    #[test]
    fn identity_round_trips() {
        let d = decompose_transform(None);
        assert!((d.angle_deg).abs() < 1e-4);
        assert!((d.scale_x - 1.0).abs() < 1e-4);
        assert!((d.scale_y - 1.0).abs() < 1e-4);
        assert!(!d.flip_h && !d.flip_v);
        approx(recompose_transform(&d), [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    }

    #[test]
    fn pure_rotation_round_trips() {
        // 30° rotation, translation (10, 20).
        let rad = 30f32.to_radians();
        let (s, c) = rad.sin_cos();
        let m = [c, s, -s, c, 10.0, 20.0];
        let d = decompose_transform(Some(m));
        assert!((d.angle_deg - 30.0).abs() < 1e-2, "angle {}", d.angle_deg);
        assert!((d.scale_x - 1.0).abs() < 1e-3);
        assert!((d.scale_y - 1.0).abs() < 1e-3);
        assert!(!d.flip_h && !d.flip_v);
        assert_eq!(d.translate, [10.0, 20.0]);
        approx(recompose_transform(&d), m);
    }

    #[test]
    fn scale_and_rotation_round_trip() {
        // scale (2, 3) then rotate 45°, translate (5, -7).
        let rad = 45f32.to_radians();
        let (s, c) = rad.sin_cos();
        let (sx, sy) = (2.0f32, 3.0f32);
        let m = [c * sx, s * sx, -s * sy, c * sy, 5.0, -7.0];
        let d = decompose_transform(Some(m));
        assert!((d.angle_deg - 45.0).abs() < 1e-2);
        assert!((d.scale_x - 2.0).abs() < 1e-3, "sx {}", d.scale_x);
        assert!((d.scale_y - 3.0).abs() < 1e-3, "sy {}", d.scale_y);
        assert!(d.shear.abs() < 1e-3, "shear {}", d.shear);
        approx(recompose_transform(&d), m);
    }

    #[test]
    fn horizontal_flip_detected_via_negative_determinant() {
        // Mirror across the vertical axis: x → -x. det = -1.
        let m = [-1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
        let d = decompose_transform(Some(m));
        assert!(d.flip_h, "negative-det matrix must flag flip_h");
        assert!((d.scale_x - 1.0).abs() < 1e-4);
        assert!((d.scale_y - 1.0).abs() < 1e-4);
        // Round-trip recomposes the same reflection.
        approx(recompose_transform(&d), m);
    }

    #[test]
    fn vertical_flip_recompose() {
        // FrameFlipV toggles flip_v; recompose negates scale_y. Start
        // from identity, set flip_v, recompose → y-mirror matrix.
        let mut d = decompose_transform(None);
        d.flip_v = true;
        approx(recompose_transform(&d), [1.0, 0.0, 0.0, -1.0, 0.0, 0.0]);
        // PN-202 — that y-mirror reads back as the vertical flip it was
        // given, unturned, not as a horizontal flip turned 180°.
        let re = decompose_transform(Some([1.0, 0.0, 0.0, -1.0, 0.0, 0.0]));
        assert!(re.flip_v && !re.flip_h, "{re:?}");
        assert!(re.angle_deg.abs() < 1e-4, "{re:?}");
        approx(recompose_transform(&re), [1.0, 0.0, 0.0, -1.0, 0.0, 0.0]);
        // Turning it off again is the identity.
        let mut off = re;
        off.flip_v = false;
        approx(recompose_transform(&off), [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    }

    #[test]
    fn a_reflection_reads_as_the_flip_with_the_smaller_turn() {
        for deg in [-170.0_f32, -120.0, -60.0, 0.0, 30.0, 89.0, 135.0] {
            let rad = deg.to_radians();
            let (s, c) = rad.sin_cos();
            // R(deg) · diag(1, -1): a vertical mirror turned by `deg`.
            let m = [c, s, s, -c, 3.0, 4.0];
            let d = decompose_transform(Some(m));
            approx(recompose_transform(&d), m);
            assert!(d.angle_deg.abs() <= 90.0 + 1e-3, "{deg}: {d:?}");
            if deg.abs() <= 90.0 {
                assert!(d.flip_v && !d.flip_h, "{deg}: {d:?}");
                assert!((d.angle_deg - deg).abs() < 1e-3, "{deg}: {d:?}");
            } else {
                assert!(d.flip_h && !d.flip_v, "{deg}: {d:?}");
            }
        }
        // Exactly 90° is a tie and keeps the horizontal reading.
        let d = decompose_transform(Some([0.0, 1.0, 1.0, 0.0, 0.0, 0.0]));
        assert!(d.flip_h && !d.flip_v, "{d:?}");
    }

    /// The flip InDesign names (`absoluteFlip`) for the matrices its own
    /// Flip Vertical / Flip Horizontal made of items turned 0°, 30° and
    /// 120° (`tooling/oracle/indesign/flip-probe.json`).
    #[test]
    fn a_reflection_names_the_flip_indesign_names() {
        let (c, s) = (0.866_025_4_f32, 0.5_f32);
        for (m, vertical) in [
            ([1.0, 0.0, 0.0, -1.0], true),
            ([-1.0, 0.0, 0.0, 1.0], false),
            ([c, s, s, -c], true),
            ([-c, -s, -s, c], false),
            ([-s, c, c, s], false),
            ([s, -c, -c, -s], true),
        ] {
            let d = decompose_transform(Some([m[0], m[1], m[2], m[3], 0.0, 0.0]));
            assert_eq!((d.flip_v, d.flip_h), (vertical, !vertical), "{m:?}: {d:?}");
        }
    }

    #[test]
    fn translation_preserved_on_recompose() {
        let m = [2.0, 0.0, 0.0, 2.0, 33.0, 44.0];
        let d = decompose_transform(Some(m));
        assert_eq!(d.translate, [33.0, 44.0]);
        let re = recompose_transform(&d);
        assert!((re[4] - 33.0).abs() < 1e-4 && (re[5] - 44.0).abs() < 1e-4);
    }
}
