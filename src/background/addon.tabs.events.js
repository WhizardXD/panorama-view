
'use strict';

import {addon} from './addon.js';
import * as core from './core.js';

import * as backup from './backup.js';
import * as closing from './addon.tabs.closing.js';

function sleep(ms) {
	return new Promise(resolve => setTimeout(resolve, ms));
}


export function initialize() {
	browser.tabs.onCreated.addListener(created);
	browser.tabs.onUpdated.addListener(updated);

	browser.tabs.onDetached.addListener(detached);
	browser.tabs.onAttached.addListener(attached);

	browser.tabs.onActivated.addListener(activated);

	browser.tabs.onRemoved.addListener((tabId) => viewTabs.delete(tabId));

	closing.initialize();
}


// tabs showing the overview, to notice when one of them navigates to another page
const viewTabs = new Set();




async function created(tab) {

	if (tab.url == core.getPanoramaViewURL()) viewTabs.add(tab.id);

	// this handler is the only one that assigns a new tab's group; others
	// (tabs.onActivated, addon.tabs.create) wait for it
	const assignment = assignGroup(tab);
	addon.tabs.assigning.set(tab.id, assignment);

	try {
		tab.groupId = await assignment;
		await addon.tabs.setGroupId(tab.id, tab.groupId);
	} finally {
		addon.tabs.assigning.delete(tab.id);
	}

	const sending = browser.runtime.sendMessage({event: 'browser.tabs.onCreated', tab: tab});
	      sending.catch(error => {});
}


async function groupExists(windowId, groupId) {
	if (groupId == undefined || groupId == -1) return false;
	const groups = await addon.tabGroups.query({windowId: windowId});
	return groups.some(group => group.id == groupId);
}


// A new tab's group, by priority:
// 1. none (-1) for pinned tabs and the Panorama View tab
// 2. the group asked for with addon.tabs.create({groupId})
// 3. the opener's group, for tabs opened from another tab (not from a pinned
//    tab or the Panorama View tab, which have no group)
// 4. a group someone else already set (session restore, backups, a native
//    tab group the tab was put in)
// 5. the window's active group when the tab was opened
async function assignGroup(tab) {

	const nativeGroupId = tab.groupId; // Firefox's native group, not a Panorama View group

	// read these right away: the active group can change while we wait below
	const intent        = addon.tabs.takeIntent(tab);
	let   activeGroupId = addon.tabGroups.getActiveId(tab.windowId);
	activeGroupId.catch(error => {});

	if (tab.pinned || tab.url == core.getPanoramaViewURL()) {
		return -1;
	}

	if (intent) {
		return intent.groupId;
	}

	// a restored window's groups (and the tab's group) may still be loading (#149)
	if (!addon.tabGroups.isWindowReady(tab.windowId)) {
		await addon.tabGroups.windowReady(tab.windowId);
		activeGroupId = addon.tabGroups.getActiveId(tab.windowId);
		activeGroupId.catch(error => {});
	}

	// a restored tab already has its group, which wins over its opener's
	const existingGroupId = await addon.tabs.getGroupId(tab.id).catch(error => undefined);
	if (addon.tabGroups.isGroupId(existingGroupId) && await groupExists(tab.windowId, existingGroupId)) {
		return existingGroupId;
	}

	if (tab.openerTabId != undefined) {
		const openerGroupId = await addon.tabs.getGroupId(tab.openerTabId).catch(error => undefined);
		if (await groupExists(tab.windowId, openerGroupId)) {
			return openerGroupId;
		}
	}

	let groupId = await addon.tabs.getGroupIdTimeout(tab.id, 100); // random timeout
	if (addon.tabGroups.isGroupId(groupId)) {
		// recreate the group if Panorama View has no data for it (#169)
		const group = await addon.tabGroups.recover(groupId, tab.windowId, nativeGroupId);
		if (group && group.windowId == tab.windowId) {
			return groupId;
		}
	}

	groupId = await activeGroupId;
	if (await groupExists(tab.windowId, groupId)) {
		return groupId;
	}

	// a new window: its group may not be set up yet
	groupId = undefined;
	for (let delay = 5; groupId == undefined && delay <= 160; delay *= 2) {
		groupId = await addon.tabGroups.getActiveId(tab.windowId);
		if (groupId == undefined) await sleep(delay);
	}
	return groupId;
}


async function isPanoramaViewTab(tabId) {
	try {
		const tab = await browser.tabs.get(tabId);
		return tab.url == core.getPanoramaViewURL();
	} catch (error) {
		return false;
	}
}


// The Panorama View tab left a window: make sure that window still has a visible tab,
// otherwise its hidden tabs would be lost when the window closes
async function detached(tabId, detachInfo) {

	if (!await isPanoramaViewTab(tabId)) return;

	const tabs = await browser.tabs.query({windowId: detachInfo.oldWindowId});
	if (tabs.length == 0 || tabs.some(tab => !tab.hidden)) return;

	const activeGroup = await addon.tabGroups.getActiveId(detachInfo.oldWindowId);
	if (activeGroup != undefined) {
		core.toggleVisibleTabs(detachInfo.oldWindowId, activeGroup, true);
	}
}


// The Panorama View tab moved into another window: it belongs to no group, and the page
// has to be reloaded to show its new window (or closed if that window has one already)
async function attachedPanoramaView(tabId, attachInfo) {

	await addon.tabs.setGroupId(tabId, -1);

	const others = await browser.tabs.query({windowId: attachInfo.newWindowId, url: core.getPanoramaViewURL()});

	if (others.some(tab => tab.id != tabId)) {
		browser.tabs.remove(tabId);
	} else {
		browser.tabs.reload(tabId);
	}
}


async function attached(tabId, attachInfo) {

	if (await isPanoramaViewTab(tabId)) {
		return attachedPanoramaView(tabId, attachInfo);
	}

	const panoramaViewTab = await core.getPanoramaViewTab();

	if (panoramaViewTab && panoramaViewTab.active) {
		core.hideTabs(tabId);
	}

	await addon.tabGroups.windowReady(attachInfo.newWindowId);

	const tabGroupId = await addon.tabs.getGroupId(tabId);

	// Check if the tab's group exists in the NEW window
	// Firefox 148+ preserves session data when tabs move between windows (Bug 2002643 fix),
	// so the tab may have a groupId from the old window that doesn't exist in the new window
	let groupExistsInNewWindow = false;
	if (tabGroupId != undefined && tabGroupId != -1) {
		const groups = await addon.tabGroups.query({windowId: attachInfo.newWindowId});
		groupExistsInNewWindow = groups.some(group => group.id == tabGroupId);
	}

	if (tabGroupId == undefined || !groupExistsInNewWindow) {

		let activeGroup = undefined;

		for (let delay = 5; activeGroup == undefined && delay <= 160; delay *= 2) {
			activeGroup = await addon.tabGroups.getActiveId(attachInfo.newWindowId);
			if (activeGroup == undefined) await sleep(delay);
		}
		await addon.tabs.setGroupId(tabId, activeGroup);

		if (!(panoramaViewTab && panoramaViewTab.active)) {
			browser.tabs.show(tabId);
		}
	}
}


async function updated(tabId, changeInfo, tab) {

	// changeInfo.groupId is a native tab group ID, not a Panorama View group ID;
	// native group changes are handled in native.js
	if (changeInfo.hasOwnProperty('groupId')) {
		changeInfo = Object.assign({}, changeInfo);
		delete changeInfo.groupId;
		if (Object.keys(changeInfo).length == 0) return;
	}

	tab.groupId = undefined;

	if (changeInfo.hasOwnProperty('url')) {
		await urlChanged(tabId, changeInfo.url, tab);
	}

	if (changeInfo.hasOwnProperty('pinned')) {
		if (changeInfo.pinned == true) {
			tab.groupId = -1;
			addon.tabs.setGroupId(tabId, tab.groupId);
		} else if (tab.url == core.getPanoramaViewURL()) {
			// the overview tab never belongs to a group, pinned or not
			tab.groupId = -1;
			addon.tabs.setGroupId(tabId, tab.groupId);
		} else {
			const activeGroupId = await addon.tabGroups.getActiveId(tab.windowId);
			addon.tabs.setGroupId(tabId, activeGroupId);

			const panoramaViewTab = await core.getPanoramaViewTab();

			if (panoramaViewTab && panoramaViewTab.active) {
				core.hideTabs(tabId);
			}
		}
	}

	if (tab.groupId == undefined) {
		for (let delay = 5; tab.groupId == undefined && delay <= 80; delay *= 2) {
			tab.groupId = await addon.tabs.getGroupId(tab.id);
			if (tab.groupId == undefined) await sleep(delay);
		}
	}

	const sending = browser.runtime.sendMessage({event: 'browser.tabs.onUpdated', tabId: tabId, changeInfo: changeInfo, tab: tab});
	      sending.catch(error => {});
}


// A tab became the overview (a new tab turned into it, see newTabView.js), or the overview
// tab navigated to another page (the user typed an address in it)
async function urlChanged(tabId, url, tab) {

	const viewURL = core.getPanoramaViewURL();

	if (url == viewURL) {
		if (viewTabs.has(tabId)) return;
		viewTabs.add(tabId);

		// the onCreated handler may still be giving the tab a group
		await addon.tabs.assigned(tabId);

		// like an overview tab opened by toggleView: no group, and every group's tabs hidden
		tab.groupId = -1;
		if (await addon.tabs.getGroupId(tabId) != -1) {
			await addon.tabs.setGroupId(tabId, -1);
		}
		const current = await browser.tabs.get(tabId).catch(error => undefined);
		if (current && current.active && current.url == viewURL) {
			core.toggleVisibleTabs(tab.windowId, -1);
		}

	} else if (viewTabs.has(tabId)) {
		viewTabs.delete(tabId);

		// it's an ordinary tab now: it goes into the active group, like a new tab
		if (tab.pinned) return;

		await addon.tabGroups.windowReady(tab.windowId);
		const activeGroupId = await addon.tabGroups.getActiveId(tab.windowId);
		if (activeGroupId == undefined) return;

		tab.groupId = activeGroupId;
		await addon.tabs.setGroupId(tabId, activeGroupId);

		// the overview is gone: show the active group's tabs again
		const current = await browser.tabs.get(tabId).catch(error => undefined);
		if (current && current.active) {
			core.toggleVisibleTabs(tab.windowId, activeGroupId);
		}
	}
}


async function activated(activeInfo) {

	await addon.tabGroups.windowReady(activeInfo.windowId);

	const tab = await browser.tabs.get(activeInfo.tabId);

	// the overview tab is handled like an unpinned tab, even when it is pinned
	if (!tab.pinned || tab.url == core.getPanoramaViewURL()) {

		// Set the window's active group to the new active tab's group
		// (for a new tab, once the tabs.onCreated handler has assigned it)
		let tabGroupId = (tab.url == core.getPanoramaViewURL()) ? -1 : await addon.tabs.getNewTabGroupId(activeInfo.tabId, 100); // random timeout

		if (tabGroupId != -1) {
			// check if group exists, recreate it if Panorama View has no data for it
			const group = await addon.tabGroups.recover(tabGroupId, activeInfo.windowId, tab.groupId);
			const groupsExists = group && group.windowId == activeInfo.windowId;

			if (!groupsExists) {
				tabGroupId = undefined;
				for (let delay = 5; tabGroupId == undefined && delay <= 160; delay *= 2) {
					tabGroupId = await addon.tabGroups.getActiveId(activeInfo.windowId);
					if (tabGroupId == undefined) await sleep(delay);
				}
				await addon.tabs.setGroupId(activeInfo.tabId, tabGroupId);
			}
			// ----

			// the user may have switched to another tab while we waited
			const activeTab = (await browser.tabs.query({active: true, windowId: tab.windowId}))[0];
			if (activeTab && activeTab.id != activeInfo.tabId) return;

			// a new tab that was turned into the overview meanwhile (newTabView.js)
			if (activeTab && activeTab.url == core.getPanoramaViewURL()) return;

			if (tabGroupId != undefined) {
				addon.tabGroups.setActiveId(tab.windowId, tabGroupId);
			}
		}
		if (tabGroupId != undefined) {
			core.toggleVisibleTabs(tab.windowId, tabGroupId);
		}
	}
}
