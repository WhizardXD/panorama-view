
'use strict';

import {addon} from './addon.js';
import {originalOf, placeholderTarget, placeholderUrl} from '/common/placeholder.js';
import {isRect, placeMissing} from '/common/arrange.js';


export async function create(appId) {

	let makeTabData = (tab) => {
		const original = originalOf(tab); // never store a placeholder
		return {
			url:           original.url,
			title:         original.title,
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

		// groups never shown in the overview have no rect yet: give them one
		// that doesn't cover the others
		let rects = await Promise.all(groups.map(group => addon.tabGroups.getGroupValue(group.id, 'rect', browser.runtime.id).catch(error => undefined)));
		rects = placeMissing(rects);

		for (const [i, group] of groups.entries()) {

			const rect = rects[i];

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


// ---- restore helpers ----

// URLs Firefox refuses to open from an extension (tabs.create rejects them)
const BLOCKED_SCHEMES = ['about:', 'chrome:', 'file:', 'view-source:', 'data:', 'javascript:', 'resource:', 'jar:', 'blob:'];

// returns a URL that can be restored, or undefined if the tab can't be opened
export function restorableUrl(url) {

	if (typeof url != 'string') return undefined;

	url = url.trim();

	// reader mode: restore the original page
	if (url.startsWith('about:reader?')) {
		try {
			url = new URL(url.replace('about:reader?', 'https://reader.invalid/?')).searchParams.get('url') || '';
		} catch (e) {
			return undefined;
		}
	}

	const lower = url.toLowerCase();
	if (!/^[a-z][a-z0-9+.-]*:/.test(lower)) return undefined;
	if (BLOCKED_SCHEMES.some(scheme => lower.startsWith(scheme))) return undefined;

	return url;
}

// only http(s) and ftp pages can be created discarded with a title
const canDiscard = (url) => /^(https?|ftp):/i.test(url);

async function containerExists(cookieStoreId) {

	if (!cookieStoreId || cookieStoreId == 'firefox-default') return false;

	try {
		return !!(await browser.contextualIdentities.get(cookieStoreId));
	} catch (e) {
		return false; // container was deleted (or containers are disabled)
	}
}

// creates a single tab, never throws; returns the tab or undefined
// index: position in the window; tabs are created one after another and Firefox may
// otherwise insert them next to the active tab (reversing the order)
async function restoreTab(_tab, windowId, tabGroupId, containers, index) {

	if (!_tab || typeof _tab != 'object') return undefined; // a broken entry skips only itself

	let url = restorableUrl(_tab.url);

	if (!url) {
		// file:, about: etc. can't be opened by add-ons: show the address on a page instead (#121)
		const target = placeholderTarget(_tab.url);
		if (!target) {
			console.log('Panorama View: skipped tab that can not be restored', _tab.url);
			return undefined;
		}
		url = placeholderUrl(browser.runtime.getURL('/'), target, _tab.title);
	}

	const pinned = tabGroupId == -1;

	let info = {
		url:      url,
		active:   false,
		pinned:   pinned,
		windowId: windowId,
		index:    index
	};

	if (_tab.cookieStoreId && _tab.cookieStoreId != 'firefox-default') {
		if (!containers.has(_tab.cookieStoreId)) {
			containers.set(_tab.cookieStoreId, await containerExists(_tab.cookieStoreId));
		}
		if (containers.get(_tab.cookieStoreId)) {
			info.cookieStoreId = _tab.cookieStoreId;
		}
	}

	let tab;

	if (canDiscard(url)) {
		try {
			tab = await browser.tabs.create(Object.assign({discarded: true, title: _tab.title || undefined}, info));
		} catch (err) {
			console.log(err);
		}
	}

	if (!tab) {
		try {
			tab = await browser.tabs.create(info);
		} catch (err) {
			console.log(err);
			return undefined;
		}
	}

	try {
		await addon.tabs.setGroupId(tab.id, tabGroupId);

		if (pinned && !tab.pinned) {
			await browser.tabs.update(tab.id, {pinned: true}); // it gets unpinned somehow
		}
	} catch (err) {
		console.log(err);
	}

	return tab;
}

export async function open(backup) {

	if (!backup || !backup.file || backup.file.type != 'panoramaView') return 'Unknown backup type';
	if (backup.file.version != 2)                                      return 'Unknown backup version';
	if (!Array.isArray(backup.windows))                                return 'Unknown backup type';

	opening = true;

	const containers = new Map();

	try {
		for (const _window of backup.windows) {
			try {
				const window = await browser.windows.create({});
				const firstTabId = window.tabs[0].id;

				// next position, after the new window's blank tab (removed at the end, which activates the first
				// restored tab); only advances when a tab was really created
				let index = 1;

				for (const tab of (_window.pinnedTabs || [])) {
					if (await restoreTab(tab, window.id, -1, containers, index)) index++;
				}

				let z = 0;
				for (const _tabGroup of (_window.tabGroups || [])) {
					if (!_tabGroup || typeof _tabGroup != 'object') continue; // broken entry
					// without a (valid) rect, the group is put where it covers no other group
					const tabGroup = await addon.tabGroups.create({
						windowId:     window.id,
						title:        _tabGroup.title,
						color:        _tabGroup.color,
						rect:         isRect(_tabGroup.rect) ? _tabGroup.rect : undefined,
						lastAccessed: z
					});

					z++;

					for (const tab of (_tabGroup.tabs || [])) {
						if (await restoreTab(tab, window.id, tabGroup.id, containers, index)) index++;
					}
				}

				await browser.tabs.remove(firstTabId).catch((err) => console.log(err));
			} catch (err) {
				console.log(err); // carry on with the next window
			}
		}
	} finally {
		opening = false;
	}
}


// auto backup
const DEFAULT_INTERVAL = 30; // minutes

let autoBackupInterval;

// atStartup: startupBackup() has already run, before any group was created or tab was moved.
// A backup taken now would record the state after startup's changes, so wait for the timer.
export async function start({atStartup = false} = {}) {
	const interval = Number(await getInterval());
	stop();
	if (interval > 0) {
		autoBackupInterval = window.setInterval(autoBackup, interval * 60000);

		// the interval got shorter: back up now if the last backup is older than the new interval
		if (!atStartup && await isOverdue(interval)) autoBackup();
	}
}

// true if the newest backup is older than the interval (minutes)
export async function isOverdue(interval, now = Date.now()) {
	const backups = await getBackups();
	return backups.length == 0 || backups[0].time + interval * 60000 <= now;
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

