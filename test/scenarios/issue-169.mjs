// Issue #169: lost all tabs after a restart. Group data that is missing or not
// restored yet at startup must never merge every tab into one group, and
// auto-backups are on by default.

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, pv, groupsOf, dump, nativeOf, existingPanorama, SRC} from '../lib.mjs';

const RECOVERED = () => b.i18n.getMessage('recoveredGroupName') || 'Recovered group';

async function cacheOf(w) {
	const {addon} = await import(SRC + 'addon.js');
	return (await addon.tabGroups.query({windowId: w})).sort((x, y) => x.id - y.id);
}

const goodBackup = (n) => ({time: n, data: {file: {type: 'panoramaView', version: 2}, windows: [{pinnedTabs: [], tabGroups: [
	{title: 'Good ' + n, color: 'blue', rect: {x: 0, y: 0, w: 0.5, h: 0.5}, tabs: [{url: 'https://example.com/' + n, title: 't', cookieStoreId: 'firefox-default'}]},
]}]}});

export const scenarios = {
	// Firefox restores the window's session data only after the add-on started
	async delayedWindowValues() {
		setup();
		const {w, a, c, d} = existingPanorama();
		const saved = b._winValues.get(w);
		b._winValues.delete(w);
		setTimeout(() => b._winValues.set(w, saved), 300);
		await boot();
		await sleep(500);
		console.log(dump());
		const cache = await cacheOf(w);
		assert.deepEqual(cache.map(g => g.title), ['Work', 'Fun', 'Empty', 'Solo'], 'groups loaded once restored');
		for (const id of a) assert.equal(pv(id), 1);
		for (const id of c) assert.equal(pv(id), 2);
		for (const id of d) assert.equal(pv(id), 4);
		assert.deepEqual(groupsOf(w).map(g => g.id), [1, 2, 3, 4]);
		assert.equal(nativeOf(c).size, 1); assert.notEqual([...nativeOf(c)][0], [...nativeOf(a)][0]);
	},

	// some groups are gone from the window's data but tabs still point at them
	async missingGroupsRecreated() {
		setup();
		const {w, a, c, d} = existingPanorama();
		b._userGroup(c, undefined, 'Fun'); // Firefox restored the native group
		b._winValues.get(w).groups = b._winValues.get(w).groups.filter(g => g.id == 1 || g.id == 3);
		await sleep(10);
		await boot();
		await sleep(300);
		console.log(dump());
		const cache = await cacheOf(w);
		assert.deepEqual(cache.map(g => g.id), [1, 2, 3, 4], 'same IDs');
		assert.equal(cache.find(g => g.id == 2).title, 'Fun', 'title taken from the native group');
		assert.equal(cache.find(g => g.id == 4).title, RECOVERED());
		for (const id of a) assert.equal(pv(id), 1);
		for (const id of c) assert.equal(pv(id), 2, 'not merged into the active group');
		for (const id of d) assert.equal(pv(id), 4, 'not merged into the active group');
		assert.deepEqual(groupsOf(w).map(g => g.id).sort(), [1, 2, 3, 4]);
		assert.equal(b._winValues.get(w).activeGroup, 1);
		assert.equal(nativeOf([...a, ...c, ...d]).size, 3, 'three native groups');
		assert.equal(b._groups.get([...nativeOf(c)][0]).title, 'Fun', 'native title kept');
	},

	// the window's group data never comes back
	async allGroupDataLost() {
		setup();
		const {w, a, c, d} = existingPanorama();
		b._winValues.delete(w);
		await boot();
		await sleep(3500);
		console.log(dump());
		const cache = await cacheOf(w);
		assert.deepEqual(cache.map(g => g.id), [1, 2, 4], 'groups with tabs recreated, no extra group');
		for (const id of a) assert.equal(pv(id), 1);
		for (const id of c) assert.equal(pv(id), 2);
		for (const id of d) assert.equal(pv(id), 4);
		assert.ok([1, 2, 4].includes(b._winValues.get(w).activeGroup));
		const {addon} = await import(SRC + 'addon.js');
		const g = await addon.tabGroups.create({windowId: w});
		assert.ok(g.id > 4, 'new IDs stay above recreated ones: ' + g.id);
	},

	// a tab created or activated with a group Panorama View doesn't know
	async tabEventsRecreateMissingGroup() {
		setup();
		const {w, a} = existingPanorama();
		await boot();
		const t = b._addTab(w);
		b._tabValues.set(t.id, {groupId: 7}); // e.g. "Undo close tab"
		b.tabs.onCreated.fire(await b.tabs.get(t.id));
		await sleep(400);
		assert.equal(pv(t.id), 7, 'created: kept its group');
		assert.ok((await cacheOf(w)).some(g => g.id == 7));

		const u = b._addTab(w);
		b._tabValues.set(u.id, {groupId: 8});
		await b.tabs.update(u.id, {active: true});
		await sleep(400);
		console.log(dump());
		assert.equal(pv(u.id), 8, 'activated: kept its group');
		assert.equal(b._winValues.get(w).activeGroup, 8);

		// a tab whose group belongs to another window still goes to the active group
		const w2 = b._addWindow();
		await sleep(400);
		const v = b._addTab(w2);
		b._tabValues.set(v.id, {groupId: 2});
		b.tabs.onCreated.fire(await b.tabs.get(v.id));
		await sleep(400);
		assert.equal(pv(v.id), b._winValues.get(w2).activeGroup);
		assert.equal((await cacheOf(w)).filter(g => g.id == 2).length, 1);
	},

	// the native sync finds a native group for tabs whose Panorama group has no data
	async nativeAdoptionKeepsGroupId() {
		setup();
		const {w, a} = existingPanorama();
		await boot();
		const t1 = b._addTab(w), t2 = b._addTab(w);
		b._tabValues.set(t1.id, {groupId: 9}); b._tabValues.set(t2.id, {groupId: 9});
		const n = b._userGroup([t1.id, t2.id], undefined, 'Research');
		await sleep(500);
		console.log(dump());
		assert.equal(pv(t1.id), 9); assert.equal(pv(t2.id), 9);
		const g = (await cacheOf(w)).find(g => g.id == 9);
		assert.ok(g, 'group 9 recreated');
		assert.equal(g.title, 'Research');
		assert.ok(b._groups.has(n));
		assert.equal(b._groups.get(n).title, 'Research');
	},

	async defaultBackupInterval() {
		setup();
		existingPanorama();
		await boot();
		const backup = await import(SRC + 'backup.js');
		assert.equal(await backup.getInterval(), 30, 'fresh profile');
		await b.storage.local.set({autoBackupInterval: 0});
		assert.equal(await backup.getInterval(), 0, '"Never" is kept');
		await b.storage.local.set({autoBackupInterval: '0'}); // the options page sends the slider value
		assert.equal(await backup.getInterval(), 0);
		await b.storage.local.set({autoBackupInterval: '45'});
		assert.equal(await backup.getInterval(), 45);
	},

	async startupBackupBeforeSalvage() {
		setup();
		const {w, a, c} = existingPanorama();
		b._winValues.get(w).groups = b._winValues.get(w).groups.filter(g => g.id != 4);
		const loose = b._addTab(w); // no group yet: salvage puts it in the active group
		let backupsAtFirstWrite;
		const setTabValue = b.sessions.setTabValue;
		b.sessions.setTabValue = async (...args) => {
			if (backupsAtFirstWrite == undefined) backupsAtFirstWrite = (b._storage.autoBackup || []).length;
			return setTabValue(...args);
		};
		await boot();
		const backups = b._storage.autoBackup;
		assert.equal(backupsAtFirstWrite, 1, 'backup taken before any tab was changed');
		assert.equal(backups.length, 1);
		const groups = backups[0].data.windows[0].tabGroups;
		assert.deepEqual(groups.map(g => g.title).sort(), ['Empty', 'Fun', 'Work']);
		assert.equal(groups.find(g => g.title == 'Fun').tabs.length, c.length);
		assert.equal(groups.find(g => g.title == 'Work').tabs.length, a.length);
		assert.equal(pv(loose.id), 1);
	},

	async emptyBackupDoesNotEvict() {
		setup();
		b._storage.autoBackup = [goodBackup(3), goodBackup(2), goodBackup(1)];
		b._storage.autoBackupMaxCount = 3;
		// group data unreadable and no tab knows its group
		const w = b._addWindow(); b._addTab(w); b._addTab(w);
		await boot();
		assert.deepEqual(b._storage.autoBackup.map(x => x.time), [3, 2, 1], 'startup backup skipped');
		const backup = await import(SRC + 'backup.js');
		await backup.saveAutoBackup({file: {type: 'panoramaView', version: 2}, windows: []});
		await backup.saveAutoBackup({file: {type: 'panoramaView', version: 2}, windows: [{pinnedTabs: [], tabGroups: [{title: 'Unnamed', tabs: []}]}]});
		assert.deepEqual(b._storage.autoBackup.map(x => x.time), [3, 2, 1], 'empty backups skipped');
		// a backup with tabs still rotates normally
		await backup.saveAutoBackup(goodBackup(4).data);
		assert.equal(b._storage.autoBackup.length, 3);
		assert.equal(b._storage.autoBackup[0].data.windows[0].tabGroups[0].title, 'Good 4');
		assert.deepEqual(b._storage.autoBackup.slice(1).map(x => x.time), [3, 2]);
	},

	// "Undo close tab" on a tab of a removed group doesn't bring the group back
	async removedGroupStaysRemoved() {
		setup();
		const {w, c} = existingPanorama();
		await boot();
		const {addon} = await import(SRC + 'addon.js');
		await addon.tabGroups.remove(2);
		await sleep(300);
		const t = b._addTab(w);
		b._tabValues.set(t.id, {groupId: 2});
		b.tabs.onCreated.fire(await b.tabs.get(t.id));
		await sleep(400);
		assert.ok(!groupsOf(w).some(g => g.id == 2), 'group 2 stays removed');
		assert.equal(pv(t.id), b._winValues.get(w).activeGroup);
	},
};
