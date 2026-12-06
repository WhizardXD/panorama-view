'use strict';

// Keyboard navigation maths for the overview, kept free of DOM and browser
// APIs so it can be tested (see test/scenarios/issue-63.mjs).
//
// A rect is {x, y, w, h} in any unit, as long as all rects use the same one.
// A group is {rect, items}: items[0] is the group's header, the rest are its
// tiles (and the "+" tile) in document order.
// A focus is {group, item}: indexes into the groups and their items.

export const DIRECTIONS = {
	ArrowLeft:  'left',
	ArrowRight: 'right',
	ArrowUp:    'up',
	ArrowDown:  'down'
};

const horizontal = (direction) => direction == 'left' || direction == 'right';

// distance between the spans [a0, a1] and [b0, b1] (0 if they overlap)
function spanGap(a0, a1, b0, b1) {
	return Math.max(0, b0 - a1, a0 - b1);
}

function centerX(r) { return r.x + r.w / 2; }
function centerY(r) { return r.y + r.h / 2; }

// Index of the best candidate: the smallest score, then the smallest tie
// breaker, then the first one. `-1` if there are no candidates.
function best(candidates, score, tie) {
	let found = -1, foundScore = Infinity, foundTie = Infinity;
	for (const i of candidates) {
		const s = score(i);
		const t = tie(i);
		if (s < foundScore - 1e-9 || (Math.abs(s - foundScore) <= 1e-9 && t < foundTie - 1e-9)) {
			found = i; foundScore = s; foundTie = t;
		}
	}
	return found;
}

// The candidate closest to `from` along the axis across `direction`: for up
// and down the one most in line horizontally (overlap first, then the closest
// left edge, so a wide header leads to the first tile below it), for left and
// right the one most in line vertically.
function closestAcross(rects, candidates, from, direction) {
	if (horizontal(direction)) {
		return best(candidates,
			i => spanGap(from.y, from.y + from.h, rects[i].y, rects[i].y + rects[i].h),
			i => Math.abs(rects[i].y - from.y));
	}
	return best(candidates,
		i => spanGap(from.x, from.x + from.w, rects[i].x, rects[i].x + rects[i].w),
		i => Math.abs(rects[i].x - from.x));
}

// Rows of a set of rects, top to bottom, each one left to right (as indexes).
// A rect joins a row when its vertical centre lies within the row's first rect.
export function rows(rects) {
	const order = rects.map((r, i) => i).sort((a, b) => (rects[a].y - rects[b].y) || (rects[a].x - rects[b].x) || (a - b));

	const result = [];
	for (const i of order) {
		const row = result[result.length - 1];
		const first = row && rects[row[0]];
		const cy = centerY(rects[i]);
		if (row && cy >= first.y && cy <= first.y + first.h) {
			row.push(i);
		} else {
			result.push([i]);
		}
	}
	for (const row of result) {
		row.sort((a, b) => (rects[a].x - rects[b].x) || (a - b));
	}
	return result;
}

// Next item from `index` in `direction` within one group, following the
// visual rows. `-1` when the move leaves the group.
export function moveWithin(rects, index, direction) {
	const allRows = rows(rects);
	const r = allRows.findIndex(row => row.includes(index));
	if (r < 0) return -1;
	const row = allRows[r];
	const p = row.indexOf(index);

	switch (direction) {
		case 'left':  return p > 0 ? row[p - 1] : -1;
		case 'right': return p < row.length - 1 ? row[p + 1] : -1;
		case 'up':    return r > 0 ? closestAcross(rects, allRows[r - 1], rects[index], direction) : -1;
		case 'down':  return r < allRows.length - 1 ? closestAcross(rects, allRows[r + 1], rects[index], direction) : -1;
		default:      return -1;
	}
}

// The item to focus when arriving in a group from `from` (a rect outside it)
// moving in `direction`: the nearest item on the side that is entered.
export function enterGroup(rects, from, direction) {
	if (rects.length == 0) return -1;
	const allRows = rows(rects);

	switch (direction) {
		case 'down':  return closestAcross(rects, allRows[0], from, direction);
		case 'up':    return closestAcross(rects, allRows[allRows.length - 1], from, direction);
		case 'right': return closestAcross(rects, allRows.map(row => row[0]), from, direction);
		case 'left':  return closestAcross(rects, allRows.map(row => row[row.length - 1]), from, direction);
		default:      return 0;
	}
}

// The group nearest to group `current` in `direction`, `-1` if there is none.
// A group qualifies when its centre and its far edge lie beyond the current
// group's centre and edge in that direction (groups can overlap). The distance is the gap between the group edges along the
// direction plus twice the gap across it, measured from `from` (the focused
// item, so leaving from a bottom tile prefers the groups lower down), then the
// distance between the centres.
export function nearestGroup(groupRects, current, from, direction) {
	const cur = groupRects[current];
	from = from || cur;

	const candidates = [];
	for (let i = 0; i < groupRects.length; i++) {
		if (i == current) continue;
		const r = groupRects[i];
		const e = 1e-9;
		const beyond = {
			left:  centerX(r) < centerX(cur) - e && r.x < cur.x - e,
			right: centerX(r) > centerX(cur) + e && r.x + r.w > cur.x + cur.w + e,
			up:    centerY(r) < centerY(cur) - e && r.y < cur.y - e,
			down:  centerY(r) > centerY(cur) + e && r.y + r.h > cur.y + cur.h + e
		}[direction];
		if (beyond) candidates.push(i);
	}

	const along = (r) => {
		switch (direction) {
			case 'left':  return Math.max(0, cur.x - (r.x + r.w));
			case 'right': return Math.max(0, r.x - (cur.x + cur.w));
			case 'up':    return Math.max(0, cur.y - (r.y + r.h));
			case 'down':  return Math.max(0, r.y - (cur.y + cur.h));
		}
	};
	const across = (r) => horizontal(direction)
		? spanGap(from.y, from.y + from.h, r.y, r.y + r.h)
		: spanGap(from.x, from.x + from.w, r.x, r.x + r.w);

	return best(candidates,
		i => along(groupRects[i]) + 2 * across(groupRects[i]),
		i => Math.hypot(centerX(groupRects[i]) - centerX(from), centerY(groupRects[i]) - centerY(from)));
}

// Where focus goes for a key press.
//   groups: [{rect, items: [headerRect, ...tileRects]}]
//   focus:  {group, item} (item 0 is the header)
//   key:    a KeyboardEvent key (arrows, Home, End)
//   shift:  Shift+arrow jumps to the header of the nearest group
// Returns the new {group, item}, or null to stay put.
export function navigate(groups, focus, key, {shift = false} = {}) {
	const group = groups[focus.group];
	if (!group) return null;
	const items = group.items;
	const from = items[focus.item] || group.rect;

	if (key == 'Home') {
		const item = items.length > 1 ? 1 : 0;
		return item == focus.item ? null : {group: focus.group, item};
	}
	if (key == 'End') {
		const item = items.length - 1;
		return item == focus.item ? null : {group: focus.group, item};
	}

	const direction = DIRECTIONS[key];
	if (!direction) return null;

	const rects = groups.map(g => g.rect);

	if (shift) {
		const target = nearestGroup(rects, focus.group, from, direction);
		return target < 0 ? null : {group: target, item: 0};
	}

	const item = moveWithin(items, focus.item, direction);
	if (item >= 0) return {group: focus.group, item};

	const target = nearestGroup(rects, focus.group, from, direction);
	if (target < 0) return null;
	return {group: target, item: Math.max(0, enterGroup(groups[target].items, from, direction))};
}

// The tile to focus after the focused one goes away: the next one, else the
// previous one, else `-1` (the caller falls back to the group's header).
export function successor(count, index) {
	if (index + 1 < count) return index + 1;
	if (index - 1 >= 0) return index - 1;
	return -1;
}
