
'use strict';

import * as core from './core.js'
import * as addon_tabs from './addon.tabs.js'
import * as backup from './backup.js'
import * as native from './native.js'
import * as windowTitle from './windowTitle.js'
import * as badge from './badge.js'
import * as closedWindows from './closedWindows.js'
import * as groupOrder from './groupOrder.js'

import Mutex from '/common/mutex.js'
import * as layout from '/common/arrange.js'

// internal
let groupUuid = 0;
let groups    = []; // cache
let groupLock = new Mutex();

const removedGroupIds = new Set(); // groups the user removed in this session; recover() leaves them removed

const windowsReady   = new Map(); // window ID -> promise, resolved once the window's groups are loaded
const readyWindows   = new Set(); // windows whose groups are loaded
const loadingWindows = new Set(); // windows that might still get groups restored by Firefox

function newGroupId() {
	return groupUuid += 1;
}

function sleep(ms) {
	return new Promise(resolve => setTimeout(resolve, ms));
}

export function isGroupId(groupId) {
	return Number.isInteger(groupId) && groupId > 0;
}

async function saveGroups() {
	const windows = await browser.windows.getAll({});

	await Promise.all(windows.map(async(window) => {
		let windowGroups = [];
		for (const group of groups) {
			if (group.windowId == window.id) {
				windowGroups.push(group);
			}
		}
		// don't overwrite groups Firefox is restoring (or has restored) for a new window
		if (loadingWindows.has(window.id)) return;
		if (!readyWindows.has(window.id) && windowGroups.length == 0) return;

		await browser.sessions.setWindowValue(window.id, 'groups', windowGroups);
		closedWindows.schedule(window.id);
	}));
}

function sanitizeGroup(group) {
	return {
		color:         group.color,
		cookieStoreId: group.cookieStoreId,
		id:            group.id,
		title:         group.title,
		windowId:      group.windowId,

		lastAccessed:  group.lastAccessed, // temporary
	}
}

// the group's position in the overview, as the overview stores it with
// browser.sessions.setGroupValue(groupId, 'rect', rect)
function groupRect(group) {
	const value = group.sessionStorage?.[browser.runtime.id]?.rect;
	if (value == undefined) return undefined;
	try {
		const rect = JSON.parse(value);
		return layout.isRect(rect) ? rect : undefined;
	} catch (error) {
		return undefined;
	}
}

function setGroupRect(group, rect) {
	if (!group.sessionStorage) group.sessionStorage = {};
	if (!group.sessionStorage[browser.runtime.id]) group.sessionStorage[browser.runtime.id] = {};
	group.sessionStorage[browser.runtime.id].rect = JSON.stringify(rect);
}

// a place for a new group of the window, where it doesn't cover the others
// if there's room (call with groupLock held)
function newGroupRect(windowId) {
	return layout.freeSpot(groups.filter(group => group.windowId == windowId).map(groupRect).filter(Boolean));
}

// option "Arrange groups automatically" (off by default)
async function autoArrangeEnabled() {
	return (await browser.storage.local.get('autoArrangeGroups').catch(() => ({}))).autoArrangeGroups === true;
}
// ----

export async function setActiveId(windowId, groupId) {
	let unlock = await groupLock.lock();
	if (!groups.find(group => group.id == groupId)) {
		await unlock();
		return undefined;
	}
	await unlock();
	await browser.sessions.setWindowValue(windowId, 'activeGroup', groupId);
	native.schedule(windowId); // expand/collapse native groups
	windowTitle.schedule(windowId);
}

export async function getActiveId(windowId) {
	return browser.sessions.getWindowValue(windowId, 'activeGroup');
}


// Firefox may not have restored a window's session data yet when the add-on
// starts. If its tabs belong to groups but the window has none, wait a bit
// for the data before concluding there are no groups.
async function hasGroupedTabs(windowId) {
	const tabs = await browser.tabs.query({windowId: windowId});
	for (const tab of tabs) {
		if (isGroupId(await browser.sessions.getTabValue(tab.id, 'groupId'))) return true;
	}
	return false;
}

async function readWindowGroups(windowId) {
	let windowGroups = await browser.sessions.getWindowValue(windowId, 'groups');
	if (windowGroups || !(await hasGroupedTabs(windowId))) return windowGroups;

	for (let delay = 50, waited = 0; !windowGroups && waited < 3000; waited += delay, delay = Math.min(delay * 2, 500)) {
		await sleep(delay);
		windowGroups = await browser.sessions.getWindowValue(windowId, 'groups');
	}
	if (!windowGroups) {
		console.warn(`Panorama View: no saved groups for window ${windowId}, recreating them from its tabs`);
	}
	return windowGroups;
}


export async function initialize() {
	const windows = await browser.windows.getAll({});

	const windowsGroups = await Promise.all(windows.map(window => readWindowGroups(window.id)));

	for (const [i, window] of windows.entries()) {
		let windowGroups = windowsGroups[i];

		readyWindows.add(window.id);
		windowsReady.set(window.id, Promise.resolve());

		if (!windowGroups) continue;

		for (let group of windowGroups) {
			group.windowId = window.id;

			if (group.id > groupUuid) {
				groupUuid = group.id;
			}
		}

		if (windowGroups) {
			groups = groups.concat(windowGroups);
		}
	}

	browser.windows.onCreated.addListener(windowCreated);
	browser.windows.onRemoved.addListener(windowId => {
		groups = groups.filter(group => group.windowId != windowId);
		windowsReady.delete(windowId);
		readyWindows.delete(windowId);
		loadingWindows.delete(windowId);
	});
}


function windowCreated(window) {
	windowReady(window.id);
}


// resolves once the groups of the window are known: right away for windows
// that were open at startup, after a restored window's groups are loaded, or
// after a new window got its first group
export function windowReady(windowId) {
	if (!windowsReady.has(windowId)) {
		if (backup.opening) {
			// backup.open() creates the window's groups itself
			readyWindows.add(windowId);
			windowsReady.set(windowId, Promise.resolve());
		} else {
			loadingWindows.add(windowId);
			windowsReady.set(windowId, loadWindow(windowId).catch(error => {
				console.error('Panorama View: loading the groups of a new window failed', error);
			}).finally(() => {
				loadingWindows.delete(windowId);
				if (windowsReady.has(windowId)) readyWindows.add(windowId);
				badge.schedule(windowId);
			}));
		}
	}
	return windowsReady.get(windowId);
}

export function isWindowReady(windowId) {
	return readyWindows.has(windowId);
}


// A new window is either really new, or restored by Firefox ("Restore closed
// window", or a session restored while Panorama View runs). A restored
// window brings its groups back as session values, but they can become
// readable only after windows.onCreated, so wait a bit for them before
// giving the window a new group.
async function loadWindow(windowId) {

	const windowGroupsExist = () => groups.some(group => group.windowId == windowId);

	let restored = undefined;
	for (let delay = 10, waited = 0; waited < 2000; waited += delay, delay = Math.min(delay * 2, 250)) {
		if (!loadingWindows.has(windowId)) return; // window closed
		if (windowGroupsExist()) break;            // groups created by us meanwhile (backup, overview)

		restored = await browser.sessions.getWindowValue(windowId, 'groups').catch(() => undefined);
		if (Array.isArray(restored) && restored.length > 0) break;

		restored = undefined;

		// a really new window (Ctrl+N, a torn-off tab) shows no sign of being
		// restored: don't keep it waiting for groups that won't come
		if (waited >= 150 && !(await looksRestored(windowId))) break;

		await sleep(delay);
	}

	if (!loadingWindows.has(windowId)) return;

	if (windowGroupsExist() || restored == undefined) {
		loadingWindows.delete(windowId);
		readyWindows.add(windowId);

		if (windowGroupsExist()) {
			let unlock = await groupLock.lock();
			await saveGroups();
			await unlock();
		} else if ((await browser.windows.getAll({})).some(window => window.id == windowId)) {
			await create({}, windowId);
		}
		native.schedule(windowId);
		return;
	}

	// restored tabs keep their 'groupId' tab values; wait for them too, so
	// they can be remapped below and the tab events see them
	const tabGroupIds = await restoredTabGroupIds(windowId);

	let unlock = await groupLock.lock();

	// group IDs must stay unique across windows: keep groupUuid above every
	// restored ID, and give restored groups whose ID is taken a new one
	for (const group of restored) {
		if (group.id > groupUuid) groupUuid = group.id;
	}

	let usedIds = new Set(groups.map(group => group.id));
	let remap   = new Map(); // restored ID -> new ID

	for (let group of restored) {
		group.windowId = windowId;
		if (usedIds.has(group.id)) {
			const id = newGroupId();
			remap.set(group.id, id);
			group.id = id;
		}
		usedIds.add(group.id);
	}

	groups = groups.concat(restored);

	loadingWindows.delete(windowId);
	readyWindows.add(windowId);
	badge.schedule(windowId);

	await saveGroups();

	await unlock();

	await Promise.all(Array.from(tabGroupIds).map(async([tabId, groupId]) => {
		if (remap.has(groupId)) {
			await browser.sessions.setTabValue(tabId, 'groupId', remap.get(groupId)).catch(error => {});
		}
	}));

	let activeGroupId = await browser.sessions.getWindowValue(windowId, 'activeGroup');
	if (remap.has(activeGroupId)) {
		activeGroupId = remap.get(activeGroupId);
	}
	if (!restored.some(group => group.id == activeGroupId)) {
		const activeTab = (await browser.tabs.query({windowId: windowId, active: true}))[0];
		const groupId   = activeTab ? await browser.sessions.getTabValue(activeTab.id, 'groupId') : undefined;
		activeGroupId   = restored.some(group => group.id == groupId) ? groupId : restored[0].id;
	}
	await browser.sessions.setWindowValue(windowId, 'activeGroup', activeGroupId);

	await core.toggleVisibleTabs(windowId, activeGroupId);
	native.schedule(windowId);
	badge.schedule(windowId);
}


// A restored window's tabs carry 'groupId' values of groups no open window
// has. (A tab torn off into a new window keeps a group of its old window.)
async function looksRestored(windowId) {
	const tabs = await browser.tabs.query({windowId: windowId}).catch(() => []);
	const groupIds = await Promise.all(tabs.map(tab => browser.sessions.getTabValue(tab.id, 'groupId').catch(() => undefined)));
	return groupIds.some(groupId => groupId != undefined && groupId != -1 && !groups.some(group => group.id == groupId));
}


// 'groupId' tab values of a restored window's tabs (tab ID -> group ID),
// waiting up to a second for values Firefox hasn't restored yet
async function restoredTabGroupIds(windowId) {
	let tabGroupIds = new Map();

	for (let delay = 10, waited = 0; ; waited += delay, delay = Math.min(delay * 2, 250)) {
		const tabs = await browser.tabs.query({windowId: windowId});

		await Promise.all(tabs.map(async(tab) => {
			if (!tabGroupIds.has(tab.id)) {
				const groupId = await browser.sessions.getTabValue(tab.id, 'groupId').catch(() => undefined);
				if (groupId != undefined) tabGroupIds.set(tab.id, groupId);
			}
		}));

		if (waited >= 1000 || tabs.every(tab => tabGroupIds.has(tab.id))) break;
		await sleep(delay);
	}
	return tabGroupIds;
}


export async function create(info = {}, currentWindowId, options = {}) {

	info.windowId = info.windowId || currentWindowId;

	const group = {
		color:          native.COLORS.includes(info.color) ? info.color : native.colorFor(groupUuid),
		cookieStoreId:  info.cookieStoreId || 'firefox-default',
		id:             newGroupId(),
		sessionStorage: {},
		title:          info.title || browser.i18n.getMessage('defaultGroupName'),
		windowId:       info.windowId,

		lastAccessed: Date.now(), // temporary
	};

	// a rect given (backup restore) is kept; otherwise the group goes where it
	// covers no other group, or, with "Arrange groups automatically", last in
	// the grid
	const givenRect = layout.isRect(info.rect);
	const autoArrange = !givenRect && !backup.opening && await autoArrangeEnabled();

	let unlock = await groupLock.lock();

	if (givenRect) {
		setGroupRect(group, {x: info.rect.x, y: info.rect.y, w: info.rect.w, h: info.rect.h});
	} else if (!autoArrange) {
		setGroupRect(group, newGroupRect(group.windowId));
	}

	groups.push(group);
	await saveGroups();

	await unlock();

	if (autoArrange) {
		await arrange(group.windowId);
	}

	if (options.activate !== false) {
		await setActiveId(group.windowId, group.id);
	}

	if (!options.fromNative) {
		native.groupChanged(group.id, group.windowId);
	}
	badge.schedule(group.windowId);

	if (info.hasOwnProperty('populate') && info.populate == true) {
		addon_tabs.create({groupId: group.id, windowId: group.windowId});
	}

	const sending = browser.runtime.sendMessage({event: 'browser.tabGroups.onCreated', group: sanitizeGroup(group)});
	      sending.catch(error => {});

	return sanitizeGroup(group);
}

// Recreates a group that a tab still belongs to but Panorama View has no data
// for (lost or not restored session data). It keeps its ID so the group's tabs
// stay together; its title comes from the tab's native group if there is one.
// Returns the group, which may be in another window if it already existed.
export async function recover(groupId, windowId, nativeGroupId) {
	if (!isGroupId(groupId)) return undefined;

	// e.g. "Undo close tab" on a tab of a group the user removed
	if (removedGroupIds.has(groupId)) return undefined;

	const existing = await query({id: groupId});
	if (existing.length > 0) return existing[0];

	let info = {};
	if (nativeGroupId != undefined && nativeGroupId != -1 && native.isAvailable()) {
		info = await browser.tabGroups.get(nativeGroupId).catch(error => undefined) || {};
	}

	let unlock = await groupLock.lock();

	let group = groups.find(group => group.id == groupId);
	if (group) {
		await unlock();
		return sanitizeGroup(group);
	}

	group = {
		color:          native.COLORS.includes(info.color) ? info.color : native.colorFor(groupId),
		cookieStoreId:  'firefox-default',
		id:             groupId,
		sessionStorage: {},
		title:          info.title || browser.i18n.getMessage('recoveredGroupName') || 'Recovered group',
		windowId:       windowId,

		lastAccessed: Date.now(), // temporary
	};

	if (groupId > groupUuid) {
		groupUuid = groupId;
	}

	const autoArrange = await autoArrangeEnabled();
	if (!autoArrange) {
		setGroupRect(group, newGroupRect(windowId));
	}

	groups.push(group);
	await saveGroups();

	await unlock();

	if (autoArrange) {
		await arrange(windowId);
	}

	native.schedule(windowId);
	badge.schedule(windowId);

	const sending = browser.runtime.sendMessage({event: 'browser.tabGroups.onCreated', group: sanitizeGroup(group)});
	      sending.catch(error => {});

	return sanitizeGroup(group);
}

export async function get(groupId) {
	let unlock = await groupLock.lock();
	const group = groups.find(group => group.id == groupId);
	await unlock();
	if (!group) throw Error(`Invalid group ID: ${groupId}`);
	return sanitizeGroup(group);
}


export async function query(info = {}, currentWindowId) {

	if (info.currentWindow == true) {
		info.windowId = currentWindowId;
	}

	let unlock = await groupLock.lock();
	let matchingGroups = groups;
	await unlock();

	if (info.hasOwnProperty('windowId')) {
		matchingGroups = matchingGroups.filter(group => group.windowId == info.windowId);
	}

	if (info.hasOwnProperty('id')) {
		matchingGroups = matchingGroups.filter(group => group.id == info.id);
	}

	if (info.hasOwnProperty('title')) {
		matchingGroups = matchingGroups.filter(group => group.title == info.title);
	}

	return matchingGroups.map(group => sanitizeGroup(group));
}


export async function remove(groupId) {

	let unlock = await groupLock.lock();
	const group = groups.find(group => group.id == groupId);
	await unlock();

	if (!group) {
		throw Error(`Invalid group ID: ${groupId}`);
	}

	// remove tabs in group
	const tabs = await browser.tabs.query({currentWindow: true});
	let tabsToRemove = [];

	for (const tab of tabs) {
		tab.groupId = await browser.sessions.getTabValue(tab.id, 'groupId');
		if (tab.groupId == groupId) {
			tabsToRemove.push(tab.id);
		}
	}
	await browser.tabs.remove(tabsToRemove);

	// check if tabs were removed and abort if not (beforeunload was called or something)
	for (const tabId of tabsToRemove) {
		try {
			const tab = await browser.tabs.get(tabId);
			return undefined;
		} catch (error) {
			// all good, tab was removed
		}
	}
	// ----

	unlock = await groupLock.lock();

	groups = groups.filter(_group => _group.id != group.id);
	removedGroupIds.add(group.id);
	await saveGroups();

	const windowGroups = groups.find(_group => _group.windowId == group.windowId);

	await unlock();

	native.groupRemoved(groupId, group.windowId);
	badge.schedule(group.windowId);

	const sending = browser.runtime.sendMessage({event: 'browser.tabGroups.onRemoved', groupId: groupId, removeInfo: {windowId: group.windowId}});
	      sending.catch(error => {});

	if (windowGroups == undefined) {
		await create({windowId: group.windowId});
	} else if (await autoArrangeEnabled()) {
		await arrange(group.windowId);
	}

	return groupId;
}


// Arrange groups: lays the window's groups out in a grid that fills the
// overview, in the reading order of their current places (so arranging twice
// changes nothing, and groups stay near their neighbours). With the option
// "arrangeByTabCount", groups with more tabs get more room.
//
// view: what the overview knows about itself: aspect (width / height) and
// minW / minH (the smallest group, as fractions). It's kept for arranging
// automatically while the overview is closed.
const viewSizes = new Map(); // window ID -> {aspect, minW, minH}

// the overview's shape and smallest group size, for arrange()
export function setViewSize(windowId, view = {}) {
	if (Number.isFinite(view.aspect) && view.aspect > 0) {
		viewSizes.set(windowId, {
			aspect: view.aspect,
			minW:   Number.isFinite(view.minW) ? Math.min(Math.max(view.minW, 0), 1) : 0,
			minH:   Number.isFinite(view.minH) ? Math.min(Math.max(view.minH, 0), 1) : 0,
		});
	}
}

export async function arrange(windowId, view = {}) {

	setViewSize(windowId, view);

	let size = viewSizes.get(windowId);
	if (!size) {
		const window = await browser.windows.get(windowId).catch(() => ({}));
		const aspect = (window.width > 0 && window.height > 0) ? window.width / window.height : layout.DEFAULT_ASPECT;
		size = {aspect: aspect, minW: 0, minH: 0};
	}

	const byTabCount = (await browser.storage.local.get('arrangeByTabCount').catch(() => ({}))).arrangeByTabCount === true;

	let tabCounts = new Map(); // group ID -> number of tabs
	if (byTabCount) {
		const tabs = await browser.tabs.query({windowId: windowId}).catch(() => []);
		await Promise.all(tabs.map(async(tab) => {
			if (tab.pinned) return;
			const groupId = await addon_tabs.getGroupId(tab.id).catch(() => undefined);
			tabCounts.set(groupId, (tabCounts.get(groupId) || 0) + 1);
		}));
	}

	let unlock = await groupLock.lock();

	const ordered = layout.readingOrder(groups.filter(group => group.windowId == windowId), groupRect);
	const rects   = layout.gridLayout(ordered.length, {
		aspect:  size.aspect,
		weights: byTabCount ? ordered.map(group => tabCounts.get(group.id) || 0) : undefined,
		minW:    size.minW,
		minH:    size.minH,
	});

	let result = [];
	ordered.forEach((group, i) => {
		setGroupRect(group, rects[i]);
		result.push({id: group.id, rect: rects[i]});
	});

	if (result.length > 0) await saveGroups();

	await unlock();

	const sending = browser.runtime.sendMessage({event: 'addon.tabGroups.onArranged', windowId: windowId, groups: result});
	      sending.catch(error => {});

	return result;
}


export async function update(groupId, info = {}, options = {}) {

	let unlock = await groupLock.lock();

	let group = groups.find(group => group.id == groupId);
	if (!group) {
		await unlock();
		throw Error(`Invalid group ID: ${groupId}`);
	}

	if (info.hasOwnProperty('title')) {
		group.title = info.title;
	}

	if (info.hasOwnProperty('color') && native.COLORS.includes(info.color)) {
		group.color = info.color;
	}

	if (info.hasOwnProperty('rect')) {
		group.rect = info.rect;
	}

	if (!options.fromNative) {
		group.lastAccessed = Date.now();
	}

	await saveGroups();

	await unlock();

	if (!options.fromNative && (info.hasOwnProperty('title') || info.hasOwnProperty('color'))) {
		native.groupChanged(group.id, group.windowId);
	}

	if (info.hasOwnProperty('title')) windowTitle.schedule(group.windowId);

	const sending = browser.runtime.sendMessage({event: 'browser.tabGroups.onUpdated', group: sanitizeGroup(group)});
	      sending.catch(error => {});

	return sanitizeGroup(group);
}


// ---- group order (upstream issue 136) ----
// A window's groups are kept in one list, saved as the window's 'groups'
// session value. That list is the group order: "Next/Previous Tab Group"
// follow it, and the tab bar shows native groups in the same order.

// Puts the window's groups in the order of `groupIds` (groups it doesn't list
// keep their place after the listed ones). Returns the new order.
export async function reorder(windowId, groupIds, options = {}) {

	let unlock = await groupLock.lock();

	const windowGroups = groups.filter(group => group.windowId == windowId);
	const before = windowGroups.map(group => group.id);
	const after  = groupOrder.applyOrder(before, groupIds);

	if (groupOrder.sameOrder(before, after)) {
		await unlock();
		return after;
	}

	const byId = new Map(windowGroups.map(group => [group.id, group]));
	let next = 0;
	groups = groups.map(group => (group.windowId == windowId) ? byId.get(after[next++]) : group);

	await saveGroups();

	await unlock();

	if (!options.fromNative) {
		native.schedule(windowId); // move the native groups in the tab bar
	}

	for (const [toIndex, groupId] of after.entries()) {
		const fromIndex = before.indexOf(groupId);
		if (fromIndex == toIndex) continue;
		const sending = browser.runtime.sendMessage({event: 'browser.tabGroups.onMoved', groupId: groupId, moveInfo: {windowId: windowId, fromIndex: fromIndex, toIndex: toIndex}});
		      sending.catch(error => {});
	}

	return after;
}

// moves a group to another place in its window's group order;
// moveInfo.index: the new place (-1: the end)
export async function move(groupId, moveInfo = {}) {
	const group = await get(groupId);
	const ids = (await query({windowId: group.windowId})).map(group => group.id);
	await reorder(group.windowId, groupOrder.moveTo(ids, groupId, moveInfo.index));
	return get(groupId);
}

// moves a group one place earlier (step -1) or later (step 1), without wrapping
export async function moveBy(groupId, step) {
	const group = await get(groupId);
	const ids = (await query({windowId: group.windowId})).map(group => group.id);
	const index = ids.indexOf(groupId) + step;
	if (index < 0 || index >= ids.length) return group;
	return move(groupId, {index: index});
}

// orders the window's groups by their position in the overview: rows from
// top to bottom, left to right within a row
export async function sortByPosition(windowId) {
	const windowGroups = await query({windowId: windowId});

	const items = await Promise.all(windowGroups.map(async(group) => ({
		id:   group.id,
		rect: await getGroupValue(group.id, 'rect', browser.runtime.id).catch(error => undefined),
	})));

	return reorder(windowId, groupOrder.readingOrder(items));
}
// ----


export async function setGroupValue(groupId, key, value, appId) {

	value = JSON.stringify(value);

	let unlock = await groupLock.lock();

	let group = groups.find(group => group.id == groupId);
	if (!group) {
		await unlock();
		throw Error(`Invalid group ID: ${groupId}`);
	}

	if (!group.hasOwnProperty('sessionStorage')) {
		group.sessionStorage = {};
	}

	if (!group.sessionStorage.hasOwnProperty(appId)) {
		group.sessionStorage[appId] = {};
	}

	group.sessionStorage[appId][key] = value;

	await saveGroups();

	await unlock();

	return;
}


export async function getGroupValue(groupId, key, appId) {

	let unlock = await groupLock.lock();

	let group = groups.find(group => group.id == groupId);
	if (!group) {
		await unlock();
		throw Error(`Invalid group ID: ${groupId}`);
	}

	if (group.hasOwnProperty('sessionStorage')     &&
	    group.sessionStorage.hasOwnProperty(appId) &&
	    group.sessionStorage[appId].hasOwnProperty(key)) {

		let value;
		try {
			value = JSON.parse(group.sessionStorage[appId][key]);
		} catch (error) {
			value = undefined;
		}

		await unlock();

		return value;
	}

	await unlock();

	return undefined;
}


export async function removeGroupValue(groupId, key, appId) {

	let unlock = await groupLock.lock();

	let group = groups.find(group => group.id == groupId);
	if (!group) {
		await unlock();
		throw Error(`Invalid group ID: ${groupId}`);
	}

	if (group.hasOwnProperty('sessionStorage')     &&
	    group.sessionStorage.hasOwnProperty(appId) &&
	    group.sessionStorage[appId].hasOwnProperty(key)) {

		delete group.sessionStorage[appId][key];

		await saveGroups();

		await unlock();

		return;
	}

	await unlock();

	throw Error(`Invalid key: ${key}`);
}
