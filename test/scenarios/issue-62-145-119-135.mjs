// Issues #62, #145, #119, #135: arranging the groups of the overview in a
// grid, and better places for new groups. Tests the layout maths
// (src/common/arrange.js) and the background page's use of it.

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, groupsOf, existingPanorama, SRC} from '../lib.mjs';
import {gridLayout, readingOrder, freeSpot, placeMissing, distribute, isRect, DEFAULT_SIZE, MIN_FREE} from '../../src/common/arrange.js';

const EPS = 1e-9;

function overlap(a, b) {
	const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
	const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
	return (w > 1e-7 && h > 1e-7) ? w * h : 0;
}

function checkInside(rect, what) {
	assert.ok(isRect(rect), `${what}: a rect ${JSON.stringify(rect)}`);
	assert.ok(rect.x >= -EPS && rect.y >= -EPS && rect.x + rect.w <= 1 + EPS && rect.y + rect.h <= 1 + EPS, `${what}: inside the view ${JSON.stringify(rect)}`);
}

function checkNoOverlap(rects, what) {
	for (let i = 0; i < rects.length; i++) {
		for (let j = i + 1; j < rects.length; j++) {
			assert.equal(overlap(rects[i], rects[j]), 0, `${what}: ${i} and ${j} overlap ${JSON.stringify([rects[i], rects[j]])}`);
		}
	}
}

// in the view's pixels: width / height of a group
const shape = (rect, aspect) => rect.w * aspect / rect.h;

// deterministic pseudo random numbers
function random(seed) {
	return () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
}

// a group's rect as the background page stores it for the overview
function storedRect(w, id) {
	const group = groupsOf(w).find(g => g.id == id);
	const value = group?.sessionStorage?.[b.runtime.id]?.rect;
	return value == undefined ? undefined : JSON.parse(value);
}

function setRect(w, id, rect) {
	const group = b._winValues.get(w).groups.find(g => g.id == id);
	group.sessionStorage = {[b.runtime.id]: {rect: JSON.stringify(rect)}};
}

// what the overview sends
async function message(msg, windowId) {
	const listener = b.runtime.onMessage.listeners[0];
	return listener(msg, {id: b.runtime.id, tab: {windowId}});
}

const arrangedMessages = () => b._log.filter(x => x[0] == 'msg' && x[1].event == 'addon.tabGroups.onArranged').map(x => x[1]);

// existingPanorama() with its groups at known places: Work top left, Fun top
// right, Solo bottom left; Empty in the middle of the bottom right quarter
function placedPanorama() {
	const win = existingPanorama();
	setRect(win.w, 1, {x: 0,   y: 0,   w: 0.5, h: 0.5});
	setRect(win.w, 2, {x: 0.5, y: 0,   w: 0.5, h: 0.5});
	setRect(win.w, 4, {x: 0,   y: 0.5, w: 0.5, h: 0.5});
	setRect(win.w, 3, {x: 0.6, y: 0.6, w: 0.2, h: 0.2});
	return win;
}

export const scenarios = {

	// ---- layout maths ----

	// 1 to 30 groups, several view shapes: inside the view, no overlaps, the
	// whole view used, cells of a sensible shape
	gridFillsTheView() {
		for (const aspect of [16 / 9, 16 / 10, 4 / 3, 1, 0.6, 2.4]) {
			for (let n = 1; n <= 30; n++) {
				const rects = gridLayout(n, {aspect});
				const what = `${n} groups, aspect ${aspect.toFixed(2)}`;
				assert.equal(rects.length, n, what);
				for (const rect of rects) checkInside(rect, what);
				checkNoOverlap(rects, what);
				const area = rects.reduce((sum, r) => sum + r.w * r.h, 0);
				assert.ok(Math.abs(area - 1) < 1e-9, `${what}: fills the view (${area})`);

				const rows = new Set(rects.map(r => r.y.toFixed(9))).size;
				const columns = Math.max(...[...new Set(rects.map(r => r.y.toFixed(9)))].map(y => rects.filter(r => r.y.toFixed(9) == y).length));
				assert.ok(rows * columns >= n && (rows - 1) * columns < n, `${what}: no empty row (${columns}x${rows})`);
				for (const rect of rects) {
					assert.ok(shape(rect, aspect) > 0.3 && shape(rect, aspect) < 5, `${what}: sensible shape ${shape(rect, aspect)}`);
					// cells of one size, except that shorter rows have wider cells
					assert.ok(Math.abs(rect.h - 1 / rows) < 1e-9, `${what}: equal rows`);
					assert.ok(rect.w >= 1 / columns - 1e-9, `${what}: no cell narrower than a column`);
				}
			}
		}
		// a 16:10 view: 1 group fills it, 2 side by side, 4 in a 2x2 grid, 30 in 6x5
		assert.deepEqual(gridLayout(1), [{x: 0, y: 0, w: 1, h: 1}]);
		assert.deepEqual(gridLayout(2).map(r => [r.x, r.y, r.w, r.h]), [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]]);
		assert.deepEqual(gridLayout(4).map(r => [r.x, r.y]), [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]]);
		const thirty = gridLayout(30, {aspect: 16 / 10});
		assert.equal(new Set(thirty.map(r => r.x.toFixed(6))).size, 6);
		assert.equal(new Set(thirty.map(r => r.y.toFixed(6))).size, 5);
		assert.deepEqual(gridLayout(0), []);
	},

	// "give groups with more tabs more room": area by tab count, but no group
	// below half its share, and the view still filled without overlaps
	gridByTabCount() {
		const next = random(7);
		for (let n = 1; n <= 30; n++) {
			for (let k = 0; k < 5; k++) {
				const weights = Array.from({length: n}, () => Math.floor(next() * next() * 200));
				const rects = gridLayout(n, {aspect: 1.6, weights});
				const what = `${n} groups, weights ${weights}`;
				for (const rect of rects) checkInside(rect, what);
				checkNoOverlap(rects, what);
				const area = rects.reduce((sum, r) => sum + r.w * r.h, 0);
				assert.ok(Math.abs(area - 1) < 1e-9, `${what}: fills the view`);

				const equal = gridLayout(n, {aspect: 1.6});
				rects.forEach((rect, i) => {
					// same rows as without weights, never squeezed below half of them
					assert.ok(rect.h >= equal[i].h / 2 - 1e-9 && rect.w >= equal[i].w / 2 - 1e-9, `${what}: group ${i} keeps half its room`);
				});
				// in a row, more tabs never means less room
				rects.forEach((a, i) => rects.forEach((b, j) => {
					if (Math.abs(a.y - b.y) < 1e-9 && weights[i] > weights[j]) {
						assert.ok(a.w >= b.w - 1e-9, `${what}: ${i} (${weights[i]} tabs) at least as wide as ${j} (${weights[j]})`);
					}
				}));
			}
		}
		// without limits hit, the area is proportional to the tab count
		const rects = gridLayout(4, {aspect: 1.6, weights: [3, 2, 2, 1]});
		const areas = rects.map(r => r.w * r.h);
		assert.ok(Math.abs(areas[0] / areas[3] - 3) < 1e-9 && Math.abs(areas[1] / areas[3] - 2) < 1e-9, 'areas ' + areas);
		// empty groups count as one tab
		assert.deepEqual(gridLayout(3, {weights: [0, 0, 0]}), gridLayout(3, {weights: [1, 1, 1]}));
		// minimum sizes
		assert.deepEqual(distribute(1, [10, 1, 1], 0.2).map(x => +x.toFixed(9)), [0.6, 0.2, 0.2]);
		assert.deepEqual(distribute(1, [10, 1, 1], 0.5).map(x => +x.toFixed(9)), [0.333333333, 0.333333333, 0.333333333]);
	},

	// arranging keeps the reading order of the groups' places, and arranging
	// again changes nothing
	stableOrder() {
		for (let n = 1; n <= 30; n++) {
			const rects = gridLayout(n, {aspect: 1.6});
			const items = rects.map((rect, id) => ({id, rect}));
			assert.deepEqual(readingOrder(items).map(item => item.id), items.map(item => item.id), `${n}: a grid reads in order`);
			// shuffled input: same order
			const shuffled = items.slice().sort((a, b) => ((a.id * 7919) % 31) - ((b.id * 7919) % 31));
			assert.deepEqual(readingOrder(shuffled).map(item => item.id), items.map(item => item.id), `${n}: shuffled`);

			const weights = Array.from({length: n}, (_, i) => (i * 37) % 11);
			const weighted = gridLayout(n, {aspect: 1.6, weights}).map((rect, id) => ({id, rect}));
			assert.deepEqual(readingOrder(weighted).map(item => item.id), items.map(item => item.id), `${n}: a weighted grid reads in order`);
		}

		// a hand-made layout: a tall group on the left, two stacked on the
		// right, one small group a bit lower than the top row, one not placed
		const items = [
			{id: 'notPlaced'},
			{id: 'bottomRight', rect: {x: 0.6, y: 0.5, w: 0.4, h: 0.5}},
			{id: 'tallLeft',    rect: {x: 0,   y: 0,   w: 0.3, h: 1}},
			{id: 'topRight',    rect: {x: 0.6, y: 0,   w: 0.4, h: 0.5}},
			{id: 'middle',      rect: {x: 0.32, y: 0.05, w: 0.25, h: 0.3}},
		];
		assert.deepEqual(readingOrder(items).map(item => item.id), ['tallLeft', 'middle', 'topRight', 'bottomRight', 'notPlaced']);
		// equal places keep the given order
		const same = [{id: 1, rect: {x: 0, y: 0, w: 1, h: 1}}, {id: 2, rect: {x: 0, y: 0, w: 1, h: 1}}];
		assert.deepEqual(readingOrder(same).map(item => item.id), [1, 2]);
		assert.deepEqual(readingOrder(same.slice().reverse()).map(item => item.id), [2, 1]);
	},

	// a new group goes in the largest free area, top left first
	freeSpotSearch() {
		assert.deepEqual(freeSpot([]), {x: 0, y: 0, ...DEFAULT_SIZE}, 'empty view: the old default place');
		assert.deepEqual(freeSpot([{x: 0, y: 0, w: 0.5, h: 0.5}]), {x: 0.5, y: 0, w: 0.5, h: 0.5});
		assert.deepEqual(freeSpot([{x: 0, y: 0, w: 1, h: 0.5}]), {x: 0, y: 0.5, w: 0.5, h: 0.5});
		// the largest free area wins over the first one
		assert.deepEqual(freeSpot([{x: 0, y: 0, w: 0.8, h: 0.5}, {x: 0, y: 0.5, w: 0.3, h: 0.5}]), {x: 0.3, y: 0.5, w: 0.5, h: 0.5});
		// a free area smaller than the default size is filled
		assert.deepEqual(freeSpot([{x: 0, y: 0, w: 0.7, h: 1}]), {x: 0.7, y: 0, w: 0.30000000000000004, h: 0.5});
		// the old centre default no longer covers a centred group
		const centre = {x: 0.3, y: 0.3, w: 0.4, h: 0.4};
		assert.equal(overlap(freeSpot([centre]), centre), 0);
		// rects partly outside the view, and invalid ones, are handled
		checkInside(freeSpot([{x: -0.2, y: 0.5, w: 0.5, h: 0.8}, {}, null, {x: 0, y: 0, w: 0, h: 1}]), 'outside');

		// random layouts with room left: never an overlap
		const next = random(42);
		for (let k = 0; k < 300; k++) {
			let rects = [];
			for (let i = 0; i < 1 + k % 12; i++) {
				const w = 0.05 + next() * 0.4, h = 0.05 + next() * 0.4;
				const rect = {x: next() * (1 - w), y: next() * (1 - h), w, h};
				if (rects.every(r => overlap(r, rect) == 0)) rects.push(rect);
			}
			const spot = freeSpot(rects);
			checkInside(spot, 'random');
			assert.ok(spot.w >= MIN_FREE.w - EPS && spot.h >= MIN_FREE.h - EPS, 'at least the minimum size');
			assert.ok(spot.w <= DEFAULT_SIZE.w + EPS && spot.h <= DEFAULT_SIZE.h + EPS, 'at most the default size');
			// it overlaps only when no free area of the minimum size exists
			const overlaps = rects.some(r => overlap(r, spot) > 0);
			if (overlaps) {
				for (let x = 0; x <= 1 - MIN_FREE.w + EPS; x += 0.01) for (let y = 0; y <= 1 - MIN_FREE.h + EPS; y += 0.01) {
					const probe = {x, y, w: MIN_FREE.w, h: MIN_FREE.h};
					assert.ok(rects.some(r => overlap(r, probe) > 0), `there was room at ${x}, ${y}: ${JSON.stringify({rects, spot})}`);
				}
			}
		}

		// a full view: no group disappears under the new one
		for (let n = 1; n <= 30; n++) {
			const rects = gridLayout(n, {aspect: 1.6});
			const spot = freeSpot(rects);
			checkInside(spot, `full ${n}`);
			for (const rect of rects) {
				assert.ok(overlap(rect, spot) < rect.w * rect.h - 1e-6, `full ${n}: a group is hidden ${JSON.stringify({rect, spot})}`);
			}
		}

		// groups without a place get one each, without overlaps while there's room
		const placed = placeMissing([undefined, {x: 0, y: 0, w: 0.5, h: 0.5}, undefined, {}]);
		placed.forEach(rect => checkInside(rect, 'placeMissing'));
		checkNoOverlap(placed, 'placeMissing');
		assert.deepEqual(placed[1], {x: 0, y: 0, w: 0.5, h: 0.5}, 'placed groups stay');
		assert.deepEqual(placed.map(r => [r.x, r.y]), [[0.5, 0], [0, 0], [0, 0.5], [0.5, 0.5]], 'the free quarters, top left first');
	},

	// ---- background page ----

	// groups created from the overview get a place that covers no other group
	async newGroupsDontOverlap() {
		setup();
		const {w} = placedPanorama();
		await boot();
		const before = [1, 2, 3, 4].map(id => storedRect(w, id));

		const created = await message({action: 'browser.tabGroups.create'}, w);
		await sleep(300);
		const rect = storedRect(w, created.id);
		checkInside(rect, 'new group');
		for (const other of before) assert.equal(overlap(rect, other), 0, `new group ${JSON.stringify(rect)} covers ${JSON.stringify(other)}`);
		assert.ok(rect.x >= 0.5 && rect.y >= 0.5, 'in the free bottom right quarter');

		// more groups: none covers another while there's room
		const second = await message({action: 'browser.tabGroups.create'}, w);
		await sleep(300);
		const rects = [1, 2, 3, 4, created.id, second.id].map(id => storedRect(w, id));
		rects.forEach(r => checkInside(r, 'groups'));
		checkNoOverlap(rects, 'after a second new group');
		assert.deepEqual([1, 2, 3, 4].map(id => storedRect(w, id)), before, 'other groups not moved');
	},

	// a native group made in the tab strip, and a group of a new window
	async adoptedAndNewWindowGroups() {
		setup();
		const {w, a} = placedPanorama();
		await boot();
		const tab = b._addTab(w).id;
		b.tabs.onCreated.fire(b._tabs.find(t => t.id == tab));
		await sleep(300);
		b._userGroup([tab], undefined, 'From the tab strip');
		await sleep(1000);
		const adopted = groupsOf(w).find(g => g.title == 'From the tab strip');
		assert.ok(adopted, 'adopted');
		const rect = storedRect(w, adopted.id);
		checkInside(rect, 'adopted');
		for (const id of [1, 2, 3, 4]) assert.equal(overlap(rect, storedRect(w, id)), 0, 'adopted group covers group ' + id);

		const w2 = b._addWindow();
		await sleep(1500);
		assert.equal(groupsOf(w2).length, 1);
		assert.deepEqual(storedRect(w2, groupsOf(w2)[0].id), {x: 0, y: 0, ...DEFAULT_SIZE}, 'first group of a window: the old default');
	},

	// "Arrange groups": a grid in the reading order of the groups' places,
	// saved with the groups, and sent to the overview
	async arrangeGroups() {
		setup();
		const {w} = existingPanorama();
		// Fun top left, Solo top right (a bit lower), Work bottom, Empty not placed
		setRect(w, 2, {x: 0.05, y: 0.02, w: 0.3, h: 0.3});
		setRect(w, 4, {x: 0.5, y: 0.1, w: 0.4, h: 0.5});
		setRect(w, 1, {x: 0.2, y: 0.5, w: 0.6, h: 0.45});
		await boot();
		b._log.length = 0;

		const result = await message({action: 'addon.tabGroups.arrange', windowId: w, view: {aspect: 1.6}}, w);
		assert.deepEqual(result.map(g => g.id), [2, 4, 1, 3], 'reading order, unplaced last');
		const rects = result.map(g => g.rect);
		assert.deepEqual(rects, gridLayout(4, {aspect: 1.6}));

		// saved with the groups (window session value, so restarts and backups keep it)
		for (const {id, rect} of result) assert.deepEqual(storedRect(w, id), rect, 'saved ' + id);
		const fromOverview = await message({action: 'browser.sessions.getGroupValue', groupId: 2, key: 'rect'}, w);
		assert.deepEqual(fromOverview, rects[0], 'what the overview reads');

		// the overview is told
		await sleep(50);
		const sent = arrangedMessages();
		assert.equal(sent.length, 1);
		assert.equal(sent[0].windowId, w);
		assert.deepEqual(sent[0].groups, result);

		// again: nothing changes
		const again = await message({action: 'addon.tabGroups.arrange', windowId: w, view: {aspect: 1.6}}, w);
		assert.deepEqual(again, result, 'stable');

		// a backup has the arranged places
		const backup = await import(SRC + 'backup.js');
		const data = await backup.create();
		assert.deepEqual(data.windows[0].tabGroups.map(g => [g.title, g.rect]).sort(), result.map(g => [groupsOf(w).find(x => x.id == g.id).title, g.rect]).sort());
	},

	// the menus (overview context menu, toolbar button) arrange for the size the overview reported
	async arrangeFromMenu() {
		setup();
		const {w} = existingPanorama();
		setRect(w, 2, {x: 0.05, y: 0.02, w: 0.3, h: 0.3});
		setRect(w, 4, {x: 0.5, y: 0.1, w: 0.4, h: 0.5});
		setRect(w, 1, {x: 0.2, y: 0.5, w: 0.6, h: 0.45});
		await boot();
		await message({action: 'addon.tabGroups.setViewSize', windowId: w, view: {aspect: 1.6}}, w);
		b._log.length = 0;

		const tab = b._tabs.find(t => t.windowId == w);
		for (const f of b.menus.onClicked.listeners) await f({menuItemId: 'arrangeGroupsView'}, {id: tab.id, windowId: w});
		await sleep(100);

		const expected = gridLayout(4, {aspect: 1.6});
		assert.deepEqual([2, 4, 1, 3].map(id => storedRect(w, id)), expected, 'grid for the reported view size');
		assert.equal(arrangedMessages().length, 1, 'the overview is told');
	},

	// option "arrangeByTabCount": Work (3 tabs) gets more room than Solo (1)
	async arrangeByTabCount() {
		setup();
		const {w} = placedPanorama();
		b._storage.arrangeByTabCount = true;
		await boot();
		const result = await message({action: 'addon.tabGroups.arrange', windowId: w, view: {aspect: 1.6}}, w);
		const area = (id) => { const r = result.find(g => g.id == id).rect; return r.w * r.h; };
		assert.deepEqual(result.map(g => g.id), [1, 2, 4, 3]);
		assert.ok(area(1) > area(2) && area(2) > area(4), `areas ${[1, 2, 3, 4].map(area)}`);
		assert.ok(Math.abs(area(4) - area(3)) < 1e-9, 'an empty group gets as much as a group of one tab');
		checkNoOverlap(result.map(g => g.rect), 'by tab count');
	},

	// option "autoArrangeGroups": groups added or removed re-arrange the
	// window, new ones last
	async autoArrange() {
		setup();
		const {w} = placedPanorama();
		b._storage.autoArrangeGroups = true;
		await boot();

		const created = await message({action: 'browser.tabGroups.create'}, w);
		await sleep(300);
		const ids = [1, 2, 4, 3, created.id];
		assert.deepEqual(ids.map(id => storedRect(w, id)), gridLayout(5, {aspect: 16 / 10}), 'arranged, the new group last');

		await message({action: 'browser.tabGroups.remove', groupId: 2}, w);
		await sleep(300);
		assert.deepEqual([1, 4, 3, created.id].map(id => storedRect(w, id)), gridLayout(4, {aspect: 16 / 10}), 'arranged after removing a group');
	},

	// without the option, nothing moves when groups come and go
	async noAutoArrangeByDefault() {
		setup();
		const {w} = placedPanorama();
		await boot();
		const before = [1, 3, 4].map(id => storedRect(w, id));
		await message({action: 'browser.tabGroups.create'}, w);
		await message({action: 'browser.tabGroups.remove', groupId: 2}, w);
		await sleep(300);
		assert.deepEqual([1, 3, 4].map(id => storedRect(w, id)), before);
		assert.equal(arrangedMessages().length, 0);
	},

	// backups: groups keep their saved places; groups without one get a
	// place that covers no other group
	async backupPlaces() {
		setup();
		existingPanorama();
		await boot();
		const backup = await import(SRC + 'backup.js');
		const tabs = (n) => Array.from({length: n}, (_, i) => ({url: 'https://example.org/' + n + i, title: 'x', cookieStoreId: 'firefox-default'}));
		const kept = {x: 0.1, y: 0.2, w: 0.3, h: 0.4};
		await backup.open({file: {type: 'panoramaView', version: 2}, windows: [{pinnedTabs: [], tabGroups: [
			{title: 'A', color: 'red', rect: kept, tabs: tabs(2)},
			{title: 'B', color: 'blue', rect: {}, tabs: tabs(1)},
			{title: 'C', color: 'blue', tabs: tabs(1)},
		]}]});
		await sleep(1500);
		const w = Math.max(...b._tabs.map(t => t.windowId));
		const groups = groupsOf(w);
		assert.deepEqual(groups.map(g => g.title), ['A', 'B', 'C']);
		const rects = groups.map(g => storedRect(w, g.id));
		assert.deepEqual(rects[0], kept, 'saved place kept');
		rects.forEach(r => checkInside(r, 'restored'));
		checkNoOverlap(rects, 'restored groups');

		// a backup of groups never shown in the overview has places that don't overlap
		const data = await backup.create();
		const first = data.windows.find(win => win.tabGroups.some(g => g.title == 'Work'));
		checkNoOverlap(first.tabGroups.map(g => g.rect), 'backup of unplaced groups');
	},
};
