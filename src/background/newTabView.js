'use strict';

// Optionally shows the overview in new tabs the user opens (Ctrl+T, the tab strip's "+"
// button), controlled by the "newTabView" option (issue #154).
//
// Not done with chrome_url_overrides.newtab, which would change every user's new tab page and
// conflict with other new tab add-ons. Instead, a new tab that loads Firefox's new tab page
// becomes the overview: the window's overview tab is activated (and the new tab closed), or
// the new tab itself is turned into the overview tab.
//
// Only tabs that clearly are new tabs the user opened are changed: no opener, not opened by
// Panorama View (tabs.create, backups), not in a window that is being opened or restored,
// active, and loading about:newtab or about:home. Tabs that start as about:blank and then load
// anything else (links, bookmarks, other add-ons, session restore) are left alone.

import {addon} from './addon.js';
import * as core from './core.js';
import * as backup from './backup.js';

const NEW_TAB_URLS = ['about:newtab', 'about:home'];

// how long an about:blank tab may take to load the new tab page
const WAIT = 2000;

let enabled = false;

// about:blank tabs that may still load the new tab page: tab ID -> timeout
const candidates = new Map();


export async function initialize() {

	enabled = (await browser.storage.local.get('newTabView')).newTabView === true;

	browser.storage.onChanged.addListener((changes, area) => {
		if (area != 'local' || !changes.hasOwnProperty('newTabView')) return;

		enabled = changes.newTabView.newValue === true;
		if (!enabled) {
			for (const timer of candidates.values()) clearTimeout(timer);
			candidates.clear();
		}
	});

	browser.tabs.onCreated.addListener(created);
	browser.tabs.onUpdated.addListener(updated);
	browser.tabs.onRemoved.addListener(forget);
}


function forget(tabId) {
	clearTimeout(candidates.get(tabId));
	candidates.delete(tabId);
}


// could this tab be a new tab the user opened?
function mayBeNewTab(tab) {
	return (
		tab.openerTabId == undefined &&
		!tab.pinned &&
		!tab.incognito &&
		!tab.discarded &&
		!backup.opening &&
		addon.tabGroups.isWindowReady(tab.windowId) // not a new or restored window
	);
}


function created(tab) {

	if (!enabled || !mayBeNewTab(tab)) return;

	if (NEW_TAB_URLS.includes(tab.url)) {
		show(tab.id);
	} else if (tab.url == 'about:blank') {
		// Firefox reports a new tab as about:blank first, then loads about:newtab
		candidates.set(tab.id, setTimeout(() => candidates.delete(tab.id), WAIT));
	}
}


function updated(tabId, changeInfo, tab) {

	if (!candidates.has(tabId) || !changeInfo.hasOwnProperty('url')) return;
	if (changeInfo.url == 'about:blank') return;

	forget(tabId);

	if (enabled && NEW_TAB_URLS.includes(changeInfo.url)) {
		show(tabId);
	}
}


// show the overview instead of the new tab page
async function show(tabId) {

	// let the onCreated handler give the tab its group first
	await addon.tabs.assigned(tabId);

	// when unsure whether the user opened this tab, leave it alone
	if (!enabled || backup.opening || addon.tabs.isOwnTab(tabId) || addon.tabs.isCreating()) return;

	const tab = await browser.tabs.get(tabId).catch(error => undefined);
	if (!tab || !NEW_TAB_URLS.includes(tab.url) || !tab.active || !mayBeNewTab(tab)) return;

	// the first tab of a new window shows the home page, not a new tab
	const tabs = await browser.tabs.query({windowId: tab.windowId});
	if (!tabs.some(other => other.id != tabId)) return;

	const viewURL = core.getPanoramaViewURL();
	const view = tabs.find(other => other.url == viewURL);

	try {
		if (view) {
			// the window has an overview tab already: switch to it
			await browser.tabs.update(view.id, {active: true});
			await browser.tabs.remove(tabId);
		} else {
			// turn the new tab into the overview tab; the tabs.onUpdated handler in
			// addon.tabs.events.js takes it out of its group and hides the groups' tabs,
			// as for an overview opened by toggleView
			await browser.tabs.update(tabId, {url: viewURL});
		}
	} catch (error) {
		// the tab may be gone
	}
}
