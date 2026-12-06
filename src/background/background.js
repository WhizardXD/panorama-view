
'use strict';

import {addon} from './addon.js'
import * as core from './core.js'

import {handleCommands} from './commands.js'

import * as backup from './backup.js'

import {migrate} from './migrate.js'

import * as native from './native.js'
import * as badge  from './badge.js'

import * as windowTitle from './windowTitle.js'
import * as newTabView  from './newTabView.js'



// recreate groups that tabs still belong to but that have no saved data (lost
// or not restored session data), instead of merging their tabs into one group
async function recoverMissingGroups() {

	const windows = await browser.windows.getAll({populate: true});

	const groupIds = new Set((await addon.tabGroups.query()).map(group => group.id));

	for (const window of windows) {
		for (const tab of window.tabs) {
			if (tab.pinned) continue;

			const tabGroupId = await addon.tabs.getGroupId(tab.id);
			if (addon.tabGroups.isGroupId(tabGroupId) && !groupIds.has(tabGroupId)) {
				await addon.tabGroups.recover(tabGroupId, window.id, tab.groupId);
				groupIds.add(tabGroupId);
			}
		}

		// make sure the active group is one of the window's groups
		const groups = await addon.tabGroups.query({windowId: window.id});
		if (groups.length == 0) continue;

		const activeGroupId = await addon.tabGroups.getActiveId(window.id);
		if (!groups.some(group => group.id == activeGroupId)) {
			const activeTab = window.tabs.find(tab => tab.active);
			const activeTabGroupId = activeTab ? await addon.tabs.getGroupId(activeTab.id) : undefined;

			if (groups.some(group => group.id == activeTabGroupId)) {
				await addon.tabGroups.setActiveId(window.id, activeTabGroupId);
			} else {
				groups.sort((a, b) => b.lastAccessed - a.lastAccessed);
				await addon.tabGroups.setActiveId(window.id, groups[0].id);
			}
		}
	}
}

// make sure each window has a group
async function setupWindows() {

	const windows = browser.windows.getAll({});

	for (const window of await windows) {
		await addon.tabGroups.windowReady(window.id);
		const groups = await addon.tabGroups.query({windowId: window.id});
		if (groups.length == 0) {
			await addon.tabGroups.create({windowId: window.id});
		}
	}
}

// put any tabs that do not have a group into the active group
async function salvageGrouplessTabs() {

	const windows = await browser.windows.getAll({populate: true});

	for (const window of windows) {
		const groups = await addon.tabGroups.query({windowId: window.id});

		for (const tab of window.tabs) {

			if (tab.pinned) {
				addon.tabs.setGroupId(tab.id, -1);
			} else {
				const tabGroupId = await addon.tabs.getGroupId(tab.id);

				if (tabGroupId != -1) {
					const tabGroupExists = groups.find((tabGroup) => { return tabGroup.id == tabGroupId; });
					if (!tabGroupExists) {
						const activeGroup = await addon.tabGroups.getActiveId(tab.windowId);
						addon.tabs.setGroupId(tab.id, activeGroup);
					}
				}
			}
		}
	}
}


async function init() {

	// tab groups
	await migrate(); // keep until everyone's on 0.9.4

	await addon.initialize();

	browser.commands.onCommand.addListener(handleCommands);

	// back up before anything is created or moved
	await backup.startupBackup();

	await recoverMissingGroups();
	await setupWindows();
	await salvageGrouplessTabs();

	// active group name in the window title (option)
	await windowTitle.initialize();

	// mirror groups to Firefox's native tab groups
	await native.start();

	// group count on the toolbar button
	await badge.start();

	// the overview in new tabs (option)
	await newTabView.initialize();

	// auto backup
	backup.start({atStartup: true});
	// ----


	// panorama view

	// new group menu entry
	browser.menus.create({
		id:       'newTabGroup',
		title:    browser.i18n.getMessage('newTabGroup'),
		contexts: ['browser_action']
	});

	// "Arrange groups" (#62): on the toolbar button and in the overview's own context menu
	browser.menus.create({
		id:       'arrangeGroups',
		title:    browser.i18n.getMessage('arrangeGroups'),
		contexts: ['browser_action']
	});
	browser.menus.create({
		id:                  'arrangeGroupsView',
		title:               browser.i18n.getMessage('arrangeGroups'),
		contexts:            ['page'],
		documentUrlPatterns: [core.getPanoramaViewURL()]
	});
	// order the groups (Next/Previous Tab Group, tab bar) by their position in the overview
	browser.menus.create({
		id:       'sortGroupsByPosition',
		title:    browser.i18n.getMessage('sortGroupsByPosition'),
		contexts: ['browser_action']
	});

	browser.menus.onClicked.addListener(async(info, tab) => {
		if (info.menuItemId == 'newTabGroup') {
			const group = await addon.tabGroups.create({populate: true}, (await browser.windows.getCurrent()).id);
		}
		if (info.menuItemId == 'arrangeGroups' || info.menuItemId == 'arrangeGroupsView') {
			const windowId = tab ? tab.windowId : (await browser.windows.getCurrent()).id;
			await addon.tabGroups.arrange(windowId);
		}
		if (info.menuItemId == 'sortGroupsByPosition') {
			const windowId = (tab && tab.windowId != undefined) ? tab.windowId : (await browser.windows.getCurrent()).id;
			await addon.tabGroups.sortByPosition(windowId);
		}
	});
	// ----

	// move tab to group menu
	/*browser.menus.create({
		id:       'moveTabToGroup',
		title:    browser.i18n.getMessage('moveTabToGroup'),
		contexts: ['tab']
	});

	let groupList = [];

	browser.menus.onShown.addListener(async(info, clickedTab) => {
		if (info.menuIds.includes('moveTabToGroup')) {
			let groups = await addon.tabGroups.query();

			groups = groups.sort((a, b) => a.title.localeCompare(b.title));

			groups.forEach((group, i) => {
				browser.menus.create({
					parentId: 'moveTabToGroup',
					id:       `group ${i}`,
					title:    group.title,
					onclick:  async() => {
						const tabs = await addon.tabs.query({highlighted: true});
						let tabIds = [];
						tabs.forEach((tab) => {
							tabIds.push(tab.id);
						});
						if (tabIds.length == 1 && tabIds[0] != clickedTab.id) tabIds[0] = clickedTab.id;
						if (!tabIds.includes(clickedTab.id)) tabIds.push(clickedTab.id);
						await addon.tabs.move(tabIds, {index: -1, windowId: group.windowId, groupId: group.id});
						browser.tabs.hide(tabIds);
					}
				});
				groupList.push(`group ${i}`);
			});

			browser.menus.refresh()
		}
	});

	browser.menus.onHidden.addListener(() => {
		groupList.forEach((groupId, i) => {
			browser.menus.remove(groupId);
		});
		groupList = [];
	});*/
	// ----

	// remove any panorama views there might be, we need a fresh connection to handle messages
	const extensionTabs = await browser.tabs.query({url: browser.runtime.getURL('panorama/view.html')});
	if (extensionTabs) {
		for (const tab of extensionTabs) {
			browser.tabs.remove(tab.id);
		}
	}
	// ----

	browser.browserAction.onClicked.addListener(core.toggleView);
}

init();
