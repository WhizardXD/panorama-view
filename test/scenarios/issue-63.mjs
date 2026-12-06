// Issue #63: keyboard and screen reader access to the overview. Tests the
// direction maths of the keyboard navigation (keyboard.js); the page glue in
// view.keyboard.js needs a manual check in Firefox.

import assert from 'node:assert/strict';
import {rows, moveWithin, enterGroup, nearestGroup, navigate} from '../../src/panorama/js/keyboard.js';
import {tileLayout} from '../../src/panorama/js/layout.js';


// Lay out a group the way group.css and fitTabsInGroup do: a header strip at
// the top, then the tiles in a wrapping flex row.
function layoutGroup(rect, amount, {listView = false, scale = 1} = {}) {
	const header = {x: rect.x + 7, y: rect.y + 10, w: rect.w - 17, h: 18};
	const area   = {x: rect.x + 8, y: rect.y + 29, w: rect.w - 16, h: rect.h - 37};

	const l = tileLayout({width: area.w, height: area.h, amount, ratio: 9 / 16, scale, listView});
	const tileW = l.size == 'list' ? area.w : l.width  + 2 * l.margin;
	const tileH = l.size == 'list' ? 30     : l.height + 2 * l.margin;
	const columns = Math.max(1, Math.floor(area.w / tileW));

	const tiles = [];
	for (let i = 0; i < amount; i++) {
		tiles.push({x: area.x + (i % columns) * tileW, y: area.y + Math.floor(i / columns) * tileH, w: tileW, h: tileH});
	}
	return {rect, items: [header, ...tiles], columns};
}

// a plain grid of 40x30 tiles, `columns` wide
function grid(amount, columns, x = 0, y = 0) {
	const rects = [];
	for (let i = 0; i < amount; i++) {
		rects.push({x: x + (i % columns) * 40, y: y + Math.floor(i / columns) * 30, w: 40, h: 30});
	}
	return rects;
}

export const scenarios = {
	async rowsFollowTilePositions() {
		assert.deepEqual(rows(grid(7, 3)), [[0, 1, 2], [3, 4, 5], [6]]);
		assert.deepEqual(rows(grid(1, 3)), [[0]]);
		assert.deepEqual(rows([]), []);

		// order in the list doesn't matter, positions do
		const shuffled = grid(5, 2);
		assert.deepEqual(rows([shuffled[4], shuffled[1], shuffled[0], shuffled[3], shuffled[2]]), [[2, 1], [4, 3], [0]]);

		// slightly uneven tops still form one row
		assert.deepEqual(rows([{x: 0, y: 0, w: 40, h: 30}, {x: 40, y: 3, w: 40, h: 30}, {x: 0, y: 31, w: 40, h: 30}]), [[0, 1], [2]]);
	},

	async arrowsWithinAGroup() {
		const tiles = grid(7, 3);
		// 0 1 2
		// 3 4 5
		// 6
		assert.equal(moveWithin(tiles, 0, 'right'), 1);
		assert.equal(moveWithin(tiles, 1, 'right'), 2);
		assert.equal(moveWithin(tiles, 2, 'right'), -1, 'right edge leaves the group');
		assert.equal(moveWithin(tiles, 3, 'left'), -1, 'left edge leaves the group');
		assert.equal(moveWithin(tiles, 4, 'left'), 3);
		assert.equal(moveWithin(tiles, 1, 'down'), 4, 'down keeps the column');
		assert.equal(moveWithin(tiles, 5, 'up'), 2);
		assert.equal(moveWithin(tiles, 3, 'down'), 6);
		assert.equal(moveWithin(tiles, 5, 'down'), 6, 'a short last row is still reachable');
		assert.equal(moveWithin(tiles, 6, 'down'), -1, 'bottom edge leaves the group');
		assert.equal(moveWithin(tiles, 0, 'up'), -1, 'top edge leaves the group');
		assert.equal(moveWithin(tiles, 6, 'right'), -1);

		// list view: one column
		const list = grid(4, 1);
		assert.equal(moveWithin(list, 0, 'down'), 1);
		assert.equal(moveWithin(list, 2, 'up'), 1);
		assert.equal(moveWithin(list, 1, 'left'), -1);
		assert.equal(moveWithin(list, 1, 'right'), -1);
	},

	async headerIsAboveTheTiles() {
		const g = layoutGroup({x: 0, y: 0, w: 400, h: 300}, 7);
		assert.ok(g.columns > 1 && g.columns < 7, `a wrapped grid (${g.columns} columns)`);
		const items = g.items;

		assert.equal(moveWithin(items, 1, 'up'), 0, 'up from the first row reaches the header');
		assert.equal(moveWithin(items, 2, 'up'), 0);
		assert.equal(moveWithin(items, 0, 'down'), 1, 'down from the header reaches the first tile');
		assert.equal(moveWithin(items, 0, 'left'), -1);
		assert.equal(moveWithin(items, 0, 'right'), -1);
		assert.equal(moveWithin(items, 0, 'up'), -1);
	},

	async everyTileIsReachable() {
		for (const amount of [1, 2, 5, 9, 17, 40]) {
			for (const listView of [false, true]) {
				for (const size of [{w: 200, h: 150}, {w: 500, h: 300}, {w: 900, h: 700}]) {
					const g = layoutGroup({x: 10, y: 10, ...size}, amount + 1, {listView}); // + the "+" tile
					const items = g.items;
					const n = items.length;

					// Home, then Right/Down repeatedly visits every item once
					const groups = [g];
					let focus = navigate(groups, {group: 0, item: 0}, 'Home');
					assert.deepEqual(focus, {group: 0, item: 1});
					const seen = new Set([1]);
					for (;;) {
						const next = navigate(groups, focus, 'ArrowRight') || navigate(groups, {group: 0, item: rows(items).find(r => r.includes(focus.item))[0]}, 'ArrowDown');
						if (!next || seen.has(next.item)) break;
						seen.add(next.item);
						focus = next;
					}
					assert.equal(seen.size, n - 1, JSON.stringify({amount, listView, size}));

					// Left undoes Right, Up undoes Down (when moving within the same column)
					for (let i = 1; i < n; i++) {
						const right = moveWithin(items, i, 'right');
						if (right >= 0) assert.equal(moveWithin(items, right, 'left'), i);
						const down = moveWithin(items, i, 'down');
						if (down >= 0 && Math.abs(items[down].x - items[i].x) < 1) assert.equal(moveWithin(items, down, 'up'), i);
					}

					// End is the last tile
					assert.deepEqual(navigate(groups, {group: 0, item: 1}, 'End'), n > 2 ? {group: 0, item: n - 1} : null);
				}
			}
		}
	},

	async nearestGroupInADirection() {
		// A B
		// C D
		const quad = [
			{x: 0,   y: 0,   w: 0.5, h: 0.5},
			{x: 0.5, y: 0,   w: 0.5, h: 0.5},
			{x: 0,   y: 0.5, w: 0.5, h: 0.5},
			{x: 0.5, y: 0.5, w: 0.5, h: 0.5},
		];
		assert.equal(nearestGroup(quad, 0, null, 'right'), 1);
		assert.equal(nearestGroup(quad, 0, null, 'down'), 2);
		assert.equal(nearestGroup(quad, 0, null, 'left'), -1);
		assert.equal(nearestGroup(quad, 0, null, 'up'), -1);
		assert.equal(nearestGroup(quad, 3, null, 'left'), 2);
		assert.equal(nearestGroup(quad, 3, null, 'up'), 1);
		assert.equal(nearestGroup(quad, 1, null, 'left'), 0);

		// a tall group on the left, two on the right: the focused tile picks the one in line
		const tall = [
			{x: 0,   y: 0,   w: 0.5, h: 1},
			{x: 0.5, y: 0,   w: 0.5, h: 0.5},
			{x: 0.5, y: 0.5, w: 0.5, h: 0.5},
		];
		assert.equal(nearestGroup(tall, 0, {x: 0.1, y: 0.1, w: 0.1, h: 0.1}, 'right'), 1);
		assert.equal(nearestGroup(tall, 0, {x: 0.1, y: 0.8, w: 0.1, h: 0.1}, 'right'), 2);
		assert.equal(nearestGroup(tall, 2, {x: 0.6, y: 0.8, w: 0.1, h: 0.1}, 'left'), 0);
		assert.equal(nearestGroup(tall, 1, null, 'down'), 2);

		// closer beats more in line when the other is far away
		const far = [
			{x: 0,   y: 0,    w: 0.2, h: 0.2},
			{x: 0.8, y: 0,    w: 0.2, h: 0.2},
			{x: 0.3, y: 0.15, w: 0.2, h: 0.2},
		];
		assert.equal(nearestGroup(far, 0, null, 'right'), 2);

		// overlapping groups (groups can be stacked)
		const stacked = [
			{x: 0,   y: 0,   w: 0.6, h: 0.6},
			{x: 0.4, y: 0.4, w: 0.6, h: 0.6},
		];
		assert.equal(nearestGroup(stacked, 0, null, 'right'), 1);
		assert.equal(nearestGroup(stacked, 0, null, 'down'), 1);
		assert.equal(nearestGroup(stacked, 1, null, 'left'), 0);
		assert.equal(nearestGroup(stacked, 1, null, 'right'), -1);

		// a single group has no neighbours
		assert.equal(nearestGroup([quad[0]], 0, null, 'right'), -1);
	},

	async enteringAGroup() {
		const g = layoutGroup({x: 500, y: 0, w: 400, h: 300}, 7);
		const items = g.items;
		const allRows = rows(items);
		assert.deepEqual(allRows[0], [0], 'the header is a row of its own');

		// from the left, level with the second tile row: the first tile of that row
		const second = allRows[2];
		assert.equal(enterGroup(items, {x: 100, y: items[second[0]].y + 5, w: 40, h: 30}, 'right'), second[0]);
		// from the left, level with the header: the header
		assert.equal(enterGroup(items, {x: 100, y: 8, w: 40, h: 20}, 'right'), 0);
		// from the right: the last tile of the row in line
		assert.equal(enterGroup(items, {x: 1000, y: items[second[0]].y + 5, w: 40, h: 30}, 'left'), second[second.length - 1]);
		// from above: the header
		assert.equal(enterGroup(items, {x: 700, y: -100, w: 40, h: 30}, 'down'), 0);
		// from below: the last row, nearest column
		const last = allRows[allRows.length - 1];
		assert.equal(enterGroup(items, {x: items[last[0]].x, y: 1000, w: 40, h: 30}, 'up'), last[0]);
		// a group with only a header
		assert.equal(enterGroup([items[0]], {x: 0, y: 0, w: 1, h: 1}, 'left'), 0);
	},

	async navigateAcrossGroups() {
		// two groups side by side, one below them
		const groups = [
			layoutGroup({x: 0,   y: 0,   w: 400, h: 300}, 7),
			layoutGroup({x: 400, y: 0,   w: 400, h: 300}, 3),
			layoutGroup({x: 0,   y: 300, w: 800, h: 300}, 4),
		];
		const g0 = rows(groups[0].items);

		// right from the end of the first tile row goes to the first tile row of the right group
		const endOfFirstRow = g0[1][g0[1].length - 1];
		assert.deepEqual(navigate(groups, {group: 0, item: endOfFirstRow}, 'ArrowRight'), {group: 1, item: 1});
		// and back
		assert.deepEqual(navigate(groups, {group: 1, item: 1}, 'ArrowLeft'), {group: 0, item: endOfFirstRow});
		// header to header
		assert.deepEqual(navigate(groups, {group: 0, item: 0}, 'ArrowRight'), {group: 1, item: 0});
		// down from the last row goes to the header of the group below
		const lastRow = g0[g0.length - 1];
		assert.deepEqual(navigate(groups, {group: 0, item: lastRow[0]}, 'ArrowDown'), {group: 2, item: 0});
		// up from the header of the group below lands in the last row of a group above
		const up = navigate(groups, {group: 2, item: 0}, 'ArrowUp');
		assert.ok(up && (up.group == 0 || up.group == 1), JSON.stringify(up));
		assert.ok(up.item > 0, 'a tile, not the header');
		// up from a tile in the top row goes to its own header first
		assert.deepEqual(navigate(groups, {group: 2, item: 2}, 'ArrowUp'), {group: 2, item: 0});
		// right from the last tile of the bottom group's row: nothing there
		assert.equal(navigate(groups, {group: 2, item: groups[2].items.length - 1}, 'ArrowRight'), null);
		// nothing further up or to the left
		assert.equal(navigate(groups, {group: 0, item: 0}, 'ArrowUp'), null);
		assert.equal(navigate(groups, {group: 0, item: 1}, 'ArrowLeft'), null);

		// Shift+arrows jump to the header of the next group
		assert.deepEqual(navigate(groups, {group: 0, item: 3}, 'ArrowRight', {shift: true}), {group: 1, item: 0});
		assert.deepEqual(navigate(groups, {group: 0, item: 0}, 'ArrowDown', {shift: true}), {group: 2, item: 0});
		assert.equal(navigate(groups, {group: 1, item: 2}, 'ArrowRight', {shift: true}), null);

		// Home and End
		assert.deepEqual(navigate(groups, {group: 0, item: 0}, 'Home'), {group: 0, item: 1});
		assert.deepEqual(navigate(groups, {group: 0, item: 4}, 'End'), {group: 0, item: groups[0].items.length - 1});
		assert.equal(navigate(groups, {group: 0, item: 1}, 'Home'), null);

		// other keys do nothing
		assert.equal(navigate(groups, {group: 0, item: 1}, 'a'), null);
		assert.equal(navigate(groups, {group: 5, item: 1}, 'ArrowLeft'), null);
	},

	async emptyGroupsAreVisited() {
		// a group with only its header (the "+" tiles are hidden) between two others
		const groups = [
			layoutGroup({x: 0,   y: 0, w: 300, h: 300}, 3),
			{rect: {x: 300, y: 0, w: 300, h: 300}, items: [{x: 307, y: 10, w: 283, h: 18}]},
			layoutGroup({x: 600, y: 0, w: 300, h: 300}, 3),
		];
		assert.deepEqual(navigate(groups, {group: 0, item: 0}, 'ArrowRight'), {group: 1, item: 0});
		assert.deepEqual(navigate(groups, {group: 1, item: 0}, 'ArrowRight'), {group: 2, item: 0});
		assert.deepEqual(navigate(groups, {group: 1, item: 0}, 'Home'), null);
		assert.deepEqual(navigate(groups, {group: 1, item: 0}, 'End'), null);
		assert.deepEqual(navigate(groups, {group: 1, item: 0}, 'ArrowDown'), null);
	},
};
