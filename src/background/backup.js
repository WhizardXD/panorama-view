
'use strict';

import {addon} from './addon.js';


export async function create(appId) {

	let makeTabData = (tab) => {
		return {
			url:           tab.url,
			title:         tab.title,
			cookieStoreId: tab.cookieStoreId
		};
	};

	let backup = {
		file: {
			type: 'panoramaView',
			version: 2
		},
		windows: []
	};

	const windows = await browser.windows.getAll({populate: true});

	for (const window of windows) {

		const groups = await browser.sessions.getWindowValue(window.id, 'groups');
		if (!groups) continue;

		groups.sort((a, b) => {
			return a.lastAccessed - b.lastAccessed;
		});

		let pinnedTabs = [];
		let tabGroups  = [];

		for (let tab of window.tabs) {
			tab.groupId = await browser.sessions.getTabValue(tab.id, 'groupId');

			if (tab.pinned) {
				pinnedTabs.push(makeTabData(tab));
			}
		}

		for (const group of groups) {

			let rect = await addon.tabGroups.getGroupValue(group.id, 'rect', browser.runtime.id).catch(error => undefined);
			if (!rect) rect = {x: 0, y: 0, w: 0.5, h: 0.5};

			let tabGroup = {
				title: group.title,
				color: group.color,
				rect:  {x: rect.x, y: rect.y, w: rect.w, h: rect.h},
				tabs:  []
			}

			for (const tab of window.tabs) {
				if (tab.groupId == group.id) {
					tabGroup.tabs.push(makeTabData(tab));
				}
			}

			tabGroups.push(tabGroup);
		}

		backup.windows.push({
			pinnedTabs: pinnedTabs,
			tabGroups:  tabGroups
		});
	}

	return backup;
}


export let opening = false;

export async function open(backup) {

	const createTab = async(_tab, windowId, tabGroupId) => {

		let tabFailed = false;

		const tab = await browser.tabs.create({
			url:           _tab.url,
			title:         _tab.title,
			active:        false,
			discarded:     true,
			windowId:      windowId,
			cookieStoreId: _tab.cookieStoreId
		}).catch((err) => {
			console.log(err);
			tabFailed = true;
		});

		if (tabFailed) return;

		await addon.tabs.setGroupId(tab.id, tabGroupId);

		if (tabGroupId == -1) {
			await browser.tabs.update({pinned: true}); // it gets unpinned somehow
		}
	};

	if (backup.file.type != 'panoramaView') return 'Unknown backup type';
	if (backup.file.version != 2)           return 'Unknown backup version';

	opening = true;

	for (const _window of backup.windows) {

		const window = await browser.windows.create({});
		const firstTabId = window.tabs[0].id;

		for (const tab of _window.pinnedTabs) {
			await createTab(tab, window.id, -1);
		}

		let z = 0;
		for (const _tabGroup of _window.tabGroups) {
			const tabGroup = await addon.tabGroups.create({
				windowId:     window.id,
				title:        _tabGroup.title,
				color:        _tabGroup.color,
				lastAccessed: z
			});
			await addon.tabGroups.setGroupValue(tabGroup.id, 'rect', _tabGroup.rect, browser.runtime.id);

			z++;

			for (const tab of _tabGroup.tabs) {
				await createTab(tab, window.id, tabGroup.id);
			}
		}

		browser.tabs.remove(firstTabId);
	}

	opening = false;
}


// auto backup
const DEFAULT_INTERVAL = 30; // minutes

let autoBackupInterval;

export async function start() {
	const interval = await getInterval();
	if (interval > 0) {
		autoBackupInterval = window.setInterval(autoBackup, interval * 60000);
	}
}

export function stop() {
	window.clearInterval(autoBackupInterval);
}

export async function setInterval(interval) {
	stop();
	await browser.storage.local.set({autoBackupInterval: interval});
	start();
}

export async function getInterval() {
	const storage = await browser.storage.local.get('autoBackupInterval');
	if (!storage.hasOwnProperty('autoBackupInterval')) return DEFAULT_INTERVAL; // never set
	return Number(storage.autoBackupInterval) || 0; // 0 = never
}

export async function getBackups() {
	return (await browser.storage.local.get('autoBackup')).autoBackup || [];
}

export async function setMaxBackups(count) {
	count = Math.max(1, Math.min(20, parseInt(count, 10) || 3));
	await browser.storage.local.set({autoBackupMaxCount: count});

	let storage = await browser.storage.local.get('autoBackup');
	if (storage.autoBackup && storage.autoBackup.length > count) {
		storage.autoBackup.length = count;
		await browser.storage.local.set(storage);
	}
}

export async function getMaxBackups() {
	return (await browser.storage.local.get('autoBackupMaxCount')).autoBackupMaxCount || 3;
}

function countTabs(data) {
	let count = 0;
	for (const window of (data && data.windows) || []) {
		count += (window.pinnedTabs || []).length;
		for (const tabGroup of window.tabGroups || []) {
			count += (tabGroup.tabs || []).length;
		}
	}
	return count;
}

export async function saveAutoBackup(data) {

	let storage = await browser.storage.local.get('autoBackup');

	if (!storage.autoBackup) {
		storage.autoBackup = [];
	}

	const latest = storage.autoBackup[0];

	// an empty backup (e.g. group data that couldn't be read) must not push good ones out
	if (countTabs(data) == 0 && latest && countTabs(latest.data) > 0) return false;

	// nothing changed since the last backup, keep the older ones
	if (latest && JSON.stringify(latest.data) == JSON.stringify(data)) return false;

	storage.autoBackup.unshift({
		time: Date.now(),
		data: data
	});

	const maxBackups = await getMaxBackups();
	while (storage.autoBackup.length > maxBackups) {
		storage.autoBackup.pop();
	}

	await browser.storage.local.set(storage);
	return true;
}

async function autoBackup() {
	await saveAutoBackup(await create());
}

// one backup at startup, taken before any group is created or tab is moved
export async function startupBackup() {
	try {
		if (await getInterval() <= 0) return; // the user turned automatic backups off

		const data = await create();
		if (countTabs(data) > 0) {
			await saveAutoBackup(data);
		}
	} catch (error) {
		console.error('Panorama View: startup backup failed', error);
	}
}

