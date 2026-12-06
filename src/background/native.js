'use strict';

// Mirrors Panorama View groups to Firefox's native tab groups (Firefox 139+).
//
// Panorama View stays the source of truth: it keeps its own group list
// (including empty groups, positions and backups), and every group that has
// tabs is mirrored to one native tab group with the same title and a color.
// Changes made in the tab strip (renaming, recoloring, dragging a tab into
// another group, creating a new group, expanding a collapsed group) are
// pulled back into Panorama View.

import * as tabGroups from './addon.tabGroups.js';
import * as core      from './core.js';
import * as groupOrder from './groupOrder.js';

import Mutex from '/common/mutex.js';


export const COLORS = ['blue', 'red', 'yellow', 'green', 'purple', 'cyan', 'orange', 'pink', 'grey'];

// How groups that are not active are shown in the tab strip. In both modes
// their native groups are collapsed, so expanding one switches to it.
export const MODE_HIDE     = 'hide';     // also hide their tabs (classic Panorama View)
export const MODE_COLLAPSE = 'collapse'; // only collapse them

const NONE = -1;

let available = false;
let mode      = MODE_HIDE;

const nativeIds     = new Map(); // Panorama group ID -> native group ID (native IDs change between restarts)
const collapsedById = new Map(); // native group ID -> last known collapsed state
const pendingTabs   = new Set(); // tabs whose Panorama group changed and still need to be pushed
const pendingGroups = new Set(); // Panorama groups whose title/color changed and still need to be pushed

// group order in the tab bar (see syncOrder)
const stripOrders  = new Map(); // window ID -> [[Panorama group ID, native group ID]] in tab-bar order, as left by the last sync
const movedInStrip = new Map(); // window ID -> native group IDs Firefox reported as moved since the last sync
const failedOrders = new Map(); // window ID -> an order the tab bar didn't take, not to be tried again

const syncLock = new Mutex();

let scheduledWindows = new Set();
let scheduledAll     = false;
let syncTimer        = undefined;


export function isAvailable() {
	return available;
}

export function getMode() {
	return available ? mode : MODE_HIDE;
}

export function colorFor(index) {
	return COLORS[((index % COLORS.length) + COLORS.length) % COLORS.length];
}


// ---- called by the rest of the add-on when Panorama View state changes ----

export function tabChanged(tabId) {
	if (!available) return;
	pendingTabs.add(tabId);
	schedule();
}

export function groupChanged(groupId, windowId) {
	if (!available) return;
	pendingGroups.add(groupId);
	schedule(windowId);
}

export function groupRemoved(groupId, windowId) {
	if (!available) return;
	nativeIds.delete(groupId);
	pendingGroups.delete(groupId);
	schedule(windowId);
}

export function schedule(windowId) {
	if (!available) return;

	if (windowId == undefined) {
		scheduledAll = true;
	} else {
		scheduledWindows.add(windowId);
	}

	if (syncTimer == undefined) {
		syncTimer = setTimeout(runScheduled, 100);
	}
}
// ----


async function runScheduled() {
	syncTimer = undefined;

	let windowIds;
	if (scheduledAll) {
		windowIds = (await browser.windows.getAll({windowTypes: ['normal']})).map(window => window.id);
	} else {
		windowIds = Array.from(scheduledWindows);
	}
	scheduledAll     = false;
	scheduledWindows = new Set();

	for (const windowId of windowIds) {
		await syncWindow(windowId);
	}
}


export async function initialize() {

	available = (
		browser.tabGroups != undefined &&
		typeof browser.tabGroups.query  == 'function' &&
		typeof browser.tabGroups.update == 'function' &&
		typeof browser.tabs.group       == 'function' &&
		typeof browser.tabs.ungroup     == 'function'
	);

	if (!available) return;

	mode = (await browser.storage.local.get('tabBarMode')).tabBarMode || MODE_HIDE;

	browser.storage.onChanged.addListener(async(changes, area) => {
		if (area != 'local' || !changes.hasOwnProperty('tabBarMode')) return;

		mode = changes.tabBarMode.newValue || MODE_HIDE;

		// re-apply tab visibility in every window with the new mode
		const windows = await browser.windows.getAll({windowTypes: ['normal']});
		for (const window of windows) {
			const activeGroupId = await tabGroups.getActiveId(window.id);
			if (activeGroupId != undefined) {
				await core.toggleVisibleTabs(window.id, activeGroupId);
			}
		}
		schedule();
	});

	browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
		schedule(tab.windowId);
	}, {properties: ['groupId']});

	browser.tabGroups.onCreated.addListener(group => schedule(group.windowId));
	browser.tabGroups.onMoved.addListener(group => {
		if (!movedInStrip.has(group.windowId)) movedInStrip.set(group.windowId, new Set());
		movedInStrip.get(group.windowId).add(group.id);
		schedule(group.windowId);
	});
	browser.windows.onRemoved.addListener(windowId => {
		stripOrders.delete(windowId);
		movedInStrip.delete(windowId);
		failedOrders.delete(windowId);
	});
	browser.tabGroups.onUpdated.addListener(nativeGroupUpdated);
	browser.tabGroups.onRemoved.addListener((group, removeInfo) => {
		collapsedById.delete(group.id);
		for (const [groupId, nativeId] of nativeIds) {
			if (nativeId == group.id) nativeIds.delete(groupId);
		}
		if (!removeInfo || !removeInfo.isWindowClosing) {
			schedule(group.windowId);
		}
	});
}


// first sync after startup: maps restored native groups to Panorama View
// groups, adopts native groups Panorama View doesn't know yet and creates
// native groups for the rest
export async function start() {
	if (!available) return;

	// nothing has been changed by the user in Panorama View yet, so tabs that
	// are already in a native group (restored by Firefox, or made before
	// Panorama View was installed) stay where they are
	pendingTabs.clear();

	const windows = await browser.windows.getAll({windowTypes: ['normal']});
	for (const window of windows) {
		await syncWindow(window.id);
	}
}


// the user changed a native group in the tab strip
async function nativeGroupUpdated(nativeGroup) {

	const groupId = panoramaIdFor(nativeGroup.id);
	if (groupId == undefined) {
		schedule(nativeGroup.windowId);
		return;
	}

	let group;
	try {
		group = await tabGroups.get(groupId);
	} catch (error) {
		return;
	}

	// title and color
	if (!pendingGroups.has(groupId)) {
		let info = {};

		const title = nativeGroup.title || '';
		if (title != '' && title != group.title) info.title = title;
		if (nativeGroup.color && nativeGroup.color != group.color) info.color = nativeGroup.color;

		if (Object.keys(info).length > 0) {
			await tabGroups.update(groupId, info, {fromNative: true});
		}
	}

	// expanding a collapsed group that isn't active switches to it
	const wasCollapsed = collapsedById.get(nativeGroup.id);
	collapsedById.set(nativeGroup.id, nativeGroup.collapsed);

	if (wasCollapsed === true && nativeGroup.collapsed === false) {
		const activeGroupId = await tabGroups.getActiveId(nativeGroup.windowId);
		if (activeGroupId != groupId) {
			await activateGroup(nativeGroup.windowId, groupId);
		}
	}
}


// activates the group's most recently used tab (which switches to the group);
// false if the group has no tabs
export async function activateGroup(windowId, groupId) {
	const tabs = await browser.tabs.query({windowId: windowId});

	let groupTabs = [];
	await Promise.all(tabs.map(async(tab) => {
		if (!tab.pinned && await browser.sessions.getTabValue(tab.id, 'groupId') == groupId) {
			groupTabs.push(tab);
		}
	}));
	if (groupTabs.length == 0) return false;

	groupTabs.sort((a, b) => b.lastAccessed - a.lastAccessed);

	// the tabs.onActivated handler makes the group active and updates the tab strip
	await browser.tabs.update(groupTabs[0].id, {active: true});
	return true;
}


function panoramaIdFor(nativeId) {
	for (const [groupId, _nativeId] of nativeIds) {
		if (_nativeId == nativeId) return groupId;
	}
	return undefined;
}


async function syncWindow(windowId) {
	// a new window's groups may still be restored; don't adopt its native groups before that
	if (!tabGroups.isWindowReady(windowId)) {
		tabGroups.windowReady(windowId).then(() => schedule(windowId));
		return;
	}

	const unlock = await syncLock.lock();
	try {
		await syncWindowLocked(windowId);
	} catch (error) {
		console.error('Panorama View: syncing native tab groups failed', error);
	} finally {
		unlock();
	}
}


async function syncWindowLocked(windowId) {

	let tabs, nativeGroups;
	try {
		tabs         = await browser.tabs.query({windowId: windowId});
		nativeGroups = await browser.tabGroups.query({windowId: windowId});
	} catch (error) {
		return; // window is gone
	}

	let groups = await tabGroups.query({windowId: windowId});

	const pendingAtStart = new Set(pendingTabs);
	const viewURL = core.getPanoramaViewURL();

	await Promise.all(tabs.map(async(tab) => {
		tab.panoramaGroupId = await browser.sessions.getTabValue(tab.id, 'groupId');
		tab.nativeGroupId   = (tab.groupId == undefined) ? NONE : tab.groupId;
		tab.isFixed         = tab.pinned || tab.url == viewURL || tab.panoramaGroupId == NONE;
	}));

	const nativeById = new Map(nativeGroups.map(group => [group.id, group]));
	for (const nativeGroup of nativeGroups) {
		if (!collapsedById.has(nativeGroup.id)) collapsedById.set(nativeGroup.id, nativeGroup.collapsed);
	}
	const groupIds   = new Set(groups.map(group => group.id));

	// forget mappings to native groups that are gone
	for (const group of groups) {
		if (nativeIds.has(group.id) && !nativeById.has(nativeIds.get(group.id))) {
			nativeIds.delete(group.id);
		}
	}

	// map Panorama groups to the native group most of their tabs are in
	const claimed = new Set();
	for (const group of groups) {
		if (nativeIds.has(group.id)) claimed.add(nativeIds.get(group.id));
	}

	for (const group of groups) {
		if (nativeIds.has(group.id)) continue;

		let counts = new Map();
		let ungrouped = 0;
		for (const tab of tabs) {
			if (tab.isFixed || tab.panoramaGroupId != group.id) continue;
			if (tab.nativeGroupId == NONE) {
				ungrouped++;
			} else if (!claimed.has(tab.nativeGroupId)) {
				counts.set(tab.nativeGroupId, (counts.get(tab.nativeGroupId) || 0) + 1);
			}
		}

		let best = undefined;
		let bestCount = 0;
		for (const [nativeId, count] of counts) {
			if (count > bestCount) {
				best = nativeId;
				bestCount = count;
			}
		}

		if (best != undefined && bestCount >= ungrouped) {
			nativeIds.set(group.id, best);
			claimed.add(best);
		}
	}

	// ---- pull: changes made in the tab strip ----
	let pulled = false;

	for (const tab of tabs) {
		if (tab.isFixed || pendingAtStart.has(tab.id)) continue;
		if (tab.nativeGroupId == NONE) continue; // will be grouped again below

		let groupId = panoramaIdFor(tab.nativeGroupId);

		// a native group Panorama View doesn't know yet: adopt it
		if (groupId == undefined || !groupIds.has(groupId)) {
			const nativeGroup = nativeById.get(tab.nativeGroupId);
			if (!nativeGroup) continue;

			// the tab's own Panorama group has no data (lost or not restored yet): recreate it with the same ID
			let group = undefined;
			if (tabGroups.isGroupId(tab.panoramaGroupId) && !groupIds.has(tab.panoramaGroupId)) {
				group = await tabGroups.recover(tab.panoramaGroupId, windowId, nativeGroup.id);
				if (group && group.windowId != windowId) group = undefined;
			}

			if (!group) group = await tabGroups.create({
				windowId: windowId,
				title:    nativeGroup.title || undefined,
				color:    nativeGroup.color
			}, windowId, {activate: false, fromNative: true});

			nativeIds.set(group.id, nativeGroup.id);
			groupIds.add(group.id);
			groups.push(group);
			groupId = group.id;
		}

		if (tab.panoramaGroupId != groupId) {
			await browser.sessions.setTabValue(tab.id, 'groupId', groupId);
			tab.panoramaGroupId = groupId;
			tab.groupId = groupId;
			pulled = true;

			const sending = browser.runtime.sendMessage({event: 'browser.tabs.onUpdated', tabId: tab.id, changeInfo: {groupId: groupId}, tab: tab});
			      sending.catch(error => {});
		}
	}

	const activeGroupId = await tabGroups.getActiveId(windowId);

	if (pulled && activeGroupId != undefined) {
		const panoramaViewTab = await core.getPanoramaViewTab();
		if (!(panoramaViewTab && panoramaViewTab.active && panoramaViewTab.windowId == windowId)) {
			await core.toggleVisibleTabs(windowId, activeGroupId);
		}
	}

	// ---- push: Panorama View state to native groups ----

	// tabs that must not be in a native group
	const ungroup = tabs.filter(tab => tab.isFixed && !tab.pinned && tab.nativeGroupId != NONE).map(tab => tab.id);
	if (ungroup.length > 0) {
		await browser.tabs.ungroup(ungroup).catch(error => console.error(error));
	}

	for (const [i, group] of groups.entries()) {

		let color = group.color;
		if (!color || !COLORS.includes(color)) {
			color = colorFor(i);
			await tabGroups.update(group.id, {color: color}, {fromNative: true});
		}

		const groupTabs = tabs.filter(tab => !tab.isFixed && tab.panoramaGroupId == group.id);
		if (groupTabs.length == 0) {
			// native groups can't be empty; Firefox removes it once its last tab leaves
			pendingGroups.delete(group.id);
			continue;
		}

		let nativeId = nativeIds.get(group.id);

		if (nativeId == undefined) {
			try {
				nativeId = await browser.tabs.group({tabIds: groupTabs.map(tab => tab.id), createProperties: {windowId: windowId}});
			} catch (error) {
				console.error(error);
				continue;
			}
			nativeIds.set(group.id, nativeId);
		} else {
			const move = groupTabs.filter(tab => tab.nativeGroupId != nativeId).map(tab => tab.id);
			if (move.length > 0) {
				try {
					await browser.tabs.group({tabIds: move, groupId: nativeId});
				} catch (error) {
					console.error(error);
				}
			}
		}

		// title, color and collapsed state
		const nativeGroup = nativeById.get(nativeId);

		let update = {};
		if (!nativeGroup || (nativeGroup.title || '') != group.title) update.title = group.title;
		if (!nativeGroup || nativeGroup.color != color)               update.color = color;

		// a newly created native group starts expanded
		const collapsed = nativeGroup ? nativeGroup.collapsed : false;
		const isActive  = (group.id == activeGroupId);
		if (activeGroupId != undefined && collapsed == isActive) update.collapsed = !isActive;

		if (Object.keys(update).length > 0) {
			if (update.hasOwnProperty('collapsed')) collapsedById.set(nativeId, update.collapsed);
			else if (!collapsedById.has(nativeId)) collapsedById.set(nativeId, collapsed);
			await browser.tabGroups.update(nativeId, update).catch(error => console.error(error));
		}
		pendingGroups.delete(group.id);
	}

	await syncOrder(windowId);

	for (const tabId of pendingAtStart) {
		if (tabs.find(tab => tab.id == tabId)) pendingTabs.delete(tabId);
	}
	// tabs that were closed
	for (const tabId of pendingTabs) {
		if (pendingAtStart.has(tabId) && !tabs.find(tab => tab.id == tabId)) {
			try {
				await browser.tabs.get(tabId);
			} catch (error) {
				pendingTabs.delete(tabId);
			}
		}
	}
}


// ---- group order in the tab bar (upstream issue 136) ----
//
// Panorama View's group order (the window's group list) and the order of the
// native groups in the tab bar are kept the same. The tab bar is changed to
// match Panorama View, except when the user dragged a group in the tab bar
// (Firefox fires tabGroups.onMoved) and the tab-bar order changed since the
// last sync: then Panorama View's order is changed to match the tab bar.
// Moves made here fire onMoved too, but they leave the tab bar in the order
// this sync saw last, so they are not pulled back.

// [Panorama group ID, native group ID] of the window's native groups, in tab-bar order
async function readStripOrder(windowId, groupIds) {
	const tabs = await browser.tabs.query({windowId: windowId});
	tabs.sort((a, b) => a.index - b.index);

	let order = [];
	for (const tab of tabs) {
		const nativeId = (tab.groupId == undefined) ? NONE : tab.groupId;
		if (nativeId == NONE || order.some(([groupId, id]) => id == nativeId)) continue;

		const groupId = panoramaIdFor(nativeId);
		if (groupId != undefined && groupIds.includes(groupId)) order.push([groupId, nativeId]);
	}
	return order;
}

async function syncOrder(windowId) {
	if (typeof browser.tabGroups.move != 'function') return;

	try {
		await syncOrderUnsafe(windowId);
	} catch (error) {
		console.error('Panorama View: syncing the tab group order failed', error);
	}
}

async function syncOrderUnsafe(windowId) {

	const groupIds = (await tabGroups.query({windowId: windowId})).map(group => group.id);

	let strip = await readStripOrder(windowId, groupIds);
	const stripIds = strip.map(([groupId]) => groupId);

	const known = stripOrders.get(windowId);
	const moved = movedInStrip.get(windowId) || new Set();
	movedInStrip.delete(windowId);

	// pull: groups were moved in the tab bar. Only groups that still have the
	// same native group are compared (a group that got a new native group
	// shows up where Firefox created it, which says nothing about the order)
	if (known && moved.size > 0) {
		const same   = new Set(strip.filter(([groupId, nativeId]) => known.some(([g, n]) => g == groupId && n == nativeId)).map(([groupId]) => groupId));
		const before = known.map(([groupId]) => groupId).filter(groupId => same.has(groupId));
		const after  = stripIds.filter(groupId => same.has(groupId));

		if (!groupOrder.sameOrder(before, after)) {
			const movedIds = new Set(Array.from(moved).map(panoramaIdFor).filter(groupId => groupId != undefined));
			await tabGroups.reorder(windowId, groupOrder.mergeStripOrder(groupIds, stripIds, movedIds), {fromNative: true});

			stripOrders.set(windowId, strip);
			failedOrders.delete(windowId);
			return;
		}
	}

	// push: Panorama View's order to the tab bar
	const desired = groupIds.filter(groupId => stripIds.includes(groupId));
	const attempt = JSON.stringify([desired, stripIds]);

	if (!groupOrder.sameOrder(desired, stripIds) && failedOrders.get(windowId) != attempt) {

		for (const {id, before} of groupOrder.planMoves(stripIds, desired)) {
			// each move puts a group right before another one, towards the start of the tab bar
			const tabs   = await browser.tabs.query({windowId: windowId});
			const target = tabs.filter(tab => tab.groupId == nativeIds.get(before)).sort((a, b) => a.index - b.index)[0];
			if (!target || !nativeIds.has(id)) break;

			try {
				await browser.tabGroups.move(nativeIds.get(id), {index: target.index});
			} catch (error) {
				console.error(error);
				break;
			}
		}

		strip = await readStripOrder(windowId, groupIds);
		const now = strip.map(([groupId]) => groupId);

		// don't try the same moves again if Firefox didn't take them
		if (groupOrder.sameOrder(desired, now)) {
			failedOrders.delete(windowId);
		} else {
			failedOrders.set(windowId, JSON.stringify([desired, now]));
		}
	}

	stripOrders.set(windowId, strip);
}
