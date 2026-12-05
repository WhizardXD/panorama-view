// #121: backups kept skipping tabs whose address Firefox won't let add-ons
// open (file:, about:, ...). They are restored as a placeholder page that
// shows the address, and backups store the original address again.

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, pv, groupsOf, SRC} from '../lib.mjs';

const newWindows = (before) => [...new Set(b._tabs.map(t => t.windowId))].filter(w => !before.has(w));
const rect = {x: 0, y: 0, w: 0.5, h: 0.5};
const t = (url, title = 'T') => ({url, title, cookieStoreId: 'firefox-default'});
const backupOf = (pinned, groups) => ({file: {type: 'panoramaView', version: 2}, windows: [{pinnedTabs: pinned, tabGroups: groups}]});

export const scenarios = {
	async restorePlaceholders() {
		setup();
		b._addWindow();
		await boot();
		const backup = await import(SRC + 'backup.js');
		const {parsePlaceholder} = await import(SRC + '../common/placeholder.js');
		const before = new Set(b._tabs.map(x => x.windowId));
		await backup.open(backupOf(
			[t('about:preferences', 'Settings')],
			[
				{title: 'A', color: 'red', rect, tabs: [
					t('file:///home/me/doc.html?a=1&b=2#x', 'My <b>doc</b>'),
					t('about:config', 'Config'),
					t('javascript:alert(1)'), t('data:text/html,hi'), t('blob:https://x/1'),
					t('about:blank'), t('about:newtab'), t('about:home'),
					t('data:text/html,' + 'x'.repeat(10000)),
					t('https://ok.example/', 'Ok'),
				]},
				{title: 'B', color: 'blue', rect, tabs: [t('about:addons', 'Add-ons')]},
			]));
		await sleep(300);
		const [w] = newWindows(before);
		const tabs = b._tabs.filter(x => x.windowId == w);
		const parsed = tabs.map(x => ({tab: x, p: parsePlaceholder(x.url)})).filter(x => x.p);
		console.log(parsed.map(x => x.tab.url));
		assert.equal(tabs.length, 5, 'pinned placeholder, 2 placeholders and ok in A, 1 placeholder in B: ' + tabs.map(x => x.url));
		assert.deepEqual(parsed.map(x => [x.p.url, x.p.title]).sort(), [
			['about:addons', 'Add-ons'], ['about:config', 'Config'], ['about:preferences', 'Settings'],
			['file:///home/me/doc.html?a=1&b=2#x', 'My <b>doc</b>'],
		]);
		const groups = groupsOf(w);
		assert.equal(groups.length, 2);
		const of = (url) => parsed.find(x => x.p.url == url).tab;
		assert.equal(pv(of('file:///home/me/doc.html?a=1&b=2#x').id), groups[0].id);
		assert.equal(pv(of('about:config').id), groups[0].id);
		assert.equal(pv(of('about:addons').id), groups[1].id);
		assert.equal(pv(of('about:preferences').id), -1, 'pinned');
		assert.equal(of('about:preferences').pinned, true);
		assert.equal(pv(tabs.find(x => x.url == 'https://ok.example/').id), groups[0].id);
	},

	async backupStoresOriginal() {
		setup();
		b._addWindow();
		await boot();
		const backup = await import(SRC + 'backup.js');
		await backup.open(backupOf([], [
			{title: 'A', color: 'red', rect, tabs: [t('file:///a.txt', 'A file'), t('https://ok.example/', 'Ok')]},
			{title: 'B', color: 'blue', rect, tabs: [t('about:config', 'Config')]},
		]));
		await sleep(300);
		const created = await backup.create();
		const win = created.windows.find(x => x.tabGroups.length == 2 && x.tabGroups[0].title == 'A');
		assert.ok(win, JSON.stringify(created));
		assert.deepEqual(win.tabGroups.map(g => g.tabs.map(x => [x.url, x.title])), [
			[['file:///a.txt', 'A file'], ['https://ok.example/', 'Ok']],
			[['about:config', 'Config']],
		]);
		assert.ok(!JSON.stringify(created).includes('moz-extension'), 'no placeholder URLs stored');
	},

	async snapshotStoresOriginal() {
		setup();
		b._addWindow();
		await boot();
		const backup = await import(SRC + 'backup.js');
		const before = new Set(b._tabs.map(x => x.windowId));
		await backup.open(backupOf([], [
			{title: 'A', color: 'red', rect, tabs: [t('file:///a.txt', 'A file')]},
			{title: 'B', color: 'blue', rect, tabs: [t('https://ok.example/', 'Ok')]},
		]));
		await sleep(2800);
		const [nw] = newWindows(before);
		b._closeWindow(nw);
		await sleep(300);
		const list = b._storage.closedWindows || [];
		assert.equal(list.length, 1);
		assert.deepEqual(list[0].window.tabGroups.map(g => g.tabs.map(x => [x.url, x.title])), [
			[['file:///a.txt', 'A file']], [['https://ok.example/', 'Ok']],
		]);
	},

	async helpers() {
		setup();
		const {placeholderTarget, placeholderUrl, parsePlaceholder, originalOf} = await import(SRC + '../common/placeholder.js');
		assert.equal(placeholderTarget('file:///x'), 'file:///x');
		assert.equal(placeholderTarget('  about:config '), 'about:config');
		for (const u of ['javascript:1', 'data:text/plain,x', 'blob:x', 'about:blank', 'about:newtab', 'about:home', '', 'nonsense', undefined, 'file:///' + 'a'.repeat(9000), 'about:reader?x']) {
			assert.equal(placeholderTarget(u), undefined, String(u).slice(0, 30));
		}
		const url = placeholderUrl('moz-extension://abc/', 'about:config?a=b&c', 'T&=#');
		assert.deepEqual(parsePlaceholder(url), {url: 'about:config?a=b&c', title: 'T&=#'});
		assert.equal(parsePlaceholder('https://x/placeholder/placeholder.html?url=about:config'), undefined);
		assert.deepEqual(originalOf({url, title: 'x'}), {url: 'about:config?a=b&c', title: 'T&=#'});
		assert.deepEqual(originalOf({url: 'https://a/', title: 'x'}), {url: 'https://a/', title: 'x'});
	},
};
