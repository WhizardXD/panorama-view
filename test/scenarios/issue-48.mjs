// Issue #48: click a group to switch to it. The overview sends
// 'addon.tabGroups.activate'; the background picks the group's most recently
// used tab.

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, pv, groupsOf, dump} from '../lib.mjs';

async function message(msg) {
	const listener = b.runtime.onMessage.listeners[0];
	return listener(msg, {id: b.runtime.id});
}

function makeWindow() {
	const w = b._addWindow();
	const a = [b._tabs[0].id, b._addTab(w).id, b._addTab(w).id];
	const c = [b._addTab(w).id, b._addTab(w).id, b._addTab(w).id];
	const act = b._tabs.find(t => t.id == a[0]); act.active = true;
	const ids = [1, 2, 3];
	b._winValues.set(w, {groups: [
		{id: ids[0], title: 'A', color: 'red',  windowId: w, cookieStoreId: 'firefox-default', sessionStorage: {}, lastAccessed: 5},
		{id: ids[1], title: 'B', color: 'blue', windowId: w, cookieStoreId: 'firefox-default', sessionStorage: {}, lastAccessed: 6},
		{id: ids[2], title: 'Empty', color: 'green', windowId: w, cookieStoreId: 'firefox-default', sessionStorage: {}, lastAccessed: 4},
	], activeGroup: ids[0]});
	for (const id of a) b._tabValues.set(id, {groupId: ids[0]});
	for (const id of c) b._tabValues.set(id, {groupId: ids[1]});
	return {w, a, c, ids};
}

export const scenarios = {
	async activateMostRecent() {
		setup();
		const {w, a, c, ids} = makeWindow();
		b._tabs.find(t => t.id == c[0]).lastAccessed = 1000;
		b._tabs.find(t => t.id == c[1]).lastAccessed = 3000;
		b._tabs.find(t => t.id == c[2]).lastAccessed = 2000;
		await boot();
		await sleep(400);
		console.log(dump());
		assert.equal(await message({action: 'addon.tabGroups.activate', groupId: ids[1]}), true);
		await sleep(600);
		console.log(dump());
		assert.equal(b._tabs.find(t => t.active && t.windowId == w).id, c[1], 'most recently used tab');
		assert.equal(b._winValues.get(w).activeGroup, ids[1], 'group is active');
	},
	async activateHiddenGroup() {
		setup();
		const {w, a, c, ids} = makeWindow();
		for (const id of c) b._tabs.find(t => t.id == id).hidden = true;
		for (const t of b._tabs) t.lastAccessed = 100;
		b._tabs.find(t => t.id == c[0]).lastAccessed = 5000;
		await boot();
		await sleep(400);
		await message({action: 'addon.tabGroups.activate', groupId: ids[1]});
		await sleep(600);
		console.log(dump());
		assert.equal(b._tabs.find(t => t.active && t.windowId == w).id, c[0]);
		for (const id of c) assert.ok(!b._tabs.find(t => t.id == id).hidden, 'shown');
		for (const id of a) assert.ok(b._tabs.find(t => t.id == id).hidden, 'old group hidden');
	},
	async activateEmptyGroupOpensTab() {
		setup();
		const {w, ids} = makeWindow();
		await boot();
		await sleep(400);
		await message({action: 'addon.tabGroups.activate', groupId: ids[2]});
		await sleep(600);
		console.log(dump());
		assert.equal(b._tabs.filter(t => pv(t.id) == ids[2]).length, 1, 'one new tab in the group');
		const active = b._tabs.find(t => t.active && t.windowId == w);
		assert.equal(pv(active.id), ids[2], 'new tab is in the empty group');
		assert.equal(b._winValues.get(w).activeGroup, ids[2]);
	},
	async unknownGroup() {
		setup();
		makeWindow();
		await boot();
		const before = b._tabs.length;
		assert.equal(await message({action: 'addon.tabGroups.activate', groupId: 999}), false);
		assert.equal(b._tabs.length, before);
	},
};
