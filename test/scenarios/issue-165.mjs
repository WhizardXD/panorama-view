// Issue #165: moving the Panorama View tab to another window

import assert from 'node:assert/strict';
import {setup, b, sleep, pv, dump, existingPanorama, SRC} from '../lib.mjs';

async function boot() {
	await import(SRC + 'background.js'); await sleep(800);
}

async function openOverview(w) {
	const t = await b.tabs.create({url: '/panorama/view.html', active: true, windowId: w});
	b.tabs.onActivated.fire({tabId: t.id, windowId: w});
	await sleep(300);
	return t.id;
}

export const scenarios = {
	async moveToOtherWindow() {
		setup();
		const {w} = existingPanorama();
		const w2 = b._addWindow();
		await boot();
		const ov = await openOverview(w);
		console.log(dump());
		const before = b._tabs.filter(t => t.windowId == w && t.id != ov).map(t => t.id);
		assert.equal(b._tabs.filter(t => t.windowId == w && t.id != ov && !t.pinned && !t.hidden).length, 1, 'precondition: all hidden but one');
		const groupsBefore = before.map(pv);

		b._moveTabToWindow(ov, w2);
		await sleep(600);
		console.log(dump());

		// (#166 may add a new overview tab to the old window, next to its last visible tab)
		assert.deepEqual(b._tabs.filter(t => t.windowId == w && t.id != ov && !t.url.endsWith('/panorama/view.html')).map(t => t.id), before, 'old window keeps its tabs');
		const old = b._tabs.filter(t => t.windowId == w);
		assert.ok(old.some(t => !t.hidden), 'old window has a visible tab');
		assert.ok(old.some(t => t.active && !t.hidden), 'old window has an active tab');
		assert.equal(pv(ov), -1, 'overview stays groupless');
		assert.deepEqual(before.map(pv), groupsBefore, 'no tabs reassigned');
		assert.ok(b._log.some(x => x[0] == 'reload' && x[1] == ov), 'overview reloaded for new window');
	},
	async moveToWindowWithOverview() {
		setup();
		const {w} = existingPanorama();
		const w2 = b._addWindow();
		await boot();
		const ov = await openOverview(w);
		const ov2 = await openOverview(w2);
		b._moveTabToWindow(ov, w2);
		await sleep(600);
		console.log(dump());
		assert.ok(!b._tabs.some(t => t.id == ov), 'duplicate overview closed');
		assert.ok(b._tabs.some(t => t.id == ov2));
		assert.ok(b._tabs.filter(t => t.windowId == w).some(t => t.active && !t.hidden));
	},
};
