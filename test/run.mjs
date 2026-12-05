// Runs Panorama View's background page against a simulated Firefox API.
//   node --import ./test/register.mjs test/run.mjs          (all scenarios)
//   node --import ./test/register.mjs test/run.mjs migrate  (one scenario)

import {makeBrowser} from './fakebrowser.mjs';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const scenario = process.argv[2];
const b = globalThis.browser = makeBrowser({nativeGroups: scenario != 'legacy'});
globalThis.window = globalThis;
const sleep = b._sleep;

const SRC = new URL('../src/background/', import.meta.url).href;
async function boot() {
	const activeBefore = b._tabs.find(t => t.active)?.id;
	await import(SRC + 'background.js'); await sleep(800);
	assert.equal(b._tabs.find(t => t.active)?.id, activeBefore, 'boot must not change the active tab');
}
const pv = (id) => b._tabValues.get(id)?.groupId;
const groupsOf = (w) => b._winValues.get(w)?.groups || [];
const dump = () => b._tabs.map(t => `${t.id}:P${pv(t.id)}/N${t.groupId}${t.hidden ? 'h' : ''}${t.active ? '*' : ''}`).join(' ');
const nativeOf = (tabIds) => new Set(tabIds.map(id => b._tabs.find(t => t.id == id).groupId));

function existingPanorama() {
	const w = b._addWindow();
	const t1 = b._tabs[0];
	const a = [t1.id, b._addTab(w).id, b._addTab(w).id];
	const c = [b._addTab(w).id, b._addTab(w).id];
	const d = [b._addTab(w).id];
	b._winValues.set(w, {groups: [
		{id: 1, title: 'Work', windowId: w, cookieStoreId: 'firefox-default', sessionStorage: {}, lastAccessed: 1},
		{id: 2, title: 'Fun', windowId: w, cookieStoreId: 'firefox-default', sessionStorage: {}, lastAccessed: 2},
		{id: 3, title: 'Empty', windowId: w, cookieStoreId: 'firefox-default', sessionStorage: {}, lastAccessed: 3},
		{id: 4, title: 'Solo', windowId: w, cookieStoreId: 'firefox-default', sessionStorage: {}, lastAccessed: 4},
	], activeGroup: 1});
	for (const id of a) b._tabValues.set(id, {groupId: 1});
	for (const id of c) b._tabValues.set(id, {groupId: 2});
	for (const id of d) b._tabValues.set(id, {groupId: 4});
	return {w, a, c, d};
}

const scenarios = {
	async migrate() {
		const {w, a, c, d} = existingPanorama();
		await boot();
		console.log(dump());
		assert.equal(nativeOf(a).size, 1); assert.equal(nativeOf(c).size, 1); assert.equal(nativeOf(d).size, 1);
		const na = [...nativeOf(a)][0], nc = [...nativeOf(c)][0];
		assert.notEqual(na, -1); assert.notEqual(na, nc);
		assert.equal(b._groups.get(na).title, 'Work');
		assert.equal(b._groups.get(nc).title, 'Fun');
		assert.equal(b._groups.size, 3, 'empty group gets no native group');
		const colors = [...b._groups.values()].map(g => g.color);
		assert.equal(new Set(colors).size, 3, 'distinct colors ' + colors);
		assert.equal(groupsOf(w).length, 4);
		// hide mode: inactive groups collapsed, hidden once a tab is activated
		assert.equal(b._groups.get(nc).collapsed, true);
		assert.equal(b._groups.get(na).collapsed, false);
		await b.tabs.update(a[1], {active: true});
		await sleep(400);
		for (const id of c) assert.ok(b._tabs.find(t => t.id == id).hidden);
		// stable: no more API calls after settling
		const n = b._log.length; await sleep(500); assert.equal(b._log.filter(x => x[0] != 'msg').length, b._log.slice(0, n).filter(x => x[0] != 'msg').length, 'settled');
	},
	async restart() {
		// native groups already exist (restored by Firefox) with new ids
		const {w, a, c, d} = existingPanorama();
		const n1 = b._userGroup(a, undefined, 'Work'); const n2 = b._userGroup(c, undefined, 'Fun'); const n3 = b._userGroup(d, undefined, 'Solo');
		await sleep(10); b._log.length = 0;
		await boot();
		console.log(dump());
		assert.equal(b._log.filter(x => x[0] == 'group').length, 0, 'no regrouping');
		assert.equal(groupsOf(w).length, 4, 'no extra Panorama groups');
	},
	async freshInstall() {
		// user already has native groups, no Panorama data
		const w = b._addWindow();
		const loose = [b._tabs[0].id, b._addTab(w).id, b._addTab(w).id, b._addTab(w).id];
		const g1 = [b._addTab(w).id, b._addTab(w).id];
		const g2 = [b._addTab(w).id];
		const n1 = b._userGroup(g1, undefined, 'Research'); const n2 = b._userGroup(g2, undefined, 'Shop');
		await sleep(10);
		await boot();
		console.log(dump());
		const titles = groupsOf(w).map(g => g.title).sort();
		console.log(titles);
		assert.deepEqual(titles, ['Research', 'Shop', 'Unnamed']);
		assert.ok(b._groups.has(n1) && b._groups.has(n2), 'user groups kept');
		assert.equal(b._groups.get(n1).title, 'Research');
		assert.deepEqual([...nativeOf(g1)], [n1]);
		assert.equal(nativeOf(loose).size, 1); assert.ok(![n1, n2].includes([...nativeOf(loose)][0]));
		const pR = groupsOf(w).find(g => g.title == 'Research').id;
		for (const id of g1) assert.equal(pv(id), pR);
	},
	async userMovesTab() {
		const {w, a, c} = existingPanorama();
		await boot();
		const nc = [...nativeOf(c)][0];
		b._userGroup([a[1]], nc);  // drag tab into "Fun" in the tab strip
		await sleep(500);
		console.log(dump());
		assert.equal(pv(a[1]), 2);
		assert.ok(b._log.some(x => x[0] == 'msg' && x[1].event == 'browser.tabs.onUpdated' && x[1].changeInfo.groupId == 2));
	},
	async panoramaMovesTab() {
		const {w, a, c} = existingPanorama();
		await boot();
		const {addon} = await import(SRC + 'addon.js');
		await addon.tabs.move([c[0]], {index: -1, windowId: w, groupId: 1});
		await sleep(500);
		console.log(dump());
		assert.equal(pv(c[0]), 1);
		assert.deepEqual([...nativeOf([...a, c[0]])].length, 1);
	},
	async renameBothWays() {
		const {w, a} = existingPanorama();
		await boot();
		const na = [...nativeOf(a)][0];
		b._userUpdateGroup(na, {title: 'Job', color: 'red'});
		await sleep(400);
		const g = groupsOf(w).find(g => g.id == 1);
		assert.equal(g.title, 'Job'); assert.equal(g.color, 'red');
		const {addon} = await import(SRC + 'addon.js');
		await addon.tabGroups.update(1, {title: 'Office'});
		await sleep(400);
		assert.equal(b._groups.get(na).title, 'Office');
		assert.equal(b._groups.get(na).color, 'red');
	},
	async userCreatesGroup() {
		const {w, a} = existingPanorama();
		await boot();
		const t = b._addTab(w); b._tabValues.set(t.id, {groupId: 1}); // already-known tab
		await sleep(300);
		const n = b._userGroup([a[2], t.id], undefined, 'New stuff');
		await sleep(500);
		console.log(dump());
		const g = groupsOf(w).find(g => g.title == 'New stuff');
		assert.ok(g, 'adopted');
		assert.equal(pv(a[2]), g.id); assert.equal(pv(t.id), g.id);
		assert.ok(b._groups.has(n));
		assert.equal(b._log.filter(x => x[0] == 'msg' && x[1].event == 'browser.tabGroups.onCreated').length >= 1, true);
	},
	async collapseMode() {
		const {w, a, c, d} = existingPanorama();
		b._storage.tabBarMode = 'collapse';
		await boot();
		console.log(dump());
		assert.ok(b._tabs.every(t => !t.hidden), 'nothing hidden');
		const na = [...nativeOf(a)][0], nc = [...nativeOf(c)][0];
		assert.equal(b._groups.get(na).collapsed, false);
		assert.equal(b._groups.get(nc).collapsed, true);
		// user activates tab in "Fun"
		await b.tabs.update(c[0], {active: true});
		await sleep(600);
		assert.equal(b._winValues.get(w).activeGroup, 2);
		assert.equal(b._groups.get(na).collapsed, true);
		assert.equal(b._groups.get(nc).collapsed, false);
		// user expands "Solo" in the tab strip -> switch to it
		const nd = [...nativeOf(d)][0];
		b._userUpdateGroup(nd, {collapsed: false});
		await sleep(600);
		assert.equal(b._winValues.get(w).activeGroup, 4);
		assert.ok(b._tabs.find(t => t.id == d[0]).active);
		// switch mode back to hide
		await b.storage.local.set({tabBarMode: 'hide'});
		await sleep(400);
		for (const id of a) assert.ok(b._tabs.find(t => t.id == id).hidden);
	},
	async removeGroup() {
		const {w, a, c} = existingPanorama();
		await boot();
		const nc = [...nativeOf(c)][0];
		const {addon} = await import(SRC + 'addon.js');
		await addon.tabGroups.remove(2);
		await sleep(400);
		assert.ok(!b._groups.has(nc));
		assert.ok(!groupsOf(w).some(g => g.id == 2));
	},
	async viewTabStaysUngrouped() {
		const {w, a} = existingPanorama();
		await boot();
		const core = await import(SRC + 'core.js');
		await core.toggleView();
		await sleep(500);
		const view = b._tabs.find(t => t.url.endsWith('panorama/view.html'));
		assert.ok(view); assert.equal(view.groupId, -1); assert.equal(pv(view.id), -1);
		console.log(dump());
	},
	async legacy() {
		// Firefox without native groups: behaves as before
		const {w, a, c} = existingPanorama();
		await boot();
		assert.ok(!b.tabGroups);
		await b.tabs.update(a[1], {active: true});
		await sleep(400);
		for (const id of c) assert.ok(b._tabs.find(t => t.id == id).hidden);
		for (const id of a) assert.ok(!b._tabs.find(t => t.id == id).hidden);
	},
	async newTabInGroup() {
		const {w, a} = existingPanorama();
		await boot();
		const t = await b.tabs.create({windowId: w});
		await sleep(600);
		console.log(dump());
		assert.equal(pv(t.id), 1);
		assert.equal(b._tabs.find(x => x.id == t.id).groupId, [...nativeOf(a)][0]);
	},
	async backupColor() {
		const {w} = existingPanorama();
		await boot();
		const backup = await import(SRC + 'backup.js');
		const data = await backup.create();
		const colors = data.windows[0].tabGroups.map(g => g.color);
		console.log(colors);
		assert.equal(colors.filter(Boolean).length, 4);
		assert.equal(new Set(colors).size, 4);
	},
};

if (scenario == undefined) {
	// each scenario needs fresh modules, so run each one in its own process
	let failed = 0;
	for (const name of Object.keys(scenarios)) {
		const result = spawnSync(process.execPath, ['--import', fileURLToPath(new URL('./register.mjs', import.meta.url)), fileURLToPath(import.meta.url), name], {encoding: 'utf8', timeout: 60000});
		const passed = result.status == 0;
		if (!passed) failed++;
		console.log(passed ? 'PASS' : 'FAIL', name);
		if (!passed) console.log(result.stdout, result.stderr);
	}
	process.exit(failed ? 1 : 0);
}

try {
	await scenarios[scenario]();
	console.log('PASS', scenario);
	process.exit(0);
} catch (e) {
	console.log(dump());
	console.log('FAIL', scenario, e);
	process.exit(1);
}
