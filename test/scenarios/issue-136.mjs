// Issue #136: reorder / renumber groups. The window's group list is the group
// order: "Next/Previous Tab Group" follow it (wrapping), it can be changed
// (move a group, sort by position in the overview, drag a native group in the
// tab bar), and the tab bar shows native groups in the same order.

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, pv, groupsOf, existingPanorama, SRC} from '../lib.mjs';

import * as order from '../../src/background/groupOrder.js';
import {orderInfo, stepIndex} from '../../src/panorama/js/groupNumbers.js';

const ids = (w) => groupsOf(w).map(group => group.id);

// Panorama group IDs of the native groups, in tab-bar order
function stripOrder(w) {
	let native = [];
	for (const t of b._tabs.filter(t => t.windowId == w)) {
		if (t.groupId != -1 && !native.includes(t.groupId)) native.push(t.groupId);
	}
	return native.map(n => pv(b._tabs.find(t => t.groupId == n).id));
}

// every native group's tabs are next to each other
function contiguous(w) {
	const seen = new Set();
	let last = undefined;
	for (const t of b._tabs.filter(t => t.windowId == w)) {
		if (t.groupId != last) {
			if (t.groupId != -1 && seen.has(t.groupId)) return false;
			seen.add(t.groupId);
			last = t.groupId;
		}
	}
	return true;
}

const nativeIdOf = (groupId) => b._tabs.find(t => pv(t.id) == groupId && t.groupId != -1).groupId;
const groupMoves = () => b._log.filter(x => x[0] == 'gmove').length;

// stored group order differs from creation order
function storeOrder(w, groupIds) {
	const stored = b._winValues.get(w).groups;
	b._winValues.get(w).groups = groupIds.map(id => stored.find(group => group.id == id));
}

async function command(name) {
	const {handleCommands} = await import(SRC + 'commands.js');
	await handleCommands(name);
	await sleep(150);
}

// sends a message to the background page like the overview does
async function sendAction(message, windowId) {
	let response;
	for (const listener of b.runtime.onMessage.listeners) {
		const r = listener(message, {id: b.runtime.id, tab: {windowId: windowId}});
		if (r !== undefined) response = r;
	}
	return response;
}

export const scenarios = {
	async pureOrder() {
		assert.equal(order.adjacent([2, 4, 1], 4, 1), 1);
		assert.equal(order.adjacent([2, 4, 1], 1, 1), 2, 'next wraps');
		assert.equal(order.adjacent([2, 4, 1], 2, -1), 1, 'previous wraps');
		assert.equal(order.adjacent([2, 4, 1], 99, 1), 2, 'unknown active: first');
		assert.equal(order.adjacent([2, 4, 1], 99, -1), 1, 'unknown active: last');
		assert.equal(order.adjacent([], 1, 1), undefined);

		assert.deepEqual(order.moveTo([1, 2, 3, 4], 4, 0), [4, 1, 2, 3]);
		assert.deepEqual(order.moveTo([1, 2, 3, 4], 1, 2), [2, 3, 1, 4]);
		assert.deepEqual(order.moveTo([1, 2, 3, 4], 2, -1), [1, 3, 4, 2]);
		assert.deepEqual(order.moveTo([1, 2, 3, 4], 2, 99), [1, 3, 4, 2]);
		assert.deepEqual(order.moveTo([1, 2, 3], 9, 0), [1, 2, 3]);

		assert.deepEqual(order.applyOrder([1, 2, 3, 4], [3, 1]), [3, 1, 2, 4]);
		assert.deepEqual(order.applyOrder([1, 2], [2, 9, 2, 1]), [2, 1]);

		assert.equal(order.relativeOrderChanged([1, 2, 3], [1, 3]), false);
		assert.equal(order.relativeOrderChanged([1, 2, 3], [3, 4, 1]), true);
	},

	async pureReadingOrder() {
		const r = (x, y, w = 0.3, h = 0.3) => ({x, y, w, h});
		// a 2x2 grid, slightly misaligned, listed in another order
		assert.deepEqual(order.readingOrder([
			{id: 1, rect: r(0.5, 0.02)},
			{id: 2, rect: r(0, 0.5)},
			{id: 3, rect: r(0, 0)},
			{id: 4, rect: r(0.52, 0.51)},
		]), [3, 1, 2, 4]);
		// a tall group on the left, two stacked on the right
		assert.deepEqual(order.readingOrder([
			{id: 1, rect: r(0.5, 0.5, 0.5, 0.5)},
			{id: 2, rect: r(0.5, 0, 0.5, 0.5)},
			{id: 3, rect: r(0, 0, 0.5, 1)},
		]), [3, 2, 1]);
		// groups without a position go last; groups at the same spot keep their order
		assert.deepEqual(order.readingOrder([
			{id: 1, rect: undefined},
			{id: 2, rect: r(0, 0)},
			{id: 3, rect: r(0, 0)},
			{id: 4, rect: {x: 0.5}},
		]), [2, 3, 1, 4]);
	},

	async pureStripMerge() {
		// group 4 dragged to the start of the tab bar; 3 has no native group (empty)
		assert.deepEqual(order.mergeStripOrder([1, 2, 3, 4], [4, 1, 2], new Set([4])), [4, 1, 2, 3]);
		// group 1 dragged after group 2: it goes right after 2, the empty group 3 keeps its place
		assert.deepEqual(order.mergeStripOrder([1, 2, 3, 4], [2, 1, 4], new Set([1])), [2, 1, 3, 4]);
		// same tab bar, but Firefox reported group 2 as moved
		assert.deepEqual(order.mergeStripOrder([1, 2, 3, 4], [2, 1, 4], new Set([2])), [2, 1, 3, 4]);
		// group 1 dragged to the end
		assert.deepEqual(order.mergeStripOrder([3, 1, 2, 4], [2, 4, 1], new Set([1])), [3, 2, 4, 1]);
		// nothing moved
		assert.deepEqual(order.mergeStripOrder([1, 2, 3], [1, 3]), [1, 2, 3]);

		// moves only go towards the start, each before another group
		assert.deepEqual(order.planMoves([1, 2, 4], [4, 1, 2]), [{id: 4, before: 1}]);
		assert.deepEqual(order.planMoves([1, 2, 4], [2, 1, 4]), [{id: 2, before: 1}]);
		assert.deepEqual(order.planMoves([1, 2, 4], [1, 2, 4]), []);
		const current = [1, 2, 3, 4], desired = [4, 3, 2, 1];
		let simulated = current.slice();
		for (const {id, before} of order.planMoves(current, desired)) {
			simulated.splice(simulated.indexOf(id), 1);
			simulated.splice(simulated.indexOf(before), 0, id);
		}
		assert.deepEqual(simulated, desired);
	},

	async pureGroupNumbers() {
		const info = orderInfo([4, 1, 2]);
		assert.deepEqual(info.get(4), {index: 0, number: 1, total: 3, first: true, last: false});
		assert.deepEqual(info.get(2), {index: 2, number: 3, total: 3, first: false, last: true});
		assert.equal(stepIndex([4, 1, 2], 1, -1), 0);
		assert.equal(stepIndex([4, 1, 2], 1, 1), 2);
		assert.equal(stepIndex([4, 1, 2], 4, -1), undefined, 'first group can not move earlier');
		assert.equal(stepIndex([4, 1, 2], 2, 1), undefined, 'last group can not move later');
		assert.equal(stepIndex([4, 1, 2], 9, 1), undefined);
	},

	// existing users: next/previous follow the stored list, which isn't changed at startup
	async nextPreviousFollowStoredOrder() {
		setup();
		const {w, a, c, d} = existingPanorama();
		// without the empty group 3 (switching to an empty group is a separate matter)
		b._winValues.get(w).groups = b._winValues.get(w).groups.filter(group => group.id != 3);
		storeOrder(w, [2, 4, 1]);
		await boot();
		assert.deepEqual(ids(w), [2, 4, 1], 'stored order kept at startup');

		const active = () => b._winValues.get(w).activeGroup;
		const activeTabGroup = () => pv(b._tabs.find(t => t.active).id);

		await command('next_group');
		assert.equal(active(), 2, 'next wraps from the last group to the first');
		assert.equal(activeTabGroup(), 2);
		await command('next_group');
		assert.equal(active(), 4);
		assert.equal(activeTabGroup(), 4);
		await command('previous_group');
		assert.equal(active(), 2);
		await command('previous_group');
		assert.equal(active(), 1, 'previous wraps from the first group to the last');
		assert.equal(activeTabGroup(), 1);
	},

	// Next/Previous onto an empty group opens a tab in it (it used to throw)
	async nextOntoEmptyGroup() {
		setup();
		const {w} = existingPanorama();
		await boot();
		assert.deepEqual(ids(w), [1, 2, 3, 4]);
		await command('next_group'); // 1 -> 2
		await command('next_group'); // 2 -> 3 "Empty"
		await sleep(300);
		assert.equal(b._winValues.get(w).activeGroup, 3);
		const tab = b._tabs.find(t => t.active && t.windowId == w);
		assert.equal(pv(tab.id), 3, 'a new active tab in the empty group');
		assert.equal(tab.hidden, false);
	},

	async moveGroupPersistsAndChangesNext() {
		setup();
		const {w} = existingPanorama();
		await boot();
		assert.deepEqual(ids(w), [1, 2, 3, 4]);

		const {addon} = await import(SRC + 'addon.js');
		await addon.tabGroups.move(4, {index: 1});
		assert.deepEqual(ids(w), [1, 4, 2, 3], 'saved in the window session value');
		assert.deepEqual((await addon.tabGroups.query({windowId: w})).map(g => g.id), [1, 4, 2, 3]);

		const moved = b._log.filter(x => x[0] == 'msg' && x[1].event == 'browser.tabGroups.onMoved');
		assert.ok(moved.some(x => x[1].groupId == 4 && x[1].moveInfo.fromIndex == 3 && x[1].moveInfo.toIndex == 1 && x[1].moveInfo.windowId == w), 'overview is told');

		await command('next_group');
		assert.equal(b._winValues.get(w).activeGroup, 4, 'next follows the new order');

		// moved by the overview's buttons (message action)
		await sendAction({action: 'browser.tabGroups.move', groupId: 2, info: {index: 0}}, w);
		assert.deepEqual(ids(w), [2, 1, 4, 3]);

		// keyboard commands move the active group (4) without wrapping
		await command('move_group_later');
		assert.deepEqual(ids(w), [2, 1, 3, 4]);
		await command('move_group_later');
		assert.deepEqual(ids(w), [2, 1, 3, 4], 'last group stays last');
		await command('move_group_earlier');
		assert.deepEqual(ids(w), [2, 1, 4, 3]);
	},

	// after a restart the saved order is the order, and the tab bar follows it
	async restartKeepsOrderAndTabBarFollows() {
		setup();
		const {w, a, c, d} = existingPanorama();
		// Firefox restored the native groups in creation order; the saved order differs
		b._userGroup(a, undefined, 'Work'); b._userGroup(c, undefined, 'Fun'); b._userGroup(d, undefined, 'Solo');
		storeOrder(w, [4, 1, 2, 3]);
		await sleep(10);
		await boot();
		await sleep(300);
		assert.deepEqual(ids(w), [4, 1, 2, 3], 'order not changed at startup');
		assert.deepEqual(stripOrder(w), [4, 1, 2], 'tab bar follows the saved order');
		assert.ok(contiguous(w));
		assert.equal(b._log.filter(x => x[0] == 'group').length, 0, 'no regrouping');

		// settled: no more moves
		const n = groupMoves();
		await sleep(500);
		assert.equal(groupMoves(), n, 'no feedback loop');
	},

	async nativeOrderFollowsMoves() {
		setup();
		const {w} = existingPanorama();
		await boot();
		await sleep(300);
		assert.deepEqual(stripOrder(w), [1, 2, 4]);
		const before = groupMoves();

		const {addon} = await import(SRC + 'addon.js');
		await addon.tabGroups.move(4, {index: 0});
		await sleep(400);
		assert.deepEqual(ids(w), [4, 1, 2, 3]);
		assert.deepEqual(stripOrder(w), [4, 1, 2], 'tab bar follows');
		assert.ok(contiguous(w));

		await addon.tabGroups.move(4, {index: -1});
		await sleep(400);
		assert.deepEqual(ids(w), [1, 2, 3, 4]);
		assert.deepEqual(stripOrder(w), [1, 2, 4]);

		await addon.tabGroups.move(1, {index: 2});
		await sleep(400);
		assert.deepEqual(ids(w), [2, 3, 1, 4]);
		assert.deepEqual(stripOrder(w), [2, 1, 4]);
		assert.ok(contiguous(w));

		// our own moves fire tabGroups.onMoved, but don't change Panorama View's order back
		const n = groupMoves();
		assert.ok(n > before);
		await sleep(500);
		assert.equal(groupMoves(), n, 'settled');
		assert.deepEqual(ids(w), [2, 3, 1, 4]);
	},

	async groupMovedInTabBar() {
		setup();
		const {w} = existingPanorama();
		await boot();
		await sleep(300);

		// the user drags "Solo" to the start of the tab bar
		b._userMoveGroup(nativeIdOf(4), 0);
		await sleep(400);
		assert.deepEqual(ids(w), [4, 1, 2, 3], 'Panorama View takes the tab-bar order');
		assert.deepEqual(stripOrder(w), [4, 1, 2]);
		assert.ok(b._log.some(x => x[0] == 'msg' && x[1].event == 'browser.tabGroups.onMoved' && x[1].groupId == 4), 'overview is told');

		// then "Work" to the end
		b._userMoveGroup(nativeIdOf(1), -1);
		await sleep(400);
		assert.deepEqual(ids(w), [4, 2, 1, 3]);
		assert.deepEqual(stripOrder(w), [4, 2, 1]);

		assert.equal(groupMoves(), 0, 'the tab bar is not moved back');

		await command('previous_group');
		assert.equal(b._winValues.get(w).activeGroup, 2, 'previous follows (1 -> 2)');
	},

	// a group that gets a new native group somewhere else doesn't count as moved
	async newNativeGroupIsNotAMove() {
		setup();
		const {w, d} = existingPanorama();
		await boot();
		await sleep(300);
		// Firefox creates a new native group where its tab is (here: the start
		// of the tab bar), and onMoved fires as well, as a worst case
		const group = b.tabs.group;
		b.tabs.group = async (info) => {
			const id = await group(info);
			if (info.groupId == undefined) {
				b._userMoveGroup(id, 0);
				await sleep(5); // onMoved arrives before the call returns
			}
			return id;
		};
		// the user drags Solo's only tab out of its group to the start: the native group goes away
		await b.tabs.move(d[0], {index: 0});
		await sleep(400);
		assert.deepEqual(ids(w), [1, 2, 3, 4], 'order unchanged');
		assert.deepEqual(stripOrder(w), [1, 2, 4], 'regrouped tab is put back in order');
		assert.ok(contiguous(w));
	},

	async sortByPosition() {
		setup();
		const {w} = existingPanorama();
		await boot();
		await sleep(300);
		const {addon} = await import(SRC + 'addon.js');
		const set = (id, rect) => addon.tabGroups.setGroupValue(id, 'rect', rect, b.runtime.id);
		await set(1, {x: 0.5, y: 0.02, w: 0.5, h: 0.5});
		await set(2, {x: 0, y: 0.5, w: 0.5, h: 0.5});
		await set(4, {x: 0, y: 0, w: 0.5, h: 0.5});
		// group 3 was never shown in the overview: no position, goes last

		// toolbar button menu: "Sort Groups by Position"
		b.menus.onClicked.fire({menuItemId: 'sortGroupsByPosition'}, {windowId: w});
		await sleep(400);
		assert.deepEqual(ids(w), [4, 1, 2, 3]);
		assert.deepEqual(stripOrder(w), [4, 1, 2], 'tab bar follows');
		assert.ok(contiguous(w));

		await command('next_group');
		assert.equal(b._winValues.get(w).activeGroup, 2, 'next follows the sorted order (1 -> 2)');
	},

	async withoutNativeGroups() {
		setup({nativeGroups: false});
		const {w} = existingPanorama();
		await boot();
		const {addon} = await import(SRC + 'addon.js');
		await addon.tabGroups.move(2, {index: 0});
		assert.deepEqual(ids(w), [2, 1, 3, 4]);
		await command('previous_group');
		assert.equal(b._winValues.get(w).activeGroup, 2);
	},
};
