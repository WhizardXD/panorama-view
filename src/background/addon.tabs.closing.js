
'use strict';

import {addon} from './addon.js';
import * as core from './core.js';
import * as native from './native.js';

// What happens when the active tab is closed (issues #166 and #142).
//
// Hide mode: closing the last visible tab closes the window, and Firefox marks the hidden tabs of
// the other groups as not restorable. So while the active group is down to one visible tab (and
// other tabs are hidden) the Panorama View tab is kept in the tab strip as a second visible tab.
//
// All modes: the active tab's successor (the tab Firefox selects when it closes) is the most
// recently used tab of the same group, or the Panorama View tab if there is none, so closing a
// tab never switches to another group.

const DELAY = 100; // let hide/show and group changes settle first

const timers = new Map(); // windowId -> timeout
const running = new Map(); // windowId -> promise of the running update


export function initialize() {
	browser.tabs.onActivated.addListener((activeInfo) => schedule(activeInfo.windowId));
	browser.tabs.onRemoved.addListener((tabId, removeInfo) => {
		if (!removeInfo.isWindowClosing) schedule(removeInfo.windowId);
	});
	browser.tabs.onCreated.addListener((tab) => schedule(tab.windowId));
	browser.tabs.onAttached.addListener((tabId, attachInfo) => schedule(attachInfo.newWindowId));
	browser.tabs.onDetached.addListener((tabId, detachInfo) => schedule(detachInfo.oldWindowId));
	browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
		if (changeInfo.hasOwnProperty('pinned') || changeInfo.hasOwnProperty('hidden') || changeInfo.hasOwnProperty('groupId')) {
			schedule(tab.windowId);
		}
	});
}


export function schedule(windowId) {
	if (windowId == undefined) return;
	clearTimeout(timers.get(windowId));
	timers.set(windowId, setTimeout(async() => {
		timers.delete(windowId);
		await running.get(windowId); // one update per window at a time
		const update = prepare(windowId).catch(error => {});
		running.set(windowId, update);
		await update;
		if (running.get(windowId) == update) running.delete(windowId);
	}, DELAY));
}


async function prepare(windowId) {

	const collapse = native.getMode() == native.MODE_COLLAPSE;

	const tabs = await browser.tabs.query({windowId: windowId});
	const active = tabs.find(tab => tab.active);
	if (!active) return;

	let view = tabs.find(tab => tab.url == core.getPanoramaViewURL());

	// hide mode, overview active: every group tab is hidden, so closing or moving the overview would
	// close the window. Keep one tab of the active group (else any group) visible next to it.
	if (!collapse && view && view.active) {
		const others = tabs.filter(tab => tab.id != view.id);
		if (others.length > 0 && !others.some(tab => !tab.hidden)) {
			const activeGroupId = await addon.tabGroups.getActiveId(windowId);
			const groupIds = await Promise.all(others.map(tab => addon.tabs.getGroupId(tab.id)));
			const inGroup = others.filter((tab, i) => groupIds[i] == activeGroupId);
			const pool = inGroup.length > 0 ? inGroup : others;
			pool.sort((tabA, tabB) => tabB.lastAccessed - tabA.lastAccessed);
			await browser.tabs.show(pool[0].id);
		}
	}

	// hide mode: never leave the group's last visible tab alone while other tabs are hidden
	if (!collapse && !(view && view.active)) {
		const others = tabs.filter(tab => !view || tab.id != view.id);
		const visible = others.filter(tab => !tab.hidden);
		const hasHidden = others.some(tab => tab.hidden);

		if (visible.length == 1 && hasHidden) {
			if (!view) {
				view = await addon.tabs.create({url: '/panorama/view.html', windowId: windowId, active: false, groupId: -1});
			} else if (view.hidden) {
				await browser.tabs.show(view.id);
			}
		} else if (view && !view.hidden && !view.pinned && !view.active) {
			await browser.tabs.hide(view.id);
		}
	}

	// the tab selected when the active tab closes
	if (!active.pinned && !(view && view.id == active.id)) {
		const groupId = await addon.tabs.getGroupId(active.id);
		if (groupId == undefined || groupId == -1) return;

		const visible = tabs.filter(tab => tab.id != active.id && !tab.hidden && !tab.pinned);
		const visibleGroupIds = await Promise.all(visible.map(tab => addon.tabs.getGroupId(tab.id)));
		const candidates = visible.filter((tab, i) => visibleGroupIds[i] == groupId);
		candidates.sort((tabA, tabB) => tabB.lastAccessed - tabA.lastAccessed);

		let successorId = -1;
		if (candidates.length > 0) {
			successorId = candidates[0].id;
		} else if (!collapse && view) {
			successorId = view.id;
		}

		if ((active.successorTabId ?? -1) != successorId) {
			await browser.tabs.update(active.id, {successorTabId: successorId});
		}
	}
}
