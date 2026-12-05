// Scenarios for #147: the overview works when its tab is pinned

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, pv, existingPanorama, dump} from '../lib.mjs';

const VIEW = 'moz-extension://x/panorama/view.html';

async function withOverview(pinned) {
	const {w, a, c, d} = existingPanorama();
	await boot();
	const view = b._addTab(w, {url: VIEW});
	b._tabValues.set(view.id, {groupId: -1});
	if (pinned) view.pinned = true;
	return {w, a, c, d, view};
}

// The group tabs are hidden, except one tab of the active group, which #166 keeps visible so that
// closing the overview can't close the window
function assertOverviewLayout(activeGroup, otherGroups) {
	for (const id of otherGroups) assert.ok(b._tabs.find(t => t.id == id).hidden, 'tab ' + id + ' hidden');
	const visible = activeGroup.filter(id => !b._tabs.find(t => t.id == id).hidden);
	assert.equal(visible.length, 1, 'one tab of the active group stays visible');
}

export const scenarios = {
	async pinnedOverviewHidesTabs() {
		setup();
		const {a, c, d, view} = await withOverview(true);
		await b.tabs.update(view.id, {active: true});
		await sleep(400);
		console.log(dump());
		assertOverviewLayout(a, [...c, ...d]);
		assert.equal(b._tabs.find(t => t.id == view.id).hidden, false);
	},
	async unpinnedOverviewStillHidesTabs() {
		setup();
		const {a, c, view} = await withOverview(false);
		await b.tabs.update(view.id, {active: true});
		await sleep(400);
		assertOverviewLayout(a, c);
	},
	async unpinOverviewKeepsNoGroup() {
		setup();
		const {w, view} = await withOverview(true);
		await b.tabs.update(view.id, {active: true});
		await sleep(300);
		await b.tabs.update(view.id, {pinned: false});
		await sleep(400);
		assert.equal(pv(view.id), -1);
		assert.equal(b._tabs.find(t => t.id == view.id).hidden, false);
	},
	async normalPinnedTabUnchanged() {
		setup();
		const {w, a, c, view} = await withOverview(false);
		await b.tabs.update(a[1], {pinned: true});
		await sleep(300);
		assert.equal(pv(a[1]), -1);
		await b.tabs.update(a[1], {pinned: false});
		await sleep(300);
		assert.equal(pv(a[1]), 1, 'unpinned tab joins the active group');
	},
};
