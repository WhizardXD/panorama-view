// Shared helpers for test scenarios. Every scenario starts with setup(),
// which installs a fresh fake `browser` global (see fakebrowser.mjs).

import assert from 'node:assert/strict';
import {makeBrowser} from './fakebrowser.mjs';

export const SRC = new URL('../src/background/', import.meta.url).href;

export let b = undefined;

export function setup(options = {}) {
	b = globalThis.browser = makeBrowser(options);
	globalThis.window = globalThis;
	return b;
}

export const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// starts the background page (background.js runs init() on import)
export async function boot() {
	const activeBefore = b._tabs.find(t => t.active)?.id;
	await import(SRC + 'background.js'); await sleep(800);
	assert.equal(b._tabs.find(t => t.active)?.id, activeBefore, 'boot must not change the active tab');
}

// Panorama View group ID of a tab
export const pv = (id) => b._tabValues.get(id)?.groupId;
// Panorama View groups saved for a window
export const groupsOf = (w) => b._winValues.get(w)?.groups || [];
// one line per tab: id:P<panorama group>/N<native group>, h = hidden, * = active
export const dump = () => b ? b._tabs.map(t => `${t.id}:P${pv(t.id)}/N${t.groupId}${t.hidden ? 'h' : ''}${t.active ? '*' : ''}`).join(' ') : '';
// set of native group IDs of the given tabs
export const nativeOf = (tabIds) => new Set(tabIds.map(id => b._tabs.find(t => t.id == id).groupId));

// one window with Panorama View data saved: groups 1 "Work" (3 tabs, active),
// 2 "Fun" (2 tabs), 3 "Empty" (no tabs), 4 "Solo" (1 tab)
export function existingPanorama() {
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
