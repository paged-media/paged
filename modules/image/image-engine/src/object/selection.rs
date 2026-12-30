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

//! A selection as data: what a filter reads of the editor's selection, and
//! where one goes when the canvas turns under it.

use crate::layers::CanvasOp;

/// Coverage (one byte per pixel) over a `width × height` image.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Selection {
    pub width: u32,
    pub height: u32,
    pub coverage: Vec<u8>,
}

impl Selection {
    /// Its coverage on a `w × h` canvas. The same size: as it is. The same
    /// image at another resolution (the aspect agrees within a pixel):
    /// resampled bilinearly at pixel centres, as resizing an image resizes
    /// its selection. Another aspect is another crop of the image, and where
    /// the selection lies on this canvas is not known: refused.
    pub fn at(&self, w: u32, h: u32) -> Result<Vec<u8>, String> {
        let (sw, sh) = (self.width, self.height);
        if self.coverage.len() != sw as usize * sh as usize || sw == 0 || sh == 0 {
            return Err(format!(
                "the editor's selection is {} bytes for a {sw}×{sh} image",
                self.coverage.len()
            ));
        }
        if (sw, sh) == (w, h) {
            return Ok(self.coverage.clone());
        }
        let skew = (i64::from(sh) * i64::from(w) - i64::from(h) * i64::from(sw)).abs();
        if skew > i64::from(sw.max(w)) {
            return Err(format!(
                "the editor's selection is on a {sw}×{sh} image, the canvas is {w}×{h}: another \
                 crop of the image, so where the selection lies on it is not known"
            ));
        }
        // The two taps along one axis and the share of the second.
        let taps = |i: u32, from: u32, to: u32| {
            let last = f64::from(from - 1);
            let at =
                ((f64::from(i) + 0.5) * f64::from(from) / f64::from(to) - 0.5).clamp(0.0, last);
            let a = at.floor();
            (a as usize, ((a + 1.0).min(last)) as usize, at - a)
        };
        let columns: Vec<_> = (0..w).map(|x| taps(x, sw, w)).collect();
        let mut out = Vec::with_capacity(w as usize * h as usize);
        for y in 0..h {
            let (y0, y1, ty) = taps(y, sh, h);
            let row = |y: usize| &self.coverage[y * sw as usize..(y + 1) * sw as usize];
            let (top, bottom) = (row(y0), row(y1));
            for &(x0, x1, tx) in &columns {
                let mix = |r: &[u8]| f64::from(r[x0]) * (1.0 - tx) + f64::from(r[x1]) * tx;
                out.push((mix(top) * (1.0 - ty) + mix(bottom) * ty).round() as u8);
            }
        }
        Ok(out)
    }

    /// The selection after a canvas operation, by its name in the object
    /// model: a quarter turn or a flip moves it with the pixels, exactly; a
    /// crop or a new canvas size drops it, as a crop does in the editor.
    pub fn after(&self, op: &str) -> Option<Selection> {
        let op = super::canvas::quarter_turn(op)?;
        let (width, height) = op.output_size(self.width, self.height);
        let fits = self.coverage.len() == self.width as usize * self.height as usize;
        fits.then(|| Selection {
            width,
            height,
            coverage: self.turned(op),
        })
    }

    fn turned(&self, op: CanvasOp) -> Vec<u8> {
        op.remap(&self.coverage, self.width, self.height, 1, 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn left_half(width: u32, height: u32) -> Selection {
        let coverage = (0..width * height)
            .map(|i| if i % width < width / 2 { 255 } else { 0 })
            .collect();
        Selection {
            width,
            height,
            coverage,
        }
    }

    #[test]
    fn a_selection_follows_the_size_and_the_turns_of_its_image() {
        let s = left_half(4, 2);
        assert_eq!(s.at(4, 2), Ok(s.coverage.clone()));
        let twice = s.at(8, 4).unwrap();
        assert_eq!(&twice[..8], [255, 255, 255, 191, 64, 0, 0, 0]);
        let why = s.at(4, 4).unwrap_err();
        assert!(why.contains("another crop of the image"), "{why}");
        let turned = s.after("rotateCw").unwrap();
        assert_eq!((turned.width, turned.height), (2, 4));
        assert_eq!(turned.coverage, [255, 255, 255, 255, 0, 0, 0, 0]);
        assert_eq!(turned.after("rotateCcw"), Some(s.clone()));
        assert_eq!(s.after("crop"), None);
    }
}
