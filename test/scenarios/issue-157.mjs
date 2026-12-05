// Issue #157: restoring a backup brought the tabs back in reverse order
// (Firefox inserts tabs created without an index right after the active tab)

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, SRC} from '../lib.mjs';

const t = (url) => ({url, title: 'T', cookieStoreId: 'firefox-default'});
const rect = {x: 0, y: 0, w: 0.5, h: 0.5};
const backupData = () => ({file: {type: 'panoramaView', version: 2}, windows: [{
	pinnedTabs: [t('https://p1.example/'), t('javascript:void(0)'), t('https://p2.example/')],
	tabGroups: [
		{title: 'A', color: 'red', rect, tabs: [t('https://a1.example/'), t('data:text/plain,x'), t('https://a2.example/'), t('https://a3.example/')]},
		{title: 'B', color: 'blue', rect, tabs: [t('https://b1.example/'), t('https://b2.example/')]},
	],
}]});

const expected = ['p1', 'p2', 'a1', 'a2', 'a3', 'b1', 'b2'];

async function restoreAndRead(open) {
	b._addWindow();
	await boot();
	const before = new Set(b._tabs.map(x => x.windowId));
	await open();
	await sleep(500);
	const w = [...new Set(b._tabs.map(x => x.windowId))].find(x => !before.has(x));
	assert.ok(w, 'window created');
	return b._tabs.filter(x => x.windowId == w).sort((x, y) => x.index - y.index)
		.map(x => new URL(x.url).hostname.split('.')[0]);
}

export const scenarios = {
	async restoreKeepsOrder() {
		setup({insertAfterCurrent: true});
		const backup = await import(SRC + 'backup.js');
		const order = await restoreAndRead(() => backup.open(backupData()));
		console.log(order);
		assert.deepEqual(order, expected);
	},

	async restoreKeepsOrderWithoutInsertAfterCurrent() {
		setup();
		const backup = await import(SRC + 'backup.js');
		assert.deepEqual(await restoreAndRead(() => backup.open(backupData())), expected);
	},

	async restoreClosedWindowKeepsOrder() {
		setup({insertAfterCurrent: true});
		const closedWindows = await import(SRC + 'closedWindows.js');
		const order = await restoreAndRead(async () => {
			await b.storage.local.set({closedWindows: [{id: 'x', time: Date.now(), window: backupData().windows[0]}]});
			assert.equal(await closedWindows.restore('x'), undefined);
		});
		assert.deepEqual(order, expected);
	},
};
