// Issue #108: show the active group's name in the window title (option)

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, existingPanorama, SRC} from '../lib.mjs';

const preface = (w) => b._windows.get(w).titlePreface;

export const scenarios = {
	async offByDefault() {
		setup();
		const {w} = existingPanorama();
		await boot();
		const {addon} = await import(SRC + 'addon.js');
		await addon.tabGroups.setActiveId(w, 2);
		await addon.tabGroups.update(2, {title: 'Renamed'});
		await sleep(100);
		assert.equal(b._log.filter(x => x[0] == 'windowUpdate').length, 0, 'no titlePreface calls');
		assert.equal(preface(w), undefined);
	},

	async onAtStartupSwitchRenameAndOff() {
		setup();
		const {w} = existingPanorama();
		await b.storage.local.set({windowTitle: true});
		await boot();
		await sleep(100);
		assert.equal(preface(w), 'Work - ', 'set at startup');

		const {addon} = await import(SRC + 'addon.js');
		await addon.tabGroups.setActiveId(w, 2);
		await sleep(100);
		assert.equal(preface(w), 'Fun - ', 'group switch');

		await addon.tabGroups.update(2, {title: 'Games'});
		await sleep(100);
		assert.equal(preface(w), 'Games - ', 'rename of the active group');

		await addon.tabGroups.update(1, {title: 'Other'});
		await sleep(100);
		assert.equal(preface(w), 'Games - ', 'renaming an inactive group changes nothing');

		await b.storage.local.set({windowTitle: false});
		await sleep(100);
		assert.equal(preface(w), '', 'turning it off clears it');

		await addon.tabGroups.setActiveId(w, 1);
		await sleep(100);
		assert.equal(preface(w), '', 'stays off');

		await b.storage.local.set({windowTitle: true});
		await sleep(100);
		assert.equal(preface(w), 'Other - ', 'turning it on again');
	},

	async newWindow() {
		setup();
		existingPanorama();
		await b.storage.local.set({windowTitle: true});
		await boot();
		const w2 = b._addWindow();
		await sleep(400);
		assert.ok(preface(w2), 'new window gets its group name: ' + preface(w2));
		assert.ok(preface(w2).endsWith(' - '));
	},
};
