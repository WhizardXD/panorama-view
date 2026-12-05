// #148: a closed window's groups and tabs can be recovered from the options
// page, even when Firefox can't restore the window anymore

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, pv, groupsOf, dump, existingPanorama, SRC} from '../lib.mjs';

// a window with Panorama View data: groups 5 "Mail" (2 tabs) and 6 "News"
// (2 tabs, active), plus a pinned tab
function secondWindow(ids = [5, 6]) {
	const w = b._addWindow();
	const pinned = b._tabs.find(t => t.windowId == w);
	pinned.pinned = true; pinned.active = false;
	const mail = [b._addTab(w, {url: `https://mail.example/${w}/1`, title: 'm1'}).id, b._addTab(w, {url: `https://mail.example/${w}/2`, title: 'm2'}).id];
	const news = [b._addTab(w, {url: `https://news.example/${w}/1`, title: 'n1', active: true}).id, b._addTab(w, {url: `https://news.example/${w}/2`, title: 'n2'}).id];
	for (const id of mail) b._tabs.find(t => t.id == id).hidden = true;
	b._winValues.set(w, {groups: [
		{id: ids[0], title: 'Mail', color: 'red', windowId: w, cookieStoreId: 'firefox-default', sessionStorage: {}, lastAccessed: 5},
		{id: ids[1], title: 'News', color: 'blue', windowId: w, cookieStoreId: 'firefox-default', sessionStorage: {}, lastAccessed: 6},
	], activeGroup: ids[1]});
	b._tabValues.set(pinned.id, {groupId: -1});
	for (const id of mail) b._tabValues.set(id, {groupId: ids[0]});
	for (const id of news) b._tabValues.set(id, {groupId: ids[1]});
	return {w, pinned: pinned.id, mail, news};
}

const closedList = () => b._storage.closedWindows || [];

// what the options page sends
async function message(msg) {
	const listener = b.runtime.onMessage.listeners[0];
	return listener(msg, {id: b.runtime.id});
}

// boots, waits for the first snapshots, closes the window
async function bootAndClose(win) {
	await boot();
	await sleep(2500);
	const closed = b._closeWindow(win.w);
	await sleep(300);
	console.log(JSON.stringify(closedList(), null, 1));
	return closed;
}

function checkEntry(entry, w) {
	assert.ok(entry, 'snapshot stored');
	assert.equal(entry.title, 'News', 'window title is the active group');
	assert.equal(entry.groupCount, 2);
	assert.equal(entry.tabCount, 5);
	assert.ok(Math.abs(entry.time - Date.now()) < 5000, 'close time');
	assert.deepEqual(entry.window.pinnedTabs.map(t => t.url), ['about:home']);
	assert.deepEqual(entry.window.tabGroups.map(g => [g.title, g.color, g.tabs.map(t => t.url)]), [
		['Mail', 'red',  [`https://mail.example/${w}/1`, `https://mail.example/${w}/2`]],
		['News', 'blue', [`https://news.example/${w}/1`, `https://news.example/${w}/2`]],
	]);
	for (const g of entry.window.tabGroups) {
		assert.deepEqual(Object.keys(g.rect).sort(), ['h', 'w', 'x', 'y']);
		for (const t of g.tabs) assert.equal(t.cookieStoreId, 'firefox-default');
	}
}

export const scenarios = {
	// closing a window with several groups keeps a snapshot of it
	async closedWindowStored() {
		setup();
		const first = existingPanorama();
		const win = secondWindow();
		await bootAndClose(win);
		assert.equal(closedList().length, 1, 'one closed window');
		checkEntry(closedList()[0], win.w);
		assert.equal(groupsOf(first.w).length, 4, 'other window untouched');
	},

	// the snapshot follows changes made before the window closes
	async snapshotUpToDate() {
		setup();
		existingPanorama();
		const win = secondWindow();
		await boot();
		const {addon} = await import(SRC + 'addon.js');
		await addon.tabGroups.update(5, {title: 'Post'});
		await sleep(2500);
		b._closeWindow(win.w);
		await sleep(300);
		assert.deepEqual(closedList()[0]?.window.tabGroups.map(g => g.title).sort(), ['News', 'Post']);
	},

	// restoring it from the options page rebuilds the groups and removes it
	async restoreFromList() {
		setup();
		const first = existingPanorama();
		const win = secondWindow();
		await bootAndClose(win);
		const id = closedList()[0]?.id;
		assert.ok(id, 'snapshot stored');
		const windowsBefore = new Set(b._tabs.map(t => t.windowId));

		const result = await message({action: 'addon.backup.restoreClosedWindow', id});
		await sleep(3000);
		console.log(dump());
		assert.equal(result, undefined, 'no error');

		const w = Math.max(...b._tabs.map(t => t.windowId));
		assert.ok(!windowsBefore.has(w), 'new window');
		const groups = groupsOf(w);
		assert.deepEqual(groups.map(g => g.title), ['Mail', 'News']);
		// (the pinned tab is left out: backup.open() doesn't recreate it pinned)
		const tabsOf = (g) => b._tabs.filter(t => t.windowId == w && pv(t.id) == g.id && t.url.includes('https://')).map(t => t.url.replace(/.*https:\/\//, ''));
		assert.deepEqual(groups.map(tabsOf), [
			[`mail.example/${win.w}/1`, `mail.example/${win.w}/2`],
			[`news.example/${win.w}/1`, `news.example/${win.w}/2`],
		]);
		assert.equal(closedList().length, 0, 'removed from the list');
		assert.equal(groupsOf(first.w).length, 4, 'other window untouched');
	},

	// Firefox's own "Restore closed window" (#149) also removes it
	async firefoxRestoreRemovesEntry() {
		setup();
		existingPanorama();
		const win = secondWindow();
		const closed = await bootAndClose(win);
		assert.equal(closedList().length, 1, 'snapshot stored');
		const {w} = b._restoreWindow(closed, {valuesDelay: 150});
		await sleep(3000);
		console.log(dump());
		assert.deepEqual(groupsOf(w).map(g => g.title), ['Mail', 'News'], 'groups restored');
		assert.equal(closedList().length, 0, 'removed from the list');

		// closing it again stores it again, once
		await sleep(2500);
		b._closeWindow(w);
		await sleep(300);
		assert.equal(closedList().length, 1, 'stored again');
		checkEntry(closedList()[0], win.w);
	},

	// same, with the session values readable before the events fire
	async firefoxRestoreValuesFirst() {
		setup();
		existingPanorama();
		const win = secondWindow();
		const closed = await bootAndClose(win);
		assert.equal(closedList().length, 1, 'snapshot stored');
		b._restoreWindow(closed, {valuesFirst: true});
		await sleep(3000);
		assert.equal(closedList().length, 0, 'removed from the list');
	},

	// windows restored with the session at startup aren't offered either
	async sessionRestoreRemovesEntry() {
		setup();
		existingPanorama();
		const win = secondWindow();
		b._winValues.get(win.w).snapshotId = 'abc';
		b._storage.closedWindows = [
			{id: 'abc', time: 1, title: 'News', groupCount: 2, tabCount: 5, window: {pinnedTabs: [], tabGroups: []}},
			{id: 'def', time: 1, title: 'Other', groupCount: 2, tabCount: 5, window: {pinnedTabs: [], tabGroups: []}},
		];
		await boot();
		assert.deepEqual(closedList().map(e => e.id), ['def']);
	},

	// only the newest windows are kept
	async listCapped() {
		setup();
		existingPanorama();
		const wins = [];
		for (let i = 0; i < 12; i++) wins.push(secondWindow([10 + 2 * i, 11 + 2 * i]));
		await boot();
		await sleep(2500);
		for (const win of wins) {
			b._closeWindow(win.w);
			await sleep(50);
		}
		await sleep(300);
		const list = closedList();
		assert.equal(list.length, 10, 'capped');
		const urls = list.map(e => e.window.tabGroups[0].tabs[0].url);
		assert.deepEqual(urls, wins.slice(2).reverse().map(win => `https://mail.example/${win.w}/1`), 'newest first');
	},

	// a window with one group and one tab isn't worth storing
	async trivialWindowNotStored() {
		setup();
		existingPanorama();
		await boot();
		const w = b._addWindow();
		const t = b._tabs.find(t => t.windowId == w);
		b.tabs.onCreated.fire(await b.tabs.get(t.id));
		b.tabs.onActivated.fire({tabId: t.id, windowId: w});
		await sleep(5000);
		assert.equal(groupsOf(w).length, 1, 'test precondition');
		b._closeWindow(w);
		await sleep(300);
		assert.equal(closedList().length, 0, 'not stored');
	},

	// private windows aren't stored
	async privateWindowNotStored() {
		setup();
		existingPanorama();
		const win = secondWindow();
		b._windows.get(win.w).incognito = true;
		await bootAndClose(win);
		assert.equal(closedList().length, 0, 'not stored');
	},
};
