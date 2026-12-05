// Issue #151: optional badge on the toolbar button with the number of groups
// (views) of the window, shown only when there is more than one.

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, existingPanorama, SRC} from '../lib.mjs';
import {textFor} from '../../src/background/badge.js';

const text = (w) => b._badge.windows.get(w);

export const scenarios = {
	'textFor hides a single group'() {
		assert.equal(textFor(0), '');
		assert.equal(textFor(1), '');
		assert.equal(textFor(2), '2');
	},

	async offByDefault() {
		setup();
		const {w} = existingPanorama();
		await boot();
		const {addon} = await import(SRC + 'addon.js');
		await addon.tabGroups.create({windowId: w});
		await sleep(300);
		assert.equal(b._badge.windows.size, 0);
		assert.equal(b._badge.text, '');
	},

	async onAtStartupAndUpdates() {
		setup();
		const {w} = existingPanorama();
		b._storage.badge = true;
		await boot();
		assert.equal(text(w), '4');
		assert.ok(b._badge.color);

		const {addon} = await import(SRC + 'addon.js');
		const g = await addon.tabGroups.create({windowId: w});
		await sleep(300);
		assert.equal(text(w), '5');

		await addon.tabGroups.remove(g.id);
		await sleep(300);
		assert.equal(text(w), '4');
	},

	async perWindowCounts() {
		setup();
		const {w} = existingPanorama();
		b._storage.badge = true;
		await boot();
		const {addon} = await import(SRC + 'addon.js');

		const w2 = b._addWindow();
		b.windows.onCreated.fire({id: w2});
		await sleep(600);
		assert.equal(text(w2), '', 'one group: no number');
		assert.equal(text(w), '4');

		await addon.tabGroups.create({windowId: w2});
		await sleep(300);
		assert.equal(text(w2), '2');
		assert.equal(text(w), '4');
	},

	async turningOffClears() {
		setup();
		const {w} = existingPanorama();
		b._storage.badge = true;
		await boot();
		assert.equal(text(w), '4');

		await b.storage.local.set({badge: false});
		await sleep(300);
		assert.equal(text(w), '');
		assert.equal(b._badge.text, '');

		const {addon} = await import(SRC + 'addon.js');
		await addon.tabGroups.create({windowId: w});
		await sleep(300);
		assert.equal(text(w), '', 'stays off');

		await b.storage.local.set({badge: true});
		await sleep(300);
		assert.equal(text(w), '5');
	},
};
