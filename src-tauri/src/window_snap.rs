//! Q22 uses physical, visible frame coordinates throughout. Only the Windows
//! adapter translates to and from the invisible resize border.
use std::sync::atomic::{AtomicU16, Ordering};

#[cfg(all(windows, feature = "desktop", not(test)))]
pub(crate) mod native;

const DEFAULT_DISTANCE: u16 = 12;
static DISTANCE: AtomicU16 = AtomicU16::new(DEFAULT_DISTANCE);

#[tauri::command]
pub fn set_snap_distance(window: crate::WebviewWindow, distance: u16) -> Result<(), String> {
    if window.label() != "main" || !(1..=100).contains(&distance) {
        return Err("INVALID_REQUEST".into());
    }
    DISTANCE.store(distance, Ordering::Relaxed);
    Ok(())
}

// Intervals are half-open. Each rectangle has an x and a y interval.
type Span = [i32; 2];
type Rect = [Span; 2];

fn offset(mut rect: Rect, insets: Rect, direction: i32) -> Rect {
    for axis in 0..2 {
        for side in 0..2 {
            rect[axis][side] += direction * insets[axis][side];
        }
    }
    rect
}

struct Edge {
    segment: Span,
    // Desired coordinate of the dragged low or high side respectively.
    target: [Option<i32>; 2],
}

struct Drag {
    edges: [Vec<Edge>; 2],
    held: [Option<i32>; 2],
    distance: i32,
}

fn covers([start, end]: Span, pixel: i32) -> bool {
    start <= pixel && pixel < end
}

// Windows arrive front to back. Clip each edge to the monitor, then
// remove just the spans obscured by windows higher in the Z order.
fn candidates(axis: usize, work: &[Rect], windows: &[Rect]) -> Vec<Edge> {
    let cross = 1 - axis;
    let mut edges = Vec::new();
    for &area in work {
        let [low, high] = area[axis];
        for target in [[Some(low - 1), None], [None, Some(high + 1)]] {
            edges.push(Edge {
                segment: area[cross],
                target,
            });
        }
        for (index, window) in windows.iter().enumerate() {
            let start = window[cross][0].max(area[cross][0]);
            let end = window[cross][1].min(area[cross][1]);
            if start >= end {
                continue;
            }
            for (side, coord) in window[axis].into_iter().enumerate() {
                // The last visible pixel of a right/bottom edge is coord - 1.
                let pixel = coord - side as i32;
                if !covers(area[axis], pixel) {
                    continue;
                }
                let mut segments = vec![[start, end]];
                for front in &windows[..index] {
                    if !covers(front[axis], pixel) {
                        continue;
                    }
                    let [a, b] = front[cross];
                    segments = segments
                        .into_iter()
                        .flat_map(|[l, r]| [[l, r.min(a)], [l.max(b), r]])
                        .filter(|[l, r]| l < r)
                        .collect();
                    if segments.is_empty() {
                        break;
                    }
                }
                // Align like edges and overlap opposite edges by one pixel.
                let target = if side == 0 {
                    [Some(coord), Some(coord + 1)]
                } else {
                    [Some(coord - 1), Some(coord)]
                };
                edges.extend(segments.into_iter().map(|segment| Edge { segment, target }));
            }
        }
    }
    edges
}

impl Drag {
    fn new(work: &[Rect], windows: &[Rect], distance: u16) -> Self {
        Self {
            edges: std::array::from_fn(|axis| candidates(axis, work, windows)),
            held: [None; 2],
            distance: distance.into(),
        }
    }

    fn adjustment(&self, rect: Rect, axis: usize, side: usize) -> Option<i32> {
        let [low, high] = rect[1 - axis];
        let pos = rect[axis][side];
        self.edges[axis]
            .iter()
            .filter(|e| low < e.segment[1] + 30 && high > e.segment[0] - 30)
            .filter_map(|e| e.target[side])
            .map(|target| target - pos)
            .filter(|delta| delta.abs() <= self.distance)
            .min_by_key(|delta| delta.abs())
    }

    fn moving(&mut self, start: Rect, origin: [i32; 2], cursor: [i32; 2], alt: bool) -> Rect {
        // Reusing the previously corrected WM_MOVING position can trap the cursor.
        let raw: Rect =
            std::array::from_fn(|axis| start[axis].map(|pos| pos + (cursor[axis] - origin[axis])));
        if alt {
            self.held = [None; 2];
            return raw;
        }
        let mut result = raw;
        for axis in 0..2 {
            let low = raw[axis][0];
            let delta = self.held[axis]
                .map(|x| x - low)
                .filter(|d| d.abs() <= self.distance.max(33))
                .or_else(|| {
                    (0..2)
                        .filter_map(|side| self.adjustment(raw, axis, side))
                        .min_by_key(|d| d.abs())
                });
            self.held[axis] = delta.map(|d| low + d);
            result[axis] = raw[axis].map(|pos| pos + delta.unwrap_or_default());
        }
        result
    }

    fn sizing(&self, rect: Rect, sides: [Option<usize>; 2], minimum: [i32; 2]) -> Rect {
        let mut result = rect;
        for (axis, side) in sides.into_iter().enumerate() {
            let Some(side) = side else { continue };
            if let Some(delta) = self.adjustment(rect, axis, side) {
                let mut span = rect[axis];
                span[side] += delta;
                if span[1] - span[0] >= minimum[axis] {
                    result[axis] = span;
                }
            }
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DESKTOP: Rect = [[-2000, 2000], [-1000, 1000]];
    const OTHER: Rect = [[100, 500], [100, 600]];

    #[test]
    fn distance_is_bounded_and_main_only() {
        use tauri::test::{mock_builder, mock_context, noop_assets};
        let app = mock_builder().build(mock_context(noop_assets())).unwrap();
        let window = |label| {
            tauri::WebviewWindowBuilder::new(&app, label, Default::default())
                .build()
                .unwrap()
        };
        let main = window("main");
        assert_eq!(DISTANCE.load(Ordering::Relaxed), 12);
        for distance in [1, 100, 25] {
            set_snap_distance(main.clone(), distance).unwrap();
            assert_eq!(DISTANCE.load(Ordering::Relaxed), distance);
        }
        for (source, distance) in [
            (main.clone(), 0),
            (main.clone(), 101),
            (window("settings"), 10),
            (window("detail"), 12),
        ] {
            assert!(set_snap_distance(source, distance).is_err());
            assert_eq!(DISTANCE.load(Ordering::Relaxed), 25);
        }
        set_snap_distance(main, DEFAULT_DISTANCE).unwrap();
    }

    #[test]
    fn drag_tracks_pointer_and_releases_each_axis_independently() {
        let mut drag = Drag::new(&[DESKTOP], &[OTHER], 12);
        let start = [[512, 812], [110, 310]];
        let mut at = |x, y, alt| drag.moving(start, [100, 200], [100 + x, 200 + y], alt);
        assert_eq!(at(0, 0, false)[0], [512, 812]); // 13px from docking at 499
        assert_eq!(at(-1, 0, false), [[499, 799], [100, 300]]);
        assert_eq!(at(20, 600, false), [[499, 799], [710, 910]]);
        assert_eq!(at(21, 600, false)[0], [533, 833]);
        assert_eq!(at(-5, 0, false)[0], [499, 799]);
        assert_eq!(at(5, 0, true), [[517, 817], [110, 310]]);
        assert_eq!(at(5, 0, false)[0], [517, 817]);
    }

    #[test]
    fn adjacent_monitors_and_visible_frames_use_physical_pixels() {
        let work = [[[-1200, 0], [0, 840]], [[0, 1200], [0, 840]]];
        let mut drag = Drag::new(&work, &[], 80);
        let start = [[-405, -79], [520, 830]];
        assert_eq!(
            drag.moving(start, [0; 2], [0; 2], false),
            [[-325, 1], [531, 841]]
        );
        assert_eq!(drag.moving(start, [0; 2], [-1, 0], false)[0], [-406, -80]);
        let mut drag = Drag::new(&work, &[], 80);
        assert_eq!(
            drag.moving([[12, 512], [9, 409]], [0; 2], [0; 2], false),
            [[-1, 499], [-1, 399]]
        );
        let outer = [[-100, 312], [70, 490]];
        let insets = [[7, -8], [0, -6]];
        assert_eq!(offset(outer, insets, 1), [[-93, 304], [70, 484]]);
        assert_eq!(offset(offset(outer, insets, 1), insets, -1), outer);
    }

    #[test]
    fn only_exposed_segments_inside_work_areas_can_arm() {
        let cover = [[360, 630], [200, 500]];
        let outside = [[730, 900], [1010, 1100]];
        let at = |x, y| {
            let mut drag = Drag::new(&[DESKTOP], &[cover, OTHER, outside], 12);
            drag.moving([[x, x + 200], [y, y + 100]], [0; 2], [0; 2], false)[0][0]
        };
        assert_eq!(at(510, 229), 499);
        assert_eq!(at(510, 230), 510); // touching the expanded endpoint is insufficient
        assert_eq!(at(510, 370), 510);
        assert_eq!(at(510, 371), 499);
        assert_eq!(at(910, 970), 910);
    }

    #[test]
    fn resize_only_adjusts_dragged_edges_and_respects_minimum() {
        let drag = Drag::new(&[DESKTOP], &[OTHER], 12);
        let corner = [Some(1), Some(0)];
        let start = [[109, 508], [106, 608]];
        assert_eq!(
            drag.sizing(start, corner, [391, 508]),
            [[109, 500], [100, 608]]
        );
        assert_eq!(
            drag.sizing(start, corner, [392, 508]),
            [[109, 508], [100, 608]]
        );
        assert_eq!(
            drag.sizing([[109, 513], [106, 608]], corner, [300, 300])[0],
            [109, 513]
        );
        assert_eq!(
            drag.sizing(start, [Some(0), Some(1)], [300, 501]),
            [[100, 508], [106, 608]]
        );
    }
}
