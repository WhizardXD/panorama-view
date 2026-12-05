// #149: restoring a closed window (Ctrl+Shift+N) must bring back its groups

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, pv, groupsOf, dump, nativeOf, existingPanorama, SRC} from '../lib.mjs';

// a second window with Panorama View data: groups 5 "Mail" (2 tabs) and
// 6 "News" (2 tabs, active), plus a pinned tab
function secondWindow() {
	const w = b._addWindow();
	const pinned = b._tabs.find(t => t.windowId == w);
	pinned.pinned = true; pinned.active = false;
	const mail = [b._addTab(w).id, b._addTab(w).id];
	const news = [b._addTab(w, {active: true}).id, b._addTab(w).id];
	for (const id of mail) b._tabs.find(t => t.id == id).hidden = true;
	b._winValues.set(w, {groups: [
		{id: 5, title: 'Mail', windowId: w, cookieStoreId: 'firefox-default', sessionStorage: {}, lastAccessed: 5},
		{id: 6, title: 'News', windowId: w, cookieStoreId: 'firefox-default', sessionStorage: {}, lastAccessed: 6},
	], activeGroup: 6});
	b._tabValues.set(pinned.id, {groupId: -1});
	for (const id of mail) b._tabValues.set(id, {groupId: 5});
	for (const id of news) b._tabValues.set(id, {groupId: 6});
	return {w, pinned: pinned.id, mail, news};
}

const tab = (id) => b._tabs.find(t => t.id == id);

// closes the window and restores it; returns the new window and tab IDs
// (pinned, mail, news) in the same order as the closed ones
async function closeAndRestore(win, options) {
	const closed = b._closeWindow(win.w);
	await sleep(300);
	const {w, tabIds} = b._restoreWindow(closed, options);
	await sleep(3000);
	console.log(dump());
	return {w, pinned: tabIds[0], mail: tabIds.slice(1, 3), news: tabIds.slice(3, 5)};
}

// the restored window has the groups it was closed with, and its tabs are
// in them, with "News" active
async function checkRestored(r, ids = {mail: 5, news: 6}) {
	const cached = (await query({windowId: r.w})).map(g => `${g.id}:${g.title}`).sort();
	assert.deepEqual(cached, [`${ids.mail}:Mail`, `${ids.news}:News`], 'groups in the cache ' + cached);
	const titles = groupsOf(r.w).map(g => `${g.id}:${g.title}`).sort();
	assert.deepEqual(titles, [`${ids.mail}:Mail`, `${ids.news}:News`], 'restored groups ' + titles);
	assert.equal(pv(r.pinned), -1);
	for (const id of r.mail) assert.equal(pv(id), ids.mail, 'mail tab ' + id);
	for (const id of r.news) assert.equal(pv(id), ids.news, 'news tab ' + id);
	assert.equal(b._winValues.get(r.w).activeGroup, ids.news);
	for (const id of r.mail) assert.ok(tab(id).hidden, 'mail tab hidden ' + id);
	for (const id of r.news) assert.ok(!tab(id).hidden, 'news tab visible ' + id);
}

async function query(info) {
	const {addon} = await import(SRC + 'addon.js');
	return addon.tabGroups.query(info);
}

export const scenarios = {
	// session values become readable only after windows.onCreated / tabs.onCreated
	async restoreValuesLate() {
		setup();
		const first = existingPanorama();
		const win = secondWindow();
		await boot();
		const r = await closeAndRestore(win, {valuesFirst: false, valuesDelay: 150});
		await checkRestored(r);
		assert.equal((await query({windowId: r.w})).length, 2, 'groups in the cache');
		assert.equal(groupsOf(first.w).length, 4, 'other window untouched');
		for (const id of first.a) assert.equal(pv(id), 1);
	},

	// session values readable before the events fire
	async restoreValuesFirst() {
		setup();
		existingPanorama();
		const win = secondWindow();
		await boot();
		const r = await closeAndRestore(win, {valuesFirst: true});
		await checkRestored(r);
	},

	// restored native groups (new native IDs) are mapped, not adopted
	async restoreNativeGroups() {
		setup();
		existingPanorama();
		const win = secondWindow();
		await boot();
		const closed = b._closeWindow(win.w);
		await sleep(300);
		b._log.length = 0;
		const {w, tabIds} = b._restoreWindow(closed, {valuesDelay: 150});
		await sleep(3000);
		console.log(dump());
		const mail = tabIds.slice(1, 3), news = tabIds.slice(3, 5);
		assert.equal(groupsOf(w).length, 2, 'no extra Panorama groups');
		assert.equal(b._log.filter(x => x[0] == 'msg' && x[1].event == 'browser.tabGroups.onCreated').length, 0, 'no group created');
		assert.equal(b._log.filter(x => x[0] == 'group').length, 0, 'no regrouping');
		assert.equal(b._log.filter(x => x[0] == 'msg' && x[1].event == 'browser.tabs.onUpdated' && x[1].changeInfo.groupId != undefined).length, 0, 'no tab reassigned');
		assert.equal(nativeOf(mail).size, 1); assert.equal(nativeOf(news).size, 1);
		const nm = [...nativeOf(mail)][0], nn = [...nativeOf(news)][0];
		assert.equal(b._groups.get(nm).title, 'Mail'); assert.equal(b._groups.get(nn).title, 'News');
		assert.equal([...b._groups.values()].filter(g => g.windowId == w).length, 2, 'no extra native groups');
		for (const id of mail) assert.equal(pv(id), 5);
		for (const id of news) assert.equal(pv(id), 6);
	},

	// Ctrl+N: a new window still gets exactly one group
	async newWindow() {
		setup();
		existingPanorama();
		await boot();
		const w = b._addWindow();
		const t = b._tabs.find(t => t.windowId == w);
		b.tabs.onCreated.fire(await b.tabs.get(t.id)); // Firefox announces the window's first tab
		b.tabs.onActivated.fire({tabId: t.id, windowId: w});
		await sleep(2500);
		console.log(dump());
		const groups = groupsOf(w);
		assert.equal(groups.length, 1, 'one group');
		assert.equal(pv(t.id), groups[0].id);
		assert.equal(b._winValues.get(w).activeGroup, groups[0].id);
		assert.ok(groups[0].id > 4, 'unique ID');
		assert.notEqual(t.groupId, -1, 'native group');
		await sleep(2000);
		assert.equal(groupsOf(w).length, 1, 'still one group');
	},

	// the window was closed in an earlier session; meanwhile another window
	// created groups with the same IDs
	async idCollision() {
		setup();
		const first = existingPanorama();
		const win = secondWindow();
		const closed = b._closeWindow(win.w);
		await boot();
		const {addon} = await import(SRC + 'addon.js');
		const g5 = await addon.tabGroups.create({title: 'Five'}, first.w);
		const g6 = await addon.tabGroups.create({title: 'Six'}, first.w);
		assert.deepEqual([g5.id, g6.id], [5, 6], 'test precondition');
		const extra = b._addTab(first.w); b._tabValues.set(extra.id, {groupId: 5});
		await sleep(500);
		const {w, tabIds} = b._restoreWindow(closed, {valuesDelay: 150});
		await sleep(3000);
		console.log(dump());

		const restored = groupsOf(w);
		const mailId = restored.find(g => g.title == 'Mail')?.id, newsId = restored.find(g => g.title == 'News')?.id;
		assert.ok(mailId && newsId, 'restored ' + JSON.stringify(restored));
		const all = [...groupsOf(first.w), ...restored].map(g => g.id);
		assert.equal(new Set(all).size, all.length, 'unique IDs ' + all);
		await checkRestored({w, pinned: tabIds[0], mail: tabIds.slice(1, 3), news: tabIds.slice(3, 5)}, {mail: mailId, news: newsId});
		assert.deepEqual(groupsOf(first.w).map(g => g.title), ['Work', 'Fun', 'Empty', 'Solo', 'Five', 'Six']);
		assert.equal(pv(extra.id), 5, 'other window keeps its tabs');
		const next = await addon.tabGroups.create({}, first.w);
		assert.ok(next.id > Math.max(...all), 'new IDs above every ID');
	},

	// Firefox without native tab groups
	async legacy() {
		setup({nativeGroups: false});
		existingPanorama();
		const win = secondWindow();
		await boot();
		const r = await closeAndRestore(win, {valuesDelay: 150});
		await checkRestored(r);
	},

	// opening a backup creates windows itself; they get only the backup's groups
	async backupStillOpens() {
		setup();
		existingPanorama();
		await boot();
		const backup = await import(SRC + 'backup.js');
		const tabs = (n) => Array.from({length: n}, (_, i) => ({url: 'https://example.org/' + n + i, title: 'x', cookieStoreId: 'firefox-default'}));
		await backup.open({file: {type: 'panoramaView', version: 2}, windows: [{pinnedTabs: [], tabGroups: [
			{title: 'A', color: 'red', rect: {}, tabs: tabs(2)},
			{title: 'B', color: 'blue', rect: {}, tabs: tabs(1)},
		]}]});
		await sleep(3000);
		console.log(dump());
		const w = Math.max(...b._tabs.map(t => t.windowId));
		assert.deepEqual(groupsOf(w).map(g => g.title), ['A', 'B']);
		assert.equal(b._tabs.filter(t => t.windowId == w).length, 3);
	},
};
