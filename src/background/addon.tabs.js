
'use strict';

import * as native    from './native.js'
import * as tabGroups from './addon.tabGroups.js'

function sleep(ms) {
	return new Promise(resolve => setTimeout(resolve, ms));
}

export async function setGroupId(tabId, groupId) {
	native.tabChanged(tabId); // so a native group sync running meanwhile doesn't pull the old group back
	await browser.sessions.setTabValue(tabId, 'groupId', groupId);
	native.tabChanged(tabId);
}


// ---- group assignment of new tabs (see tabs.onCreated in addon.tabs.events.js) ----

// groups requested with create({groupId}), waiting for their tab's onCreated:
// {windowId, url, groupId, tabId}
const intents = [];

// tab ID -> promise of the group the onCreated handler is assigning to that tab
export const assigning = new Map();

// tabs opened by the add-on itself (create(), or a create intent), and the number of
// create() calls still waiting for Firefox: these tabs are never new tabs the user opened
const ownTabs = new Set();
let creating = 0;

function addOwnTab(tabId) {
	ownTabs.add(tabId);
	setTimeout(() => ownTabs.delete(tabId), 10000);
}

export function isOwnTab(tabId) {
	return ownTabs.has(tabId) || intents.some(intent => intent.tabId == tabId);
}

export function isCreating() {
	return creating > 0;
}

// resolves once the onCreated handler has assigned and saved the tab's group
export async function assigned(tabId, timeout = 2000) {
	for (let elapsed = 0; assigning.has(tabId) && elapsed < timeout; elapsed += 5) {
		await sleep(5);
	}
}

function resolveURL(url) {
	if (url == undefined) return undefined;
	try {
		return new URL(url, browser.runtime.getURL('/')).href;
	} catch (error) {
		return url;
	}
}

function removeIntent(intent) {
	const i = intents.indexOf(intent);
	if (i != -1) intents.splice(i, 1);
}

// the group requested for a new tab by create(), if any
export function takeIntent(tab) {
	let i = intents.findIndex(intent => intent.tabId == tab.id);
	if (i == -1 && tab.openerTabId == undefined) {
		i = intents.findIndex(intent => (
			intent.tabId == undefined &&
			(intent.windowId == undefined || intent.windowId == tab.windowId) &&
			(intent.url == undefined || !tab.url || tab.url == 'about:blank' || tab.url == intent.url)
		));
	}
	if (i == -1) return undefined;
	const [intent] = intents.splice(i, 1);
	intent.tabId = tab.id;
	addOwnTab(tab.id);
	return intent;
}

// a new tab's group, once the onCreated handler has assigned it
export async function getNewTabGroupId(tabId, timeout) {
	for (let elapsed = 0; elapsed < timeout; elapsed += 5) {
		if (assigning.has(tabId)) return assigning.get(tabId);
		const groupId = await getGroupId(tabId);
		if (groupId != undefined) return groupId;
		await sleep(5);
	}
	return getGroupId(tabId);
}
// ----

export function getGroupId(tabId) {
	return browser.sessions.getTabValue(tabId, 'groupId');
}

export async function getGroupIdTimeout(tabId, timeout) {
	let groupId = undefined;
	let elapsed = 0;
	let delay = 5;
	while (groupId == undefined && elapsed < timeout) {
		groupId = await browser.sessions.getTabValue(tabId, 'groupId');
		if (groupId == undefined) {
			await sleep(delay);
			elapsed += delay;
			delay = Math.min(delay * 2, 50);
		}
	}
	return groupId;
}


export async function create(info) {

	let groupId = undefined;

	if (info.hasOwnProperty('groupId')) {
		groupId = info.groupId;
		delete info.groupId;
	}

	// tell the onCreated handler which group the tab is for, before it exists
	let intent = undefined;
	if (groupId != undefined) {
		if (info.windowId == undefined && groupId != -1) {
			const group = (await tabGroups.query({id: groupId}))[0];
			if (group) info.windowId = group.windowId;
		}
		intent = {windowId: info.windowId, url: resolveURL(info.url), groupId: groupId, tabId: undefined};
		intents.push(intent);
	}

	let tab;
	creating++;
	try {
		tab = await browser.tabs.create(info);
	} catch (error) {
		removeIntent(intent);
		throw Error(error);
	} finally {
		creating--;
	}
	addOwnTab(tab.id);

	if (intent == undefined) {
		// the onCreated handler picks the group
		tab.groupId = await getNewTabGroupId(tab.id, 1000);

	} else if (intent.tabId == undefined) {
		// onCreated not handled yet: it will find the intent by tab ID
		intent.tabId = tab.id;
		setTimeout(() => removeIntent(intent), 10000);
		tab.groupId = groupId;

	} else {
		if (intent.tabId != tab.id) {
			// another tab opened at the same moment took the intent
			await getNewTabGroupId(tab.id, 1000);
			await setGroupId(tab.id, groupId);
		}
		tab.groupId = groupId;
	}

	return tab;
}


export async function get(tabId) {

	let tab;
	try {
		tab = await browser.tabs.get(tabId);
	} catch (error) {
		throw Error(error);
	}

	tab.groupId = await getGroupIdTimeout(tab.id, 100);

	return tab;
}


export async function move(tabIds, info) {

	let groupId = undefined;

	if (info.hasOwnProperty('groupId')) {
		groupId = info.groupId;
		delete info.groupId;
	}

	let tabs;
	try {
		tabs = await browser.tabs.move(tabIds, info);
	} catch (error) {
		throw Error(error);
	}

	if (groupId != undefined) {
		if (Array.isArray(tabIds)) {
			await Promise.all(tabIds.map(async(tabId) => {
				await setGroupId(tabId, groupId);
			}));
		} else {
			await setGroupId(tabIds, groupId);
		}
	}

	if (groupId != undefined) {
		for (let tab of tabs) {
			tab.groupId = groupId;
		}
	} else {
		await Promise.all(tabs.map(async(tab) => {
			tab.groupId = await getGroupId(tab.id);
		}));
	}

	return tabs;
}


export async function query(info) {

	let groupId = undefined;

	if (info.hasOwnProperty('groupId')) {
		groupId = info.groupId;
		delete info.groupId;
	}

	let tabs;
	try {
		tabs = await browser.tabs.query(info);
	} catch (error) {
		throw Error(error);
	}

	await Promise.all(tabs.map(async(tab) => {
		tab.groupId = await getGroupId(tab.id);
	}));

	if (groupId != undefined) {
		tabs = tabs.filter(tab => (tab.groupId == groupId));
	}

	return tabs;
}
