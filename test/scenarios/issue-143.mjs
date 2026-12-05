// Issue #143: "Back in new tab" (middle click) from a pinned tab. Firefox copies
// the opener's session values, so the new tab carries the pinned tab's groupId
// -1; it must end up in the window's active group, not in no group / the first.

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, pv, dump, nativeOf, existingPanorama} from '../lib.mjs';

const tab = (id) => b._tabs.find(t => t.id == id);

export const scenarios = {
	async backInNewTabFromPinned() {
		setup();
		const {w, a, c} = existingPanorama();
		// a pinned tab (no group) that is active while group 2 is the active group
		const p = b._addTab(w, {pinned: true});
		b._tabValues.set(p.id, {groupId: -1});
		b._winValues.get(w).activeGroup = 2;
		await boot();
		await b.tabs.update(p.id, {active: true});
		await sleep(400);
		const t = b._userBackInNewTab(p.id, {active: true});
		await sleep(800);
		console.log(dump());
		assert.equal(pv(p.id), -1, 'pinned tab stays groupless');
		assert.equal(pv(t.id), 2);
		assert.equal(tab(t.id).groupId, [...nativeOf(c)][0]);
		assert.ok(!tab(t.id).hidden);
		assert.equal(b._winValues.get(w).activeGroup, 2);
	},

	// same, opened in the background
	async backInNewTabFromPinnedBackground() {
		setup();
		const {w, c} = existingPanorama();
		const p = b._addTab(w, {pinned: true});
		b._tabValues.set(p.id, {groupId: -1});
		b._winValues.get(w).activeGroup = 2;
		await boot();
		const t = b._userBackInNewTab(p.id);
		await sleep(800);
		console.log(dump());
		assert.equal(pv(t.id), 2);
		assert.equal(tab(t.id).groupId, [...nativeOf(c)][0]);
	},

	// a duplicated tab stays in its opener's group, even if another group is active
	async duplicateKeepsOpenerGroup() {
		setup();
		const {w, a} = existingPanorama();
		b._winValues.get(w).activeGroup = 2;
		await boot();
		const t = b._userBackInNewTab(a[1]);
		await sleep(800);
		console.log(dump());
		assert.equal(pv(t.id), 1);
		assert.equal(tab(t.id).groupId, [...nativeOf(a)][0]);
	},
};
