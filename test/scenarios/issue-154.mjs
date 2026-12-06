// Issue #154: Panorama View as the new tab page (option "newTabView", off by default)

import assert from 'node:assert/strict';
import {setup, b, sleep, boot, existingPanorama, pv, SRC} from '../lib.mjs';

const viewURL = 'moz-extension://x/panorama/view.html';
const views   = (w) => b._tabs.filter(t => t.url == viewURL && (w == undefined || t.windowId == w));
const tab     = (id) => b._tabs.find(t => t.id == id);
const active  = (w) => b._tabs.find(t => t.windowId == w && t.active);

async function bootWith(newTabView, options) {
	setup(options);
	const panorama = existingPanorama();
	if (newTabView != undefined) await b.storage.local.set({newTabView});
	await boot();
	return panorama;
}

// the new tab became the window's overview tab, like one opened by toggleView
function assertOverview(t, {w, a, c, d}) {
	assert.equal(tab(t.id)?.url, viewURL, 'the new tab shows the overview');
	assert.equal(pv(t.id), -1, 'the overview tab has no group');
	assert.equal(tab(t.id).groupId, -1, 'and no native group');
	assert.ok(tab(t.id).active, 'and is active');
	assert.equal(views(w).length, 1, 'one overview tab');
	for (const id of [...c, ...d]) assert.ok(tab(id).hidden, `tab ${id} of an inactive group is hidden`);
	assert.ok(a.filter(id => !tab(id).hidden).length <= 1, 'the active group is hidden too (one tab may stay visible)');
}

export const scenarios = {

	async offByDefault() {
		const {w} = await bootWith(undefined);
		const t = b._userNewTab(w);
		const t2 = b._userNewTab(w, {direct: true});
		await sleep(600);
		assert.equal(tab(t.id).url, 'about:newtab', 'nothing redirected');
		assert.equal(tab(t2.id).url, 'about:newtab', 'nothing redirected');
		assert.equal(pv(t.id), 1, 'an ordinary tab of the active group');
		assert.equal(pv(t2.id), 1);
		assert.equal(views().length, 0);
		assert.equal(b._log.filter(x => x[0] == 'navigate').length, 0);
	},

	async newTabBecomesOverview() {
		const panorama = await bootWith(true);
		const count = b._tabs.length;
		const t = b._userNewTab(panorama.w);
		await sleep(600);
		assertOverview(t, panorama);
		assert.equal(b._tabs.length, count + 1, 'no tab closed');
	},

	async newTabPageReportedRightAway() {
		const panorama = await bootWith(true);
		const t = b._userNewTab(panorama.w, {direct: true, loads: 'about:home'});
		await sleep(600);
		assertOverview(t, panorama);
	},

	async secondNewTabActivatesOverview() {
		const panorama = await bootWith(true);
		const {w, a} = panorama;
		const t = b._userNewTab(w);
		await sleep(600);
		assertOverview(t, panorama);

		await b.tabs.update(a[1], {active: true});
		await sleep(400);
		assert.ok(!tab(a[0]).hidden && !tab(a[1]).hidden, 'back in the group');

		const t2 = b._userNewTab(w);
		await sleep(600);
		assert.equal(tab(t2.id), undefined, 'the second new tab is closed');
		assert.equal(views(w).length, 1, 'still one overview tab');
		assert.equal(active(w).id, t.id, 'the overview tab is active');
		assertOverview(t, panorama);

		// a new tab while the overview is active
		const t3 = b._userNewTab(w);
		await sleep(600);
		assert.equal(tab(t3.id), undefined, 'closed');
		assert.equal(active(w).id, t.id);
		assert.equal(views(w).length, 1);
	},

	async ownTabsNotRedirected() {
		// like Firefox, tabs.create without a URL loads about:newtab
		const {w} = await bootWith(true, {newTabPage: 'about:newtab'});
		const {addon} = await import(SRC + 'addon.js');

		// the overview's "+" tile (panorama-api.js sends browser.tabs.create to addon.tabs.create)
		const plus = await addon.tabs.create({active: true, groupId: 2});
		await sleep(600);
		assert.equal(tab(plus.id).url, 'about:newtab', '"+" tile tab not redirected');
		assert.equal(pv(plus.id), 2);
		assert.equal(views().length, 0);

		// same through the message the overview page sends
		const listener = b.runtime.onMessage.listeners.find(f => f.name == 'handleActions');
		const viaMessage = await listener({action: 'browser.tabs.create', info: {active: true, groupId: 4}}, {id: b.runtime.id, tab: {windowId: w}});
		await sleep(600);
		assert.equal(tab(viaMessage.id).url, 'about:newtab');
		assert.equal(pv(viaMessage.id), 4);

		// "new group" command: opens a tab in the new group
		const before = new Set(b._tabs.map(t => t.id));
		for (const f of b.commands.onCommand.listeners) f('new_tab_group');
		await sleep(600);
		const fresh = b._tabs.filter(t => !before.has(t.id));
		assert.equal(fresh.length, 1);
		assert.equal(fresh[0].url, 'about:newtab', 'new group tab not redirected');
		assert.ok(pv(fresh[0].id) > 4, 'in the new group');
		assert.equal(views().length, 0);

		// the toggle command opens one overview tab
		for (const f of b.commands.onCommand.listeners) f('toggle_panorama_view');
		await sleep(600);
		assert.equal(views().length, 1);
		assert.equal(tab(fresh[0].id).url, 'about:newtab');
	},

	async otherTabsNotRedirected() {
		const {w, a} = await bootWith(true);

		// links opened in a new tab (they have an opener), even if they end up on about:newtab
		const link = b._userOpenLink(a[0], {active: true});
		const blankLink = b._userOpenLink(a[0], {url: 'about:blank', active: true});
		b._userNavigate(blankLink.id, 'about:newtab');
		await sleep(600);
		assert.equal(tab(blankLink.id).url, 'about:newtab', 'a tab with an opener is not redirected');

		// a bookmark or an address opened in a new tab: about:blank, then a real URL
		const bookmark = b._userNewTab(w, {loads: 'https://example.org/bookmark'});

		// a tab that stays about:blank
		const blank = b._userNewTab(w, {loads: null});

		// a new tab opened in the background
		const background = b._userNewTab(w, {direct: true, active: false});

		await sleep(600);
		assert.equal(views().length, 0, 'no overview opened');
		assert.equal(tab(link.id).url.startsWith('https://example.com/link'), true);
		assert.equal(tab(blankLink.id).url, 'about:newtab');
		assert.equal(tab(bookmark.id).url, 'https://example.org/bookmark');
		assert.equal(tab(blank.id).url, 'about:blank');
		assert.equal(tab(background.id).url, 'about:newtab');

		// later navigation to the new tab page (e.g. the Home button) is not a new tab
		b._userNavigate(bookmark.id, 'about:home');
		await sleep(600);
		assert.equal(tab(bookmark.id).url, 'about:home');
		assert.equal(views().length, 0);
		for (const t of [link, blankLink, bookmark, blank, background]) {
			assert.equal(pv(t.id), 1, `tab ${t.id} is an ordinary tab of the active group`);
		}
	},

	async restoredWindowNotRedirected() {
		const {w} = await bootWith(true);
		const w2 = b._addWindow();
		await sleep(400);
		const t = b._userNewTab(w2, {direct: true, active: false});
		b._addTab(w2, {url: 'about:newtab'});
		await sleep(400);
		const closed = b._closeWindow(w2);
		await sleep(200);
		const {w: w3, tabIds} = b._restoreWindow(closed);
		await sleep(2500);
		assert.equal(views().length, 0, 'restored new tab pages stay as they are');
		for (const id of tabIds) assert.notEqual(tab(id).url, viewURL);
		assert.equal(tab(t.id), undefined);
	},

	async overviewTabNavigatesAway() {
		const panorama = await bootWith(true);
		const {w, a, c, d} = panorama;
		const t = b._userNewTab(w);
		await sleep(600);
		assertOverview(t, panorama);

		// the user types an address in the overview tab
		b._userNavigate(t.id, 'https://example.org/typed');
		await sleep(600);
		assert.equal(pv(t.id), 1, 'it gets the active group');
		assert.equal(tab(t.id).groupId, tab(a[0]).groupId, 'and its native group');
		assert.ok(!tab(t.id).hidden && tab(t.id).active);
		for (const id of a) assert.ok(!tab(id).hidden, `tab ${id} of the active group is shown again`);
		for (const id of [...c, ...d]) assert.ok(tab(id).hidden, `tab ${id} of an inactive group stays hidden`);
		assert.equal(views(w).length, 0);

		// a later new tab becomes an overview again
		const t2 = b._userNewTab(w);
		await sleep(600);
		assertOverview(t2, panorama);
	},

	// also without the option: the overview tab opened with the toolbar button used to stay
	// without a group after navigating away, and was then hidden with the inactive groups
	async toggledOverviewNavigatesAway() {
		const {w, a, c} = await bootWith(undefined);
		const core = await import(SRC + 'core.js');
		await core.toggleView();
		await sleep(400);
		const view = views(w)[0];
		assert.ok(view && view.active);
		assert.equal(pv(view.id), -1);

		b._userNavigate(view.id, 'https://example.org/typed');
		await sleep(600);
		assert.equal(pv(view.id), 1, 'it gets the active group');
		for (const id of a) assert.ok(!tab(id).hidden, `tab ${id} of the active group is shown again`);

		// switching groups and back keeps it with its group
		const {addon} = await import(SRC + 'addon.js');
		await b.tabs.update(c[0], {active: true});
		await sleep(400);
		assert.ok(tab(view.id).hidden, 'hidden with its group');
		await b.tabs.update(a[0], {active: true});
		await sleep(400);
		assert.ok(!tab(view.id).hidden, 'shown with its group');
		assert.equal(await addon.tabGroups.getActiveId(w), 1);
	},

	async collapseMode() {
		setup();
		const {w, a, c} = existingPanorama();
		await b.storage.local.set({newTabView: true, tabBarMode: 'collapse'});
		await boot();
		const t = b._userNewTab(w);
		await sleep(600);
		assert.equal(tab(t.id).url, viewURL);
		assert.equal(pv(t.id), -1);
		assert.equal(tab(t.id).groupId, -1, 'not in a native group');
		assert.ok(b._tabs.every(x => !x.hidden), 'nothing hidden in collapse mode');

		b._userNavigate(t.id, 'https://example.org/typed');
		await sleep(600);
		assert.equal(pv(t.id), 1);
		assert.equal(tab(t.id).groupId, tab(a[0]).groupId, 'in the active native group');
		assert.notEqual(tab(c[0]).groupId, tab(a[0]).groupId);
	},

	async turningOffAndOn() {
		const panorama = await bootWith(true);
		const {w} = panorama;
		await b.storage.local.set({newTabView: false});
		const t = b._userNewTab(w);
		await sleep(600);
		assert.equal(tab(t.id).url, 'about:newtab', 'off: not redirected');
		assert.equal(pv(t.id), 1);
		assert.equal(views().length, 0);

		await b.storage.local.set({newTabView: true});
		const t2 = b._userNewTab(w);
		await sleep(600);
		assertOverview(t2, panorama);
	},
};
