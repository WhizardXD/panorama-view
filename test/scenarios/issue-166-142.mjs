// Scenarios for #166 (closing a group's last tab closes the window) and
// #142 (closing a tab at the end of a group focuses another group)

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, pv, dump, existingPanorama, SRC} from '../lib.mjs';

const viewTab = () => b._tabs.find(t => t.url.endsWith('panorama/view.html'));
const activeTab = (w) => b._tabs.find(t => t.windowId == w && t.active);

export const scenarios = {
	async lastTabKeepsWindow() {
		setup();
		const {w, d} = existingPanorama();
		await boot();
		await b.tabs.update(d[0], {active: true});  // "Solo", a single tab; every other group is hidden
		await sleep(600);
		console.log(dump());
		await b.tabs.remove(d[0]);
		await sleep(600);
		console.log(dump());
		assert.equal(b._closedWindows.length, 0, 'window must not close');
		assert.ok(b._tabs.some(t => t.windowId == w), 'window still has tabs');
		assert.ok(viewTab(), 'overview tab is open');
		assert.ok(activeTab(w).id == viewTab().id, 'overview selected, not a tab of another group');
	},
	async closingWholeGroupKeepsOtherGroups() {
		setup();
		const {w, a, c} = existingPanorama();
		await boot();
		await b.tabs.update(a[1], {active: true});  // other groups get hidden
		await sleep(600);
		// close the tabs of the active group one by one
		for (const id of [...a].reverse()) {
			await b.tabs.remove(id);
			await sleep(600);
			assert.equal(b._closedWindows.length, 0, 'window must not close after closing ' + id);
		}
		console.log(dump());
		for (const id of c) assert.ok(b._tabs.some(t => t.id == id), 'tab of other group kept');
		assert.equal(activeTab(w).id, viewTab().id);
	},
	async overviewHiddenAgain() {
		setup();
		const {w, d} = existingPanorama();
		await boot();
		await b.tabs.update(d[0], {active: true});
		await sleep(600);
		assert.ok(viewTab() && !viewTab().hidden, 'overview kept visible next to the last tab');
		const t = await b.tabs.create({windowId: w});
		await sleep(700);
		console.log(dump());
		assert.equal(pv(t.id), 4);
		assert.ok(viewTab().hidden, 'overview hidden once the group has two tabs');
	},
	async noOverviewWhenNothingHidden() {
		setup();
		const w = b._addWindow();
		await boot();
		assert.equal(b._tabs.filter(t => t.windowId == w).length, 1);
		await sleep(300);
		assert.equal(viewTab(), undefined, 'single group, single tab: nothing to protect');
	},
	async closeStaysInGroupHideMode() {
		setup();
		const {w, a, c} = existingPanorama();
		await boot();
		b._tabs.find(t => t.id == a[0]).lastAccessed = Date.now() - 5000;
		b._tabs.find(t => t.id == a[1]).lastAccessed = Date.now() - 3000;
		await b.tabs.update(a[2], {active: true});
		await sleep(600);
		await b.tabs.remove(a[2]);
		await sleep(600);
		console.log(dump());
		assert.equal(pv(activeTab(w).id), 1);
	},
	async closeStaysInGroupCollapseMode() {
		setup();
		const {w, a, c} = existingPanorama();
		b._storage.tabBarMode = 'collapse';
		await boot();
		// a[0] a[1] a[2] | c[0] c[1] | d[0]: the tab after a[2] belongs to another group
		await b.tabs.update(a[1], {active: true});
		await sleep(400);
		await b.tabs.update(a[2], {active: true});
		await sleep(600);
		await b.tabs.remove(a[2]);
		await sleep(600);
		console.log(dump());
		assert.equal(activeTab(w).id, a[1], 'most recently used tab of the same group');
		assert.equal(b._winValues.get(w).activeGroup, 1);
	},
	async closeLastOfGroupCollapseMode() {
		setup();
		const {w, a, c, d} = existingPanorama();
		b._storage.tabBarMode = 'collapse';
		await boot();
		await b.tabs.update(d[0], {active: true});
		await sleep(600);
		await b.tabs.remove(d[0]);
		await sleep(600);
		console.log(dump());
		assert.equal(b._closedWindows.length, 0);
		assert.ok(b._tabs.some(t => t.windowId == w));
		assert.equal(b._tabs.filter(t => t.url.endsWith('panorama/view.html')).length, 0, 'collapse mode: no overview forced');
	},
	async closingOverviewKeepsWindow() {
		setup();
		const {w, a, c} = existingPanorama();
		await boot();
		const core = await import(SRC + 'core.js');
		await core.toggleView();   // overview active: all group tabs hidden
		await sleep(700);
		console.log(dump());
		assert.ok(viewTab().active);
		assert.ok(b._tabs.some(t => t.windowId == w && !t.hidden && t.id != viewTab().id), 'a group tab stays visible');
		assert.ok(b._tabs.filter(t => t.id != viewTab().id).filter(t => t.hidden).length >= 3, 'other tabs hidden');
		await b.tabs.remove(viewTab().id);
		await sleep(600);
		console.log(dump());
		assert.equal(b._closedWindows.length, 0, 'window must not close');
		assert.equal(b._tabs.filter(t => t.windowId == w && !t.url.endsWith('view.html')).length, 6, 'no tab lost');
	},
};
