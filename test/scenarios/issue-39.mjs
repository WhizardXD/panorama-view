// Issue #39 (and #19): tab context menu "Move to Group".

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, pv, groupsOf, dump, existingPanorama} from '../lib.mjs';

const PARENT = 'moveTabToGroup';

const tabOf = (id) => b.tabs.get(id);
const children = () => [...b._menus.items.values()].filter(i => i.parentId == PARENT);
const byTitle = (title) => children().find(i => i.title == title);

async function open(id) {
	const tab = await tabOf(id);
	await b._menuEvent('onShown', {menuIds: [PARENT], contexts: ['tab']}, tab);
	return tab;
}
async function click(menuItemId, tab) {
	await b._menuEvent('onClicked', {menuItemId}, tab);
	await b._menuEvent('onHidden');
	await sleep(50);
}
const hidden = (id) => b._tabs.find(t => t.id == id).hidden;
const active = () => b._tabs.find(t => t.active).id;

export const scenarios = {
	async submenuListsGroups() {
		setup();
		const {w, a, c} = existingPanorama();
		await boot();
		await open(c[0]);
		assert.ok(b._menus.items.get(PARENT).contexts.includes('tab'));
		assert.deepEqual(children().filter(i => i.type != 'separator').map(i => i.title), ['Empty', 'Fun', 'Solo', 'Work', b.i18n.getMessage('moveTabToNewGroup')], dump());
		assert.equal(byTitle('Fun').enabled, false, 'current group disabled');
		assert.equal(byTitle('Work').enabled, true);
		assert.ok(b._menus.calls.some(c => c[0] == 'refresh'), 'menu refreshed');
		await b._menuEvent('onHidden');
		assert.equal(children().length, 0, 'cleaned up on hide');
		// titles are read again on every show
		const {addon} = await import('../../src/background/addon.js');
		await addon.tabGroups.update(1, {title: 'A & B'});
		await open(c[0]);
		assert.ok(byTitle('A && B'), 'ampersand escaped: ' + children().map(i => i.title));
		assert.equal(byTitle('Work'), undefined);
		await b._menuEvent('onHidden');
	},

	async moveOneTab() {
		setup();
		const {w, a, c} = existingPanorama();
		await boot();
		const tab = await open(c[1]);
		await click(PARENT + ':4', tab);
		console.log(dump());
		await sleep(300); // native group sync is debounced
		assert.equal(pv(c[1]), 4);
		assert.equal(pv(c[0]), 2);
		assert.equal(hidden(c[1]), true, 'moved tab hidden: not in the active group');
		assert.equal(active(), a[0], 'active tab stays');
		assert.equal(b._winValues.get(w).activeGroup, 1);
		const n = (id) => b._tabs.find(t => t.id == id).groupId;
		const solo = b._tabs.find(t => pv(t.id) == 4 && t.id != c[1]);
		assert.equal(n(c[1]), n(solo.id), 'native group synced');
	},

	async moveHighlightedTabs() {
		setup();
		const {a, c} = existingPanorama();
		await boot();
		// Firefox always highlights the active tab; select a hidden group's tabs by
		// activating one of them, as when the user picks the tab in the strip
		await b.tabs.update(a[1], {active: true});
		await sleep(50);
		b._highlight([a[1], a[2]]);
		const tab = await open(a[1]);
		await click(PARENT + ':4', tab);
		console.log(dump());
		for (const id of [a[1], a[2]]) assert.equal(pv(id), 4);
		assert.equal(pv(a[0]), 1, 'not selected, stays');
		assert.equal(b._winValues.get(b._tabs[0].windowId).activeGroup, 4, 'followed the active tab');
		assert.equal(active(), a[1]);
		assert.equal(hidden(a[2]), false);
		assert.equal(hidden(a[0]), true);
	},

	async clickedTabNotHighlighted() {
		setup();
		const {a, c} = existingPanorama();
		await boot();
		b._highlight([a[0], a[1]]);
		const tab = await open(c[0]); // right-click a tab outside the selection
		await click(PARENT + ':4', tab);
		assert.equal(pv(c[0]), 4);
		assert.equal(pv(a[0]), 1); assert.equal(pv(a[1]), 1);
		assert.equal(hidden(c[0]), true);
	},

	async newGroup() {
		setup();
		const {w, a, c} = existingPanorama();
		await boot();
		await b.tabs.update(c[0], {active: true});
		await sleep(50);
		b._highlight([c[0], c[1]]);
		const tab = await open(c[0]);
		await click(PARENT + ':new', tab);
		console.log(dump(), JSON.stringify(groupsOf(w)));
		const groups = groupsOf(w);
		assert.equal(groups.length, 5);
		const g = groups[groups.length - 1];
		assert.equal(g.title, 'Unnamed');
		assert.equal(pv(c[0]), g.id); assert.equal(pv(c[1]), g.id);
		assert.equal(b._winValues.get(w).activeGroup, g.id, 'followed the active tab to the new group');
		assert.equal(active(), c[0]);
		assert.equal(hidden(c[1]), false);
		assert.equal(hidden(a[0]), true);
	},

	async activeTabMovesAway() {
		setup();
		const {w, a, c} = existingPanorama();
		await boot();
		assert.equal(active(), a[0]);
		const tab = await open(a[0]);
		await click(PARENT + ':2', tab);
		console.log(dump());
		assert.equal(pv(a[0]), 2);
		assert.equal(b._winValues.get(w).activeGroup, 2, 'followed the tab to its group');
		assert.equal(active(), a[0]);
		assert.equal(hidden(a[0]), false);
		assert.equal(hidden(c[0]), false, 'target group shown');
		assert.equal(hidden(a[1]), true, 'old group hidden');
	},

	async pinnedTabs() {
		setup();
		const {w, a, c} = existingPanorama();
		const p = b._addTab(w, {pinned: true}).id;
		await boot();
		// pinned clicked tab: menu disabled
		await open(p);
		assert.equal(b._menus.items.get(PARENT).enabled, false);
		assert.equal(children().length, 0);
		await b._menuEvent('onHidden');
		assert.equal(b._menus.items.get(PARENT).enabled, true, 'enabled again for the next tab');
		// a pinned tab in a selection stays put
		b._highlight([p, a[0], a[1]]);
		const tab = await open(a[1]);
		await click(PARENT + ':4', tab);
		assert.equal(pv(a[0]), 4); assert.equal(pv(a[1]), 4); assert.equal(pv(a[2]), 1);
		assert.notEqual(pv(p), 4);
		assert.equal(b._tabs.find(t => t.id == p).pinned, true);
		assert.equal(hidden(p), false);
	},
};
