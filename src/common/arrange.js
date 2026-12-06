'use strict';

// Layout maths for the groups of the overview (no DOM, no browser APIs).
// A rect is {x, y, w, h}, each a fraction of the overview's size, so a group
// that fills the overview is {x: 0, y: 0, w: 1, h: 1}.

const EPSILON = 1e-9;

// the size new groups have always had
export const DEFAULT_SIZE = {w: 0.5, h: 0.5};

// a free area smaller than this is not used for a new group
export const MIN_FREE = {w: 0.15, h: 0.15};

// width / height of the overview when it isn't known
export const DEFAULT_ASPECT = 16 / 10;


export function isRect(rect) {
	return rect != null && typeof rect == 'object'
		&& [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)
		&& rect.w > 0 && rect.h > 0;
}

// the part of a rect inside the overview (undefined if none)
function clip(rect) {
	const x1 = Math.max(0, rect.x), y1 = Math.max(0, rect.y);
	const x2 = Math.min(1, rect.x + rect.w), y2 = Math.min(1, rect.y + rect.h);
	if (x2 - x1 <= EPSILON || y2 - y1 <= EPSILON) return undefined;
	return {x: x1, y: y1, w: x2 - x1, h: y2 - y1};
}

function overlapArea(a, b) {
	const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
	const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
	return (w > EPSILON && h > EPSILON) ? w * h : 0;
}


// Reading order of the items' rects: rows from top to bottom, left to right
// within a row. An item joins a row when it starts above the middle of the
// row's lowest group. Items without a rect come last, in their given order.
// Equal positions keep their given order, so the result is stable.
export function readingOrder(items, rectOf = (item) => item.rect) {
	let placed = [], unplaced = [];

	items.forEach((item, index) => {
		const rect = rectOf(item);
		(isRect(rect) ? placed : unplaced).push({item, index, rect});
	});

	placed.sort((a, b) => (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x) || (a.index - b.index));

	let rows = [];
	for (const entry of placed) {
		const row = rows[rows.length - 1];
		if (row && entry.rect.y < row.top + row.height / 2 - EPSILON) {
			row.entries.push(entry);
			row.height = Math.min(row.height, entry.rect.h);
		} else {
			rows.push({top: entry.rect.y, height: entry.rect.h, entries: [entry]});
		}
	}

	let ordered = [];
	for (const row of rows) {
		row.entries.sort((a, b) => (a.rect.x - b.rect.x) || (a.rect.y - b.rect.y) || (a.index - b.index));
		ordered.push(...row.entries.map(entry => entry.item));
	}
	return ordered.concat(unplaced.map(entry => entry.item));
}


// Number of rows for `count` cells in an overview of the given aspect
// (width / height): the one that gives the largest cells of about the shape
// of the overview. Rows hold ceil(count / rows) cells at most.
export function bestRows(count, aspect = DEFAULT_ASPECT) {
	const target = Math.min(Math.max(aspect, 1), 2); // cell shape aimed for (width / height)

	let best = 1, bestScore = -1, bestShape = Infinity;
	for (let rows = 1; rows <= count; rows++) {
		const columns = Math.ceil(count / rows);
		if (rows > 1 && Math.ceil(count / (rows - 1)) == columns) continue; // same width, lower cells

		const cellW = aspect / columns, cellH = 1 / rows;
		const score = Math.min(cellW / target, cellH);
		const shape = Math.abs(Math.log((cellW / cellH) / target));

		if (score > bestScore + EPSILON || (Math.abs(score - bestScore) <= EPSILON && shape < bestShape - EPSILON)) {
			best = rows;
			bestScore = score;
			bestShape = shape;
		}
	}
	return best;
}

// Splits `total` in proportion to the weights, giving each part at least
// `min` (equal parts if that's impossible). Sizes add up to total.
export function distribute(total, weights, min = 0) {
	const n = weights.length;
	if (n == 0) return [];
	if (min * n >= total) return weights.map(() => total / n);

	let fixed = new Set(); // parts held at min
	let sizes = [];

	for (;;) {
		const free = total - fixed.size * min;
		let sum = 0;
		for (let i = 0; i < n; i++) if (!fixed.has(i)) sum += weights[i];

		let changed = false;
		for (let i = 0; i < n; i++) {
			if (fixed.has(i)) { sizes[i] = min; continue; }
			sizes[i] = sum > 0 ? free * weights[i] / sum : free / (n - fixed.size);
			if (sizes[i] < min - EPSILON) {
				fixed.add(i);
				changed = true;
			}
		}
		if (!changed) return sizes;
	}
}

// edges 0 ... 1 from sizes that add up to 1 (the last edge is exactly 1)
function edges(sizes) {
	let edges = [0];
	for (let i = 0; i < sizes.length - 1; i++) {
		edges.push(Math.min(1, edges[i] + sizes[i]));
	}
	edges.push(1);
	return edges;
}

function weightOf(weight) {
	weight = Number(weight);
	return (Number.isFinite(weight) && weight > 0) ? Math.max(1, weight) : 1;
}

// Rects for `count` groups in a grid that fills the overview, in reading
// order. Rows differ by one group at most (the longer rows come first), and
// each row is split across the whole width, so nothing is left empty and
// nothing overlaps.
//
// weights (optional, e.g. tab counts): a group's area is proportional to its
// weight (rows get heights by their total weight, groups widths by their own
// weight), but no group gets less than half of its share in either direction,
// or less than minW / minH.
export function gridLayout(count, {aspect = DEFAULT_ASPECT, weights = undefined, minW = 0, minH = 0} = {}) {
	if (!(count > 0)) return [];
	if (!(aspect > 0) || !Number.isFinite(aspect)) aspect = DEFAULT_ASPECT;

	const rows = bestRows(count, aspect);

	let rowSizes = [];
	for (let row = 0; row < rows; row++) {
		rowSizes.push(Math.floor(count / rows) + (row < count % rows ? 1 : 0));
	}

	const w = weights ? Array.from({length: count}, (_, i) => weightOf(weights[i])) : Array(count).fill(1);

	let rowWeights = [], start = 0;
	for (const size of rowSizes) {
		rowWeights.push(w.slice(start, start + size));
		start += size;
	}

	const heights = weights
		? distribute(1, rowWeights.map(row => row.reduce((sum, x) => sum + x, 0)), Math.max(minH, 0.5 / rows))
		: Array(rows).fill(1 / rows);
	const ys = edges(heights);

	let rects = [];
	rowWeights.forEach((row, r) => {
		const widths = weights
			? distribute(1, row, Math.max(minW, 0.5 / row.length))
			: Array(row.length).fill(1 / row.length);
		const xs = edges(widths);

		for (let i = 0; i < row.length; i++) {
			rects.push({x: xs[i], y: ys[r], w: xs[i + 1] - xs[i], h: ys[r + 1] - ys[r]});
		}
	});
	return rects;
}


// Free areas of the overview: for every pair of vertical edges (of the
// overview or of a group), the gaps between the groups in that strip. This
// includes every largest empty rectangle.
function freeAreas(rects) {
	let xs = new Set([0, 1]);
	for (const rect of rects) {
		xs.add(rect.x);
		xs.add(rect.x + rect.w);
	}
	xs = [...xs].sort((a, b) => a - b);

	let areas = [];
	for (let i = 0; i < xs.length; i++) {
		for (let j = i + 1; j < xs.length; j++) {
			const x1 = xs[i], x2 = xs[j];
			if (x2 - x1 <= EPSILON) continue;

			const blocking = rects
				.filter(rect => rect.x < x2 - EPSILON && rect.x + rect.w > x1 + EPSILON)
				.map(rect => [rect.y, rect.y + rect.h])
				.sort((a, b) => a[0] - b[0]);

			let y = 0;
			for (const [y1, y2] of blocking) {
				if (y1 - y > EPSILON) areas.push({x: x1, y: y, w: x2 - x1, h: y1 - y});
				y = Math.max(y, y2);
			}
			if (1 - y > EPSILON) areas.push({x: x1, y: y, w: x2 - x1, h: 1 - y});
		}
	}
	return areas;
}

// earlier in reading order: top first, then left
function before(a, b) {
	return (a.y < b.y - EPSILON) || (Math.abs(a.y - b.y) <= EPSILON && a.x < b.x - EPSILON);
}

function median(values) {
	const sorted = values.slice().sort((a, b) => a - b);
	return sorted[Math.floor(sorted.length / 2)];
}

// A rect for a new group, given the rects of the other groups:
// - in the free area that holds the largest group of up to `size` (at its
//   top left corner), if that group is at least `min` in both directions;
// - otherwise where it overlaps the other groups the least, at the size most
//   groups have (between `min` and `size`).
// Ties go to the spot nearest the top left.
export function freeSpot(rects, {size = DEFAULT_SIZE, min = MIN_FREE} = {}) {
	rects = rects.filter(isRect).map(clip).filter(Boolean);

	const sizeW = Math.min(1, Math.max(size.w, min.w)), sizeH = Math.min(1, Math.max(size.h, min.h));

	let best = undefined, bestArea = 0;
	for (const area of freeAreas(rects)) {
		const w = Math.min(area.w, sizeW), h = Math.min(area.h, sizeH);
		if (w < min.w - EPSILON || h < min.h - EPSILON) continue;

		const candidate = {x: area.x, y: area.y, w: w, h: h};
		if (w * h > bestArea + EPSILON || (Math.abs(w * h - bestArea) <= EPSILON && before(candidate, best))) {
			best = candidate;
			bestArea = w * h;
		}
	}
	if (best) return best;

	// no room: overlap the others as little as possible
	const w = Math.min(sizeW, Math.max(min.w, median(rects.map(rect => rect.w)))), h = Math.min(sizeH, Math.max(min.h, median(rects.map(rect => rect.h))));

	const positions = (starts, ends, length) => {
		let values = new Set([0, 1 - length]);
		for (let i = 1; i < 20; i++) values.add(i / 20);
		for (const value of [...starts, ...ends, ...ends.map(end => end - length)]) values.add(value);
		return [...values].map(value => Math.min(Math.max(value, 0), 1 - length));
	};
	const xs = positions(rects.map(rect => rect.x), rects.map(rect => rect.x + rect.w), w);
	const ys = positions(rects.map(rect => rect.y), rects.map(rect => rect.y + rect.h), h);

	// first hide as little as possible of any one group (so none disappears
	// under the new one), then cover as little as possible in total
	let bestHidden = Infinity, bestOverlap = Infinity;
	for (const y of ys) {
		for (const x of xs) {
			const candidate = {x, y, w, h};
			let hidden = 0, overlap = 0;
			for (const rect of rects) {
				const area = overlapArea(candidate, rect);
				hidden  = Math.max(hidden, area / (rect.w * rect.h));
				overlap += area;
			}
			const better = (hidden < bestHidden - 1e-6) || (Math.abs(hidden - bestHidden) <= 1e-6 &&
				((overlap < bestOverlap - EPSILON) || (Math.abs(overlap - bestOverlap) <= EPSILON && before(candidate, best))));
			if (better) {
				best = candidate;
				bestHidden  = hidden;
				bestOverlap = overlap;
			}
		}
	}
	return best;
}

// Gives the entries without a rect one, in order, each placed with freeSpot()
// among the rects placed so far. Returns a new array.
export function placeMissing(rects, options = {}) {
	let result = rects.slice();
	result.forEach((rect, i) => {
		if (!isRect(rect)) {
			result[i] = freeSpot(result.filter(isRect), options);
		}
	});
	return result;
}
