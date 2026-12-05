// Issue #168: tabs change group by themselves. A new tab's group must be decided
// once, by one writer: explicit group > opener's group > window's active group
// (read when the tab opens).

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, pv, groupsOf, dump, nativeOf, existingPanorama, SRC} from '../lib.mjs';

const tab = (id) => b._tabs.find(t => t.id == id);

export const scenarios = {
	// issue repro: open Panorama View while group 1 is active, click "+" of
	// group 2; with a busy session store the tab used to end up in group 1
	async overviewNewTabInOtherGroup() {
		setup({setTabValueDelay: 150});
		const {w, a, c} = existingPanorama();
		await boot();
		const core = await import(SRC + 'core.js');
		const {addon} = await import(SRC + 'addon.js');
		await core.toggleView();
		await sleep(800);
		const view = b._tabs.find(t => t.url == core.getPanoramaViewURL());
		assert.ok(view.active);
		assert.equal(b._winValues.get(w).activeGroup, 1);

		// what the overview's "+" button does (message 'browser.tabs.create')
		const created = await addon.tabs.create({active: true, groupId: 2});
		// Firefox fires onActivated for a tab created active
		b.tabs.onActivated.fire({tabId: created.id, windowId: w});
		await sleep(1200);
		console.log(dump());
		assert.equal(created.groupId, 2);
		assert.equal(created.windowId, w);
		assert.equal(pv(created.id), 2);
		assert.equal(tab(created.id).groupId, [...nativeOf(c)][0], 'native group follows');
		assert.equal(b._winValues.get(w).activeGroup, 2);
		assert.ok(!tab(created.id).hidden);
	},

	// a tab opened with an opener (e.g. by another extension) goes to the
	// opener's group, even if the user switches groups right away
	async openerTabIdKeepsGroup() {
		setup();
		const {w, a, c} = existingPanorama();
		await boot();
		const t = await b.tabs.create({windowId: w, url: 'https://example.com/link', openerTabId: a[0]});
		await b.tabs.update(c[0], {active: true}); // switch to group 2
		await sleep(800);
		console.log(dump());
		assert.equal(b._winValues.get(w).activeGroup, 2);
		assert.equal(pv(t.id), 1);
		assert.equal(tab(t.id).groupId, [...nativeOf(a)][0]);
		assert.ok(tab(t.id).hidden, 'inactive group is hidden');
	},

	// the user middle-clicks a link (Firefox puts the tab into the opener's
	// native group) and switches groups right away: no fight with the sync
	async userLinkThenSwitch() {
		setup();
		const {w, a, c} = existingPanorama();
		await boot();
		const na = [...nativeOf(a)][0];
		const t = b._userOpenLink(a[1]);
		await b.tabs.update(c[0], {active: true});
		await sleep(800);
		console.log(dump());
		assert.equal(pv(t.id), 1);
		assert.equal(tab(t.id).groupId, na);
		assert.equal(b._winValues.get(w).activeGroup, 2);
		const n = b._log.filter(x => x[0] == 'group').length;
		await sleep(500);
		assert.equal(b._log.filter(x => x[0] == 'group').length, n, 'settled');
		assert.equal(pv(t.id), 1);
	},

	// a tab that opens while the overview tab is being created must not get
	// the overview's "no group" (-1); the overview tab itself must
	async toggleViewRace() {
		setup();
		const {w, a} = existingPanorama();
		await boot();
		const core = await import(SRC + 'core.js');
		const p = b.tabs.create({windowId: w, url: 'https://example.com/new'});
		await core.toggleView();
		const t = await p;
		await sleep(800);
		console.log(dump());
		const view = b._tabs.find(x => x.url == core.getPanoramaViewURL());
		assert.ok(view);
		assert.equal(pv(view.id), -1);
		assert.equal(view.groupId, -1);
		assert.equal(pv(t.id), 1);
		assert.equal(tab(t.id).groupId, [...nativeOf(a)][0]);
	},

	// a link opened from a pinned tab goes to the active group (see also #143)
	async pinnedOpener() {
		setup();
		const {w, a, c} = existingPanorama();
		const pinned = b._addTab(w, {pinned: true});
		b._tabValues.set(pinned.id, {groupId: -1});
		await boot();
		await b.tabs.update(c[0], {active: true}); // group 2 is active
		await sleep(400);
		const t = b._userOpenLink(pinned.id);
		await sleep(800);
		console.log(dump());
		assert.equal(pv(pinned.id), -1);
		assert.equal(pv(t.id), 2);
		assert.equal(tab(t.id).groupId, [...nativeOf(c)][0]);
	},

	// a new tab (no opener) gets the group that was active when it opened,
	// even if the user switches groups right after
	async newTabThenSwitch() {
		setup();
		const {w, a, c} = existingPanorama();
		await boot();
		const t = await b.tabs.create({windowId: w, active: true});
		b.tabs.onActivated.fire({tabId: t.id, windowId: w});
		await sleep(20);
		await b.tabs.update(c[0], {active: true}); // switch to group 2
		await sleep(800);
		console.log(dump());
		assert.equal(pv(t.id), 1);
		assert.equal(tab(t.id).groupId, [...nativeOf(a)][0]);
		assert.ok(tab(c[0]).active);
		assert.equal(b._winValues.get(w).activeGroup, 2, 'active group follows the active tab');
		assert.ok(tab(t.id).hidden);
	},

	// a tab that already has a group (e.g. restored) keeps it even if it has an opener
	async existingGroupWinsOverOpener() {
		setup();
		const {w, a, c} = existingPanorama();
		await boot();
		const t = b._addTab(w, {openerTabId: a[0]});
		b._tabValues.set(t.id, {groupId: 2});
		b.tabs.onCreated.fire(await b.tabs.get(t.id));
		await sleep(400);
		assert.equal(pv(t.id), 2);
	},
};
