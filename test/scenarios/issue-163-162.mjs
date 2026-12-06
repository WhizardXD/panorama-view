// Scenarios for backup save/restore (#163, #162)

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, pv, groupsOf, SRC} from '../lib.mjs';

const tabOf = (windowId, url) => b._tabs.find(t => t.windowId == windowId && t.url == url);
const newWindows = (before) => [...new Set(b._tabs.map(t => t.windowId))].filter(w => !before.has(w));

function backupOf(pinned, groups) {
	return {file: {type: 'panoramaView', version: 2}, windows: [{pinnedTabs: pinned, tabGroups: groups}]};
}
const t = (url, title = 'T', cookieStoreId = 'firefox-default') => ({url, title, cookieStoreId});
const rect = {x: 0, y: 0, w: 0.5, h: 0.5};

export const scenarios = {
	async invalidUrls() {
		setup();
		b._addWindow();
		await boot();
		const backup = await import(SRC + 'backup.js');
		const before = new Set(b._tabs.map(x => x.windowId));
		const err = await backup.open(backupOf(
			[t('about:preferences'), t('https://pin.example/', 'Pinned')],
			[
				{title: 'A', color: 'red', rect, tabs: [
					t('about:config'), t('file:///etc/passwd'), t('chrome://browser/content/x.xhtml'),
					t('view-source:https://a.example/'), t('data:text/html,hi'), t('javascript:alert(1)'),
					t('https://ok1.example/', 'One'),
					t('about:reader?url=' + encodeURIComponent('https://reader.example/article'), 'Reader'),
					t('https://ok2.example/', 'Two'),
				]},
				{title: 'B', color: 'blue', rect, tabs: [t('https://ok3.example/', 'Three')]},
			]));
		await sleep(300);
		assert.equal(err, undefined);
		const [w] = newWindows(before);
		assert.ok(w, 'window created');
		const urls = b._tabs.filter(x => x.windowId == w).map(x => x.url);
		console.log(urls);
		// addresses add-ons can't open get a placeholder page (#121), data: and javascript: are skipped
		const plain = urls.filter(u => !u.startsWith('moz-extension:'));
		assert.deepEqual(plain.sort(), ['https://ok1.example/', 'https://ok2.example/', 'https://ok3.example/', 'https://pin.example/', 'https://reader.example/article'].sort());
		assert.equal(urls.length - plain.length, 5, 'placeholders for about:preferences, about:config, file:, chrome:, view-source:');
		const groups = groupsOf(w);
		assert.equal(groups.length, 2);
		assert.equal(pv(tabOf(w, 'https://ok1.example/').id), groups[0].id);
		assert.equal(pv(tabOf(w, 'https://reader.example/article').id), groups[0].id);
		assert.equal(pv(tabOf(w, 'https://ok3.example/').id), groups[1].id);
		assert.equal(tabOf(w, 'https://ok1.example/').title, 'One');
		// pinned via the tab's own ID, and only that tab
		const pinned = b._tabs.filter(x => x.windowId == w && x.pinned);
		assert.equal(pinned.length, 2);
		assert.ok(pinned.some(x => x.url == 'https://pin.example/'));
		assert.ok(pinned.some(x => x.url.includes('placeholder.html?url=about%3Apreferences')), 'pinned placeholder (#121)');
		for (const x of pinned) assert.equal(pv(x.id), -1);
		assert.equal(b._tabs.filter(x => x.pinned).length, 2, 'no other tab pinned');
	},

	async missingContainer() {
		setup();
		b._addWindow();
		b._containers.set('firefox-container-1', {cookieStoreId: 'firefox-container-1', name: 'Work'});
		await boot();
		const backup = await import(SRC + 'backup.js');
		const before = new Set(b._tabs.map(x => x.windowId));
		await backup.open(backupOf([], [{title: 'A', color: 'red', rect, tabs: [
			t('https://exists.example/', 'x', 'firefox-container-1'),
			t('https://gone.example/', 'x', 'firefox-container-99'),
			t('about:home', 'x', 'firefox-container-99'),
			t('https://after.example/'),
		]}]));
		await sleep(300);
		const [w] = newWindows(before);
		assert.equal(tabOf(w, 'https://exists.example/').cookieStoreId, 'firefox-container-1');
		assert.equal((tabOf(w, 'https://gone.example/').cookieStoreId || 'firefox-default'), 'firefox-default');
		assert.ok(tabOf(w, 'https://after.example/'), 'restore continued');
	},

	// a broken entry in a backup file skips only that entry, not the whole window
	async brokenEntries() {
		setup();
		b._addWindow();
		await boot();
		const backup = await import(SRC + 'backup.js');
		const before = new Set(b._tabs.map(x => x.windowId));
		const data = backupOf([null, t('https://pin.example/')], [
			null,
			{title: 'A', color: 'red', rect: {x: 0, y: 0, w: 0.5, h: 0.5}, tabs: [null, 7, t('https://a.example/')]},
		]);
		assert.equal(await backup.open(data), undefined);
		await sleep(300);
		const [w2] = newWindows(before);
		assert.ok(w2, 'window restored');
		assert.deepEqual(groupsOf(w2).map(g => g.title), ['A']);
		assert.ok(tabOf(w2, 'https://a.example/'), 'good tab restored');
		assert.ok(tabOf(w2, 'https://pin.example/'), 'good pinned tab restored');
	},
	async roundTrip() {
		setup();
		const w = b._addWindow();
		const pin = b._addTab(w, {url: 'https://pin.example/', title: 'Pin', pinned: true});
		const t1 = b._addTab(w, {url: 'https://one.example/', title: 'One'});
		const t2 = b._addTab(w, {url: 'https://two.example/', title: 'Two'});
		b._tabValues.set(pin.id, {groupId: -1});
		b._tabValues.set(b._tabs[0].id, {groupId: 1});
		b._tabValues.set(t1.id, {groupId: 1});
		b._tabValues.set(t2.id, {groupId: 2});
		b._winValues.set(w, {groups: [
			{id: 1, title: 'Work', color: 'red', windowId: w, cookieStoreId: 'firefox-default', sessionStorage: {}, lastAccessed: 1},
			{id: 2, title: 'Fun', color: 'purple', windowId: w, cookieStoreId: 'firefox-default', sessionStorage: {}, lastAccessed: 2},
		], activeGroup: 1});
		await boot();
		const backup = await import(SRC + 'backup.js');
		const data = JSON.parse(JSON.stringify(await backup.create()));
		const before = new Set(b._tabs.map(x => x.windowId));
		assert.equal(await backup.open(data), undefined);
		await sleep(300);
		const [w2] = newWindows(before);
		const groups = groupsOf(w2);
		assert.deepEqual(groups.map(g => [g.title, g.color]), [['Work', 'red'], ['Fun', 'purple']]);
		assert.equal(pv(tabOf(w2, 'https://one.example/').id), groups[0].id);
		assert.equal(pv(tabOf(w2, 'https://two.example/').id), groups[1].id);
		assert.equal(tabOf(w2, 'https://two.example/').title, 'Two');
		assert.equal(tabOf(w2, 'https://pin.example/').pinned, true);
	},

	async overdue() {
		setup();
		b._addWindow();
		await boot();
		const backup = await import(SRC + 'backup.js');
		await b.storage.local.remove('autoBackup');
		const now = Date.now();
		assert.equal(await backup.isOverdue(60, now), true, 'no backup yet');
		await b.storage.local.set({autoBackup: [{time: now - 30 * 60000, data: {}}]});
		assert.equal(await backup.isOverdue(60, now), false);
		assert.equal(await backup.isOverdue(20, now), true);
	},
	async overdueAfterIntervalChange() {
		setup();
		b._addWindow();
		await b.storage.local.set({autoBackupInterval: 60, autoBackup: [{time: Date.now() - 40 * 60000, data: {}}]});
		await boot();
		await sleep(300);
		assert.equal(b._storage.autoBackup.length, 1, 'no backup of the state after startup');
		const backup = await import(SRC + 'backup.js');
		await backup.setInterval(30);
		await sleep(300);
		assert.equal(b._storage.autoBackup.length, 2, 'overdue for the new interval');
		assert.ok(Date.now() - b._storage.autoBackup[0].time < 10000);
	},
};
