
'use strict';

import {addon} from './addon.js';
import * as native from './native.js';
import * as closing from './addon.tabs.closing.js';

export function getPanoramaViewURL() {
	return browser.runtime.getURL('panorama/view.html');
}


export async function getPanoramaViewTab() {
	const tabs = await browser.tabs.query({url: getPanoramaViewURL(), currentWindow: true});
	if (tabs.length > 0) {
		return tabs[0];
	} else {
		return undefined;
	}
}


// Hide tabs, unless inactive groups are shown as collapsed native tab groups
export function hideTabs(tabIds) {
	if (native.getMode() == native.MODE_COLLAPSE) return;
	return browser.tabs.hide(tabIds);
}


// Show and hide the appropriate tabs
export async function toggleVisibleTabs(windowId, activeGroupId, noTabSelected) {

	const tabs = await browser.tabs.query({windowId: windowId});

	let showTabIds = [];
	let hideTabIds = [];

	let showTabs = [];

	await Promise.all(tabs.map(async(tab) => {
		const groupId = await addon.tabs.getGroupId(tab.id);

		if (groupId != activeGroupId) {
			hideTabIds.push(tab.id);
		} else {
			showTabIds.push(tab.id);
			showTabs.push(tab);
		}
	}));

	if (noTabSelected) {
		if (showTabs.length == 0) {
			// an empty group (e.g. reached with Next/Previous Tab Group): open a tab in it, like its "+" tile
			await addon.tabs.create({active: true, windowId: windowId, groupId: activeGroupId});
		} else {
			showTabs.sort((tabA, tabB) => {
				return tabB.lastAccessed - tabA.lastAccessed;
			});
			browser.tabs.update(showTabs[0].id, {active: true});
		}
	}

	if (native.getMode() == native.MODE_COLLAPSE) {
		// every tab stays in the tab strip; inactive native groups get collapsed instead
		browser.tabs.show(hideTabIds.concat(showTabIds));
		native.schedule(windowId);
	} else {
		browser.tabs.hide(hideTabIds);
		browser.tabs.show(showTabIds);
	}

	closing.schedule(windowId);
}


export async function toggleView() {

	const panoramaViewTab = await getPanoramaViewTab();

	if (panoramaViewTab) {

		const currentTab = (await browser.tabs.query({active: true, currentWindow: true}))[0];

		// switch to last accessed tab in window
		if (panoramaViewTab.id == currentTab.id) {
			let tabs = await browser.tabs.query({currentWindow: true});

			tabs.sort((tabA, tabB) => {
				return tabB.lastAccessed - tabA.lastAccessed;
			});
			// skip first tab which will be the panorama view
			if (tabs.length > 1) {
				browser.tabs.update(tabs[1].id, {active: true});
			}
		// switch to Panorama View tab
		} else {
			browser.tabs.update(panoramaViewTab.id, {active: true});
		}
	// if there is no Panorama View tab, make one
	} else {
		// the tabs.onCreated handler gives it no group (-1)
		addon.tabs.create({url: '/panorama/view.html', active: true, groupId: -1});
	}
}
