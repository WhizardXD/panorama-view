'use strict';

// Recently closed windows (#148)
//
// Closing a window also closes the tabs of its hidden groups. Firefox can
// bring a closed window back ("Restore closed window"), but only the last
// few, and not when it decides not to (e.g. when the last visible tab closed
// the window). So keep an up-to-date snapshot of each open window, in the
// backup format, and when a window closes (its tabs can't be read anymore)
// move its last snapshot to the 'closedWindows' list in storage.local, from
// where the options page can restore it.

import * as tabGroups from './addon.tabGroups.js'
import * as backup    from './backup.js'

import Mutex from '/common/mutex.js'
import {originalOf} from '/common/placeholder.js'
import {placeMissing} from '/common/arrange.js'

export const MAX_CLOSED_WINDOWS = 10;
const SNAPSHOT_DELAY    = 2000;  // ms after the last change
const SNAPSHOT_MAX_WAIT = 10000; // ms, while changes keep coming (pages loading)

const snapshots = new Map(); // window ID -> snapshot of the open window
const timers    = new Map(); // window ID -> {timer, since}, pending snapshot
const removed   = new Set(); // closed windows (window IDs aren't reused)
const listLock  = new Mutex();


export async function initialize() {

	browser.tabs.onCreated.addListener(tab => schedule(tab.windowId));
	browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
		if (['url', 'title', 'pinned', 'hidden', 'groupId'].some(key => changeInfo.hasOwnProperty(key))) {
			schedule(tab.windowId);
		}
	});
	browser.tabs.onRemoved.addListener((tabId, removeInfo) => {
		// keep the last snapshot of a closing window
		if (!removeInfo.isWindowClosing) schedule(removeInfo.windowId);
	});
	browser.tabs.onMoved.addListener((tabId, moveInfo) => schedule(moveInfo.windowId));
	browser.tabs.onAttached.addListener((tabId, attachInfo) => schedule(attachInfo.newWindowId));
	browser.tabs.onDetached.addListener((tabId, detachInfo) => schedule(detachInfo.oldWindowId));
	browser.tabs.onActivated.addListener(activeInfo => schedule(activeInfo.windowId));

	browser.windows.onCreated.addListener(windowCreated);
	browser.windows.onRemoved.addListener(windowRemoved);

	// windows brought back by the session restore aren't "closed" anymore
	const windows = await browser.windows.getAll({});
	await forgetRestored(await Promise.all(windows.map(window => getSnapshotId(window.id))));

	schedule();
}


// snapshot the window (all windows if undefined) once changes settle
export function schedule(windowId) {

	if (windowId == undefined) {
		browser.windows.getAll({}).then(windows => {
			for (const window of windows) schedule(window.id);
		}).catch(error => {});
		return;
	}

	if (removed.has(windowId)) return;

	const pending = timers.get(windowId);
	if (pending && Date.now() - pending.since > SNAPSHOT_MAX_WAIT) return;
	if (pending) clearTimeout(pending.timer);

	timers.set(windowId, {since: pending ? pending.since : Date.now(), timer: setTimeout(() => {
		timers.delete(windowId);
		snapshot(windowId).catch(error => {
			console.error('Panorama View: taking a snapshot of a window failed', error);
		});
	}, SNAPSHOT_DELAY)});
}


async function getSnapshotId(windowId) {
	return browser.sessions.getWindowValue(windowId, 'snapshotId').catch(() => undefined);
}


async function snapshot(windowId) {

	// don't snapshot (and don't give an ID to) a window whose groups Firefox
	// may still be restoring
	if (!tabGroups.isWindowReady(windowId)) return;

	let window;
	try {
		window = await browser.windows.get(windowId, {populate: true});
	} catch (error) {
		return; // closed meanwhile, keep the last snapshot
	}

	if (window.incognito) return;

	const groups = (await tabGroups.query({windowId: windowId})).sort((a, b) => a.lastAccessed - b.lastAccessed);
	if (groups.length == 0) return;

	const makeTabData = (tab) => {
		const original = originalOf(tab); // never store a placeholder
		return {
			url:           original.url,
			title:         original.title,
			cookieStoreId: tab.cookieStoreId
		};
	};

	let pinnedTabs = [];
	let groupIds   = new Map(); // tab ID -> group ID

	await Promise.all(window.tabs.map(async(tab) => {
		groupIds.set(tab.id, await browser.sessions.getTabValue(tab.id, 'groupId').catch(() => undefined));
	}));

	for (const tab of window.tabs) {
		if (tab.pinned) pinnedTabs.push(makeTabData(tab));
	}

	let tabGroupsData = [];
	let tabCount      = pinnedTabs.length;

	// groups never shown in the overview have no rect yet: give them one that
	// doesn't cover the others
	let rects = await Promise.all(groups.map(group => tabGroups.getGroupValue(group.id, 'rect', browser.runtime.id).catch(() => undefined)));
	rects = placeMissing(rects);

	for (const [i, group] of groups.entries()) {

		const rect = rects[i];

		let tabGroup = {
			title: group.title,
			color: group.color,
			rect:  {x: rect.x, y: rect.y, w: rect.w, h: rect.h},
			tabs:  []
		};

		for (const tab of window.tabs) {
			if (!tab.pinned && groupIds.get(tab.id) == group.id) {
				tabGroup.tabs.push(makeTabData(tab));
			}
		}
		tabCount += tabGroup.tabs.length;

		tabGroupsData.push(tabGroup);
	}

	if (removed.has(windowId)) return;

	// nothing worth restoring
	if (tabCount == 0 || (groups.length == 1 && tabCount <= 1)) {
		snapshots.delete(windowId);
		return;
	}

	let id = await getSnapshotId(windowId);
	if (id == undefined) {
		id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
		await browser.sessions.setWindowValue(windowId, 'snapshotId', id).catch(error => {});
	}

	const activeGroupId = await tabGroups.getActiveId(windowId);
	const activeGroup   = groups.find(group => group.id == activeGroupId) || groups[groups.length - 1];

	if (removed.has(windowId)) return;

	snapshots.set(windowId, {
		id:         id,
		title:      activeGroup.title,
		groupCount: groups.length,
		tabCount:   tabCount,
		window: {
			pinnedTabs: pinnedTabs,
			tabGroups:  tabGroupsData
		}
	});
}


async function windowCreated(window) {

	// a window restored by Firefox (Ctrl+Shift+N) brings its snapshot ID back
	// with its groups: it doesn't need to be restored from the list anymore
	await tabGroups.windowReady(window.id);

	const id = await getSnapshotId(window.id);
	if (id != undefined) await forgetRestored([id]);

	schedule(window.id);
}


async function windowRemoved(windowId) {

	removed.add(windowId);
	clearTimeout(timers.get(windowId)?.timer);
	timers.delete(windowId);

	const snapshot = snapshots.get(windowId);
	snapshots.delete(windowId);

	if (!snapshot) return;

	const unlock = await listLock.lock();
	try {
		let list = await getList();
		list = list.filter(entry => entry.id != snapshot.id);
		list.unshift(Object.assign({time: Date.now()}, snapshot));
		list.length = Math.min(list.length, MAX_CLOSED_WINDOWS);
		await browser.storage.local.set({closedWindows: list});
	} finally {
		await unlock();
	}
}


async function forgetRestored(ids) {

	ids = ids.filter(id => id != undefined);
	if (ids.length == 0) return;

	const unlock = await listLock.lock();
	try {
		const list     = await getList();
		const filtered = list.filter(entry => !ids.includes(entry.id));
		if (filtered.length != list.length) {
			await browser.storage.local.set({closedWindows: filtered});
		}
	} finally {
		await unlock();
	}
}


export async function getList() {
	return (await browser.storage.local.get('closedWindows')).closedWindows || [];
}


// reopens a closed window from the list, and removes it from the list
export async function restore(id) {

	const entry = (await getList()).find(entry => entry.id == id);
	if (!entry) return 'Unknown closed window';

	const error = await backup.open({
		file: {
			type: 'panoramaView',
			version: 2
		},
		windows: [entry.window]
	});
	if (typeof error == 'string') return error;

	await forgetRestored([id]);
}
