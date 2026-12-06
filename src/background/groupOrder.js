'use strict';

// The order of a window's groups (upstream issue 136).
//
// A window's groups are kept in one list (the window's 'groups' session
// value). That list is the group order: "Next/Previous Tab Group" follow it,
// the overview can number the groups by it, and with native tab groups the
// tab bar shows the groups in the same order.
//
// Pure functions on arrays of group IDs, so they can be tested on their own.


// the group `step` places after `activeId` in `ids`, wrapping around
// (an unknown active group counts as being just before the first group)
export function adjacent(ids, activeId, step) {
	if (ids.length == 0) return undefined;
	let index = ids.indexOf(activeId);
	if (index == -1) index = (step > 0) ? -1 : 0;
	const n = ids.length;
	return ids[(((index + step) % n) + n) % n];
}


// `ids` with `id` moved to `index` (clamped; -1 or past the end: the end)
export function moveTo(ids, id, index) {
	const from = ids.indexOf(id);
	if (from == -1) return ids.slice();

	const result = ids.slice();
	result.splice(from, 1);

	if (!Number.isInteger(index) || index < 0 || index > result.length) index = result.length;
	result.splice(index, 0, id);
	return result;
}


// `ids` in the order of `order`; IDs that `order` doesn't list keep their
// place after the listed ones, in their current order
export function applyOrder(ids, order) {
	const known = new Set(ids);
	const listed = [];
	for (const id of order) {
		if (known.has(id) && !listed.includes(id)) listed.push(id);
	}
	return listed.concat(ids.filter(id => !listed.includes(id)));
}


export function sameOrder(a, b) {
	return a.length == b.length && a.every((id, i) => id == b[i]);
}


// Reading order of the groups in the overview: rows from top to bottom, and
// left to right within a row. `items` are {id, rect} with rects as fractions
// of the view ({x, y, w, h}); a group starts a new row unless its top is above
// the middle of the row's first group. Groups without a rect go last, in
// their current order.
export function readingOrder(items) {
	const placed  = items.filter(item => validRect(item.rect));
	const missing = items.filter(item => !validRect(item.rect));

	// stable sorts: groups at the same spot keep their current order
	const byTop = placed.slice().sort((a, b) => (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x));

	let rows = [];
	for (const item of byTop) {
		const row = rows[rows.length - 1];
		if (row && item.rect.y < row[0].rect.y + row[0].rect.h / 2) {
			row.push(item);
		} else {
			rows.push([item]);
		}
	}

	let result = [];
	for (const row of rows) {
		row.sort((a, b) => (a.rect.x - b.rect.x) || (a.rect.y - b.rect.y));
		result = result.concat(row.map(item => item.id));
	}
	return result.concat(missing.map(item => item.id));
}

function validRect(rect) {
	return rect != undefined && ['x', 'y', 'w', 'h'].every(key => Number.isFinite(rect[key]));
}


// whether the IDs that are in both lists are in a different order
export function relativeOrderChanged(before, after) {
	const inAfter  = new Set(after);
	const inBefore = new Set(before);
	return !sameOrder(before.filter(id => inAfter.has(id)), after.filter(id => inBefore.has(id)));
}


// Longest common subsequence of a and b, preferring to keep IDs that are not
// in `moved` (when several subsequences are equally long)
function commonSubsequence(a, b, moved = new Set()) {
	const big = a.length + 1;
	const weight = id => moved.has(id) ? big : big + 1;

	const table = Array.from({length: a.length + 1}, () => new Array(b.length + 1).fill(0));
	for (let i = a.length - 1; i >= 0; i--) {
		for (let j = b.length - 1; j >= 0; j--) {
			table[i][j] = (a[i] == b[j])
				? table[i + 1][j + 1] + weight(a[i])
				: Math.max(table[i + 1][j], table[i][j + 1]);
		}
	}

	let result = [];
	for (let i = 0, j = 0; i < a.length && j < b.length;) {
		if (a[i] == b[j] && table[i][j] == table[i + 1][j + 1] + weight(a[i])) {
			result.push(a[i]);
			i++; j++;
		} else if (table[i + 1][j] >= table[i][j + 1]) {
			i++;
		} else {
			j++;
		}
	}
	return result;
}


// The user reordered groups in the tab bar: `strip` is the new tab-bar order
// of the groups that have a native group. Returns the window's group list
// (`ids`) with those groups in the tab-bar order. Groups that kept their
// relative order stay where they are, as do groups that aren't in the tab bar
// (e.g. empty groups); each group that moved goes right after the group it
// now follows in the tab bar (or right before the first group of the tab bar).
// `moved` are groups Firefox reported as moved, preferred as the ones that moved.
export function mergeStripOrder(ids, strip, moved = new Set()) {
	const inIds = new Set(ids);
	strip = strip.filter(id => inIds.has(id));

	const inStrip = new Set(strip);
	const current = ids.filter(id => inStrip.has(id));

	const kept = new Set(commonSubsequence(current, strip, moved));
	let result = ids.filter(id => !inStrip.has(id) || kept.has(id));

	for (const [i, id] of strip.entries()) {
		if (kept.has(id)) continue;
		if (i > 0) {
			result.splice(result.indexOf(strip[i - 1]) + 1, 0, id);
		} else {
			const first = result.findIndex(other => inStrip.has(other));
			result.splice(first == -1 ? result.length : first, 0, id);
		}
		kept.add(id);
	}
	return result;
}


// Moves that turn the tab-bar order `current` into `desired` (both lists of
// the same IDs). Each move puts a group right before another one, so groups
// only ever move towards the start: [{id, before}]
export function planMoves(current, desired) {
	let order = current.slice();
	let moves = [];
	for (let i = 0; i < desired.length && i < order.length; i++) {
		if (order[i] == desired[i]) continue;
		const from = order.indexOf(desired[i]);
		if (from == -1) continue;
		moves.push({id: desired[i], before: order[i]});
		order.splice(from, 1);
		order.splice(i, 0, desired[i]);
	}
	return moves;
}
