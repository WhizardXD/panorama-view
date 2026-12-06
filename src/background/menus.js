'use strict';

import {addon} from './addon.js'
import * as core from './core.js'


const PARENT = 'moveTabToGroup';
const PREFIX = 'moveTabToGroup:';
const NEW    = PREFIX + 'new';

let childIds = [];
let shown    = 0; // counts onShown events, so a slow one doesn't add items to a newer menu


// '&' marks an access key in menu titles
function escapeTitle(title) {
	return title.replaceAll('&', '&&');
}


// The tabs a command on the clicked tab applies to: all highlighted tabs if the
// clicked tab is one of them, else only the clicked tab. Pinned tabs have no group.
async function targetTabs(clickedTab) {
	let tabs = [clickedTab];
	if (clickedTab.highlighted) {
		const highlighted = await browser.tabs.query({windowId: clickedTab.windowId, highlighted: true});
		if (highlighted.some(tab => tab.id == clickedTab.id)) tabs = highlighted;
	}
	return tabs.filter(tab => !tab.pinned);
}


async function moveTabs(clickedTab, target) {

	const tabs = await targetTabs(clickedTab);
	if (tabs.length == 0) return;

	const windowId = clickedTab.windowId;

	let groupId = target;
	if (target == 'new') {
		// not activated: it's decided below whether to follow the tabs
		groupId = (await addon.tabGroups.create({}, windowId, {activate: false})).id;
	} else if (!(await addon.tabGroups.query({windowId: windowId, id: groupId})).length) {
		return; // the group is gone
	}

	// same path as dragging tabs to a group in the overview
	await addon.tabs.move(tabs.map(tab => tab.id), {index: -1, windowId: windowId, groupId: groupId});

	// A hidden tab can't be the active one, so if the active tab moved away,
	// follow it to its new group. Otherwise stay and hide the moved tabs.
	if (tabs.some(tab => tab.active)) {
		await addon.tabGroups.setActiveId(windowId, groupId);
	}
	await core.toggleVisibleTabs(windowId, await addon.tabGroups.getActiveId(windowId));
}


async function removeItems() {
	const ids = childIds;
	childIds = [];
	for (const id of ids) {
		await browser.menus.remove(id).catch(() => {});
	}
	await browser.menus.update(PARENT, {enabled: true}).catch(() => {});
}


export function setup() {

	browser.menus.create({
		id:       PARENT,
		title:    browser.i18n.getMessage('moveTabToGroup'),
		contexts: ['tab']
	});

	browser.menus.onShown.addListener(async(info, clickedTab) => {
		if (!info.menuIds.includes(PARENT) || !clickedTab) return;

		const current = ++shown;

		const tabs = await targetTabs(clickedTab);
		if (current != shown) return;

		if (tabs.length == 0) { // pinned
			await browser.menus.update(PARENT, {enabled: false});
			await browser.menus.refresh();
			return;
		}

		const groups = (await addon.tabGroups.query({windowId: clickedTab.windowId}))
			.sort((a, b) => a.title.localeCompare(b.title));
		const tabGroupIds = await Promise.all(tabs.map(tab => addon.tabs.getGroupId(tab.id)));
		if (current != shown) return;

		await removeItems();

		for (const group of groups) {
			const id = PREFIX + group.id;
			browser.menus.create({
				parentId: PARENT,
				id:       id,
				title:    escapeTitle(group.title),
				// the group all the tabs are in already
				enabled:  !tabGroupIds.every(groupId => groupId == group.id)
			});
			childIds.push(id);
		}

		browser.menus.create({parentId: PARENT, id: PREFIX + 'sep', type: 'separator'});
		childIds.push(PREFIX + 'sep');
		browser.menus.create({
			parentId: PARENT,
			id:       NEW,
			title:    browser.i18n.getMessage('moveTabToNewGroup')
		});
		childIds.push(NEW);

		await browser.menus.refresh();
	});

	browser.menus.onHidden.addListener(async() => {
		shown++;
		await removeItems();
	});

	browser.menus.onClicked.addListener(async(info, tab) => {
		const id = String(info.menuItemId);
		if (!id.startsWith(PREFIX) || !tab) return;

		const target = id.slice(PREFIX.length);
		if (target == 'new') {
			await moveTabs(tab, 'new');
		} else if (/^\d+$/.test(target)) {
			await moveTabs(tab, Number(target));
		}
	});
}
