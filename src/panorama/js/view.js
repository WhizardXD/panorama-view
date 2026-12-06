
'use strict';

import {tabGroups} from '/common/panorama-api.js'

import {html}  from './html.js'

import * as theme  from '/common/theme.js'
import * as events from './view.events.js'
import * as drag   from './view.drag.js'
import * as search from './view.search.js'
import * as keyboard from './view.keyboard.js'
import {reconcile, locate} from './reconcile.js'
import {normalizeScale} from './layout.js'
import {isRect, placeMissing, freeSpot, MIN_FREE} from '/common/arrange.js'


export let viewWindowId = undefined;
export let viewTabId    = undefined;

let viewLastAccessed = 0;

function applyCustomCSS(css) {
	let style = document.getElementById('custom-css');
	if (!css) {
		if (style) { style.remove(); }
		return;
	}
	if (!style) {
		style = document.createElement('style');
		style.id = 'custom-css';
	}
	style.textContent = css;
	document.head.appendChild(style); // (re)append so it stays last
}

export let options = {
	themeOverride: false,
	listView:      false,
	scale:         1, // "Size" option as a factor
	hideNewTabTiles: false,
	groupNumbers:  false, // number the groups and show buttons to reorder them
	clickToActivate: false
};

// the CSS sizes are multiplied by --pv-scale
function setScale(percent) {
	options.scale = normalizeScale(percent);
	if (options.scale == 1) {
		document.documentElement.style.removeProperty('--pv-scale');
	} else {
		document.documentElement.style.setProperty('--pv-scale', options.scale);
	}
}

document.addEventListener('DOMContentLoaded', async() => {

	viewWindowId = (await browser.windows.getCurrent()).id;
	viewTabId    = (await browser.tabs.getCurrent()).id;

	keyboard.init();

	// get options
	const storage = await browser.storage.local.get();
	if (storage.hasOwnProperty('themeOverride')) {
		options.themeOverride = storage.themeOverride;
	}
	if (storage.hasOwnProperty('listView')) {
		options.listView = storage.listView;
	}
	if (storage.hasOwnProperty('viewScale')) {
		setScale(storage.viewScale);
	}
	if (storage.hasOwnProperty('hideNewTabTiles')) {
		options.hideNewTabTiles = storage.hideNewTabTiles;
	}
	document.body.classList.toggle('hide-new-tab-tiles', options.hideNewTabTiles);
	if (storage.hasOwnProperty('groupNumbers')) {
		options.groupNumbers = storage.groupNumbers;
	}
	document.body.classList.toggle('group-numbers', options.groupNumbers);
	if (storage.hasOwnProperty('clickToActivate')) {
		options.clickToActivate = storage.clickToActivate;
	}
	// ----

	theme.set(options.themeOverride);
	applyCustomCSS(storage.customCSS);

	await initializeTabGroupNodes();
	await initializeTabNodes();

	// "Arrange groups" (menu of the overview and of the toolbar button) needs the overview's size
	reportViewSize();
	let resizeTimer;
	window.addEventListener('resize', () => {
		clearTimeout(resizeTimer);
		resizeTimer = setTimeout(reportViewSize, 250);
	});

	html.groups.refreshOrder();

	captureThumbnails();

	// view events
	document.getElementById('groups').addEventListener('dblclick', (event) => {
		if (event.target == document.getElementById('groups')) {
			tabGroups.create();
		}
	}, false);

	document.getElementById('groups').addEventListener('auxclick', (event) => {
		if (event.target == document.getElementById('groups') && event.button == 1) {
			tabGroups.create();
		}
	}, false);

	document.addEventListener('visibilitychange', async() => {
		if (document.hidden) {
			browser.tabs.onUpdated.removeListener(captureThumbnail);
			viewLastAccessed = Date.now();
		} else {
			await reconcileTabNodes();
			search.refresh(true);
			await captureThumbnails();
			browser.tabs.onUpdated.addListener(captureThumbnail, {properties: ['url', 'status']});
		}
	}, false);

	browser.theme.onUpdated.addListener(({newTheme, windowId}) => {
		theme.set(options.themeOverride, newTheme);
	});
	// ----

	// theme update
	browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
		switch (message.event) {
			case 'addon.options.onUpdated': {
				if (message.data.hasOwnProperty('themeOverride')) {
					options.themeOverride = message.data.themeOverride;
					theme.set(options.themeOverride);
				}
				if (message.data.hasOwnProperty('customCSS')) {
					applyCustomCSS(message.data.customCSS);
				}
				if (message.data.hasOwnProperty('listView')) {
					options.listView = message.data.listView;
					html.groups.fitTabs();
				}
				if (message.data.hasOwnProperty('viewScale')) {
					setScale(message.data.viewScale);
					html.groups.fitTabs();
				}
				if (message.data.hasOwnProperty('clickToActivate')) {
					options.clickToActivate = message.data.clickToActivate;
				}
				if (message.data.hasOwnProperty('hideNewTabTiles')) {
					options.hideNewTabTiles = message.data.hideNewTabTiles;
					document.body.classList.toggle('hide-new-tab-tiles', options.hideNewTabTiles);
					html.groups.fitTabs();
				}
				if (message.data.hasOwnProperty('groupNumbers')) {
					options.groupNumbers = message.data.groupNumbers;
					document.body.classList.toggle('group-numbers', options.groupNumbers);
				}
				break;
			}
			// groups arranged (the toolbar button, or "Arrange groups automatically")
			case 'addon.tabGroups.onArranged': {
				if (message.windowId == viewWindowId) {
					showArranged(message.groups);
				}
				break;
			}
			default:
				break;
		}
	});
	// ----

	// search (Ctrl+F, "/" or just typing)
	search.init();
	// ----

	// tab group events
	tabGroups.onCreated.addListener(events.groupCreated);
	tabGroups.onRemoved.addListener(events.groupRemoved);
	tabGroups.onUpdated.addListener(events.groupUpdated);
	tabGroups.onMoved.addListener(events.groupMoved);
	// ----

	// tab events
	browser.tabs.onCreated.addListener(events.tabCreated);
	browser.tabs.onRemoved.addListener(events.tabRemoved);
	browser.tabs.onUpdated.addListener(events.tabUpdated, {properties: ['favIconUrl', 'pinned', 'title', 'url', 'discarded', 'status']});

	browser.tabs.onActivated.addListener(events.tabActivated);

	browser.tabs.onMoved.addListener(events.tabMoved);

	browser.tabs.onAttached.addListener(events.tabAttached);
	browser.tabs.onDetached.addListener(events.tabDetached);
	// ----

	// drag events
	document.addEventListener('click', drag.clearTabSelection, true);

	document.getElementById('groups').addEventListener('dragover', drag.viewDragOver, false);
	document.getElementById('groups').addEventListener('drop', drag.viewDrop, false);
	// ----

	const groupResize = function () {
		html.groups.fitTabs();
	}

	new ResizeObserver(groupResize).observe(document.getElementById('groups'));
});


async function initializeTabGroupNodes() {

	const groups = await tabGroups.query({windowId: viewWindowId});

	const saved = await Promise.all(groups.map(group => browser.sessions.getGroupValue(group.id, 'rect')));

	// groups without a place yet go where they cover no other group
	const rects = placeMissing(saved, {min: minFreeSize()});

	await Promise.all(groups.map(async(group, i) => {
		const tabGroupNode = html.groups.create(group);

		const rect = rects[i];
		if (!isRect(saved[i])) {
			await browser.sessions.setGroupValue(group.id, 'rect', rect);
		}

		html.groups.resize(tabGroupNode, rect);
		html.groups.stack(tabGroupNode);

		document.getElementById('groups').appendChild(tabGroupNode);
	}));
}


// the smallest group (min-width / min-height of .group in group.css), as
// fractions of the overview
function minGroupSize() {
	const groupsNode = document.getElementById('groups');
	return {
		w: Math.min(1, 100 * options.scale / Math.max(1, groupsNode.clientWidth)),
		h: Math.min(1, 80 * options.scale / Math.max(1, groupsNode.clientHeight)),
	};
}

// the smallest free area worth putting a new group in
function minFreeSize() {
	const min = minGroupSize();
	return {w: Math.max(MIN_FREE.w, min.w), h: Math.max(MIN_FREE.h, min.h)};
}

// a place for a new group, where it covers no other group if there's room
export function newGroupRect(exceptNode) {
	const rects = [...document.querySelectorAll('#groups > .group')]
		.filter(node => node != exceptNode)
		.map(node => html.groups.rectOf(node));
	return freeSpot(rects, {min: minFreeSize()});
}


// "Arrange groups" runs in the background page (from the menus), which lays the
// groups out in a grid for the overview's shape and stores their rects like
// moving a group does; it sends addon.tabGroups.onArranged back
function reportViewSize() {
	const groupsNode = document.getElementById('groups');
	if (groupsNode.clientWidth == 0 || groupsNode.clientHeight == 0) return;
	const min = minGroupSize();

	browser.runtime.sendMessage({
		action:   'addon.tabGroups.setViewSize',
		windowId: viewWindowId,
		view: {
			aspect: groupsNode.clientWidth / groupsNode.clientHeight,
			minW:   min.w,
			minH:   min.h,
		}
	}).catch(() => {});
}

function showArranged(groups) {
	if (!Array.isArray(groups)) return;
	for (const {id, rect} of groups) {
		const node = html.groups.get(id);
		if (node && isRect(rect)) {
			html.groups.resize(node, rect);
		}
	}
	html.groups.fitTabs();
}


async function initializeTabNodes() {

	const tabs = await browser.tabs.query({currentWindow: true});

	let nodes = {
		'pinned': document.getElementById('pinned'),
		'groupless': document.getElementById('groupless')
	};

	for (const groupNode of document.getElementById('groups').children) {
		nodes[groupNode.dataset.id] = groupNode.querySelector('.newtab');
	}

	for (const tab of tabs) {

		let tabNode = html.tabs.create(tab);
		html.tabs.update(tabNode, tab);
		html.tabs.updateThumbnail(tabNode, tab.id);

		html.tabs.updateFavicon(tabNode, tab);

		if (tab.pinned == true) {
			nodes['pinned'].appendChild(tabNode);

		} else if (nodes.hasOwnProperty(tab.groupId)) {
			nodes[tab.groupId].insertAdjacentElement('beforebegin', tabNode);

		} else {
			nodes['groupless'].appendChild(tabNode);
		}
	}

	html.groups.fitTabs();
	html.tabs.setActive();
}


// Bring the tiles back in line with the real tabs, in case events were missed
// (for example while the page was hidden).
export async function reconcileTabNodes() {

	let tabs;
	try {
		tabs = await browser.tabs.query({windowId: viewWindowId});
	} catch (error) {
		return;
	}

	// duplicate tiles for the same tab: keep the first one
	const nodeGroups = {};
	for (const node of document.querySelectorAll('.tab[data-id]')) {
		const id = node.dataset.id;
		if (nodeGroups.hasOwnProperty(id)) {
			node.remove();
			continue;
		}
		if (node.closest('#pinned')) {
			nodeGroups[id] = 'pinned';
		} else {
			const groupNode = node.closest('.group');
			nodeGroups[id] = groupNode ? groupNode.dataset.id : 'groupless';
		}
	}

	const groupIds = new Set([...document.querySelectorAll('#groups > .group')].map((node) => node.dataset.id));

	const {remove, add, move} = reconcile({nodeGroups}, tabs, groupIds);

	for (const id of remove) {
		if (id == viewTabId) continue;
		html.tabs.get(id)?.remove();
	}

	for (const tab of [...add, ...move]) {
		let tabNode = html.tabs.get(tab.id);
		if (!tabNode) {
			tabNode = html.tabs.create(tab);
			html.tabs.update(tabNode, tab);
			html.tabs.updateThumbnail(tabNode, tab.id);
			html.tabs.updateFavicon(tabNode, tab);
		}

		const where = locate(tab, groupIds);
		if (where == 'pinned') {
			document.getElementById('pinned').appendChild(tabNode);
		} else if (where == 'groupless') {
			document.getElementById('groupless').appendChild(tabNode);
		} else {
			await html.tabs.insert(tabNode, tab);
		}
	}

	html.groups.fitTabs();
	html.tabs.setActive();
}


export async function captureThumbnail(tabId, changeInfo, tab) {
	const thumbnail = await browser.tabs.captureTab(tabId, {format: 'jpeg', quality: 80, scale: 0.25});
	html.tabs.updateThumbnail(html.tabs.get(tabId), tabId, thumbnail);
	browser.sessions.setTabValue(tabId, 'thumbnail', thumbnail);
}

async function captureThumbnails() {
	const tabs = browser.tabs.query({currentWindow: true, discarded: false, pinned: false, highlighted: false});

	for(const tab of await tabs) {
		if (tab.lastAccessed > viewLastAccessed) {
			await captureThumbnail(tab.id);
		}
	}
}





