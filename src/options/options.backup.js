
'use strict';

import * as html    from '/common/html.js'
import * as plurals from '/common/plurals.js'
import {isRect}     from '/common/arrange.js'


function getDateString(date) {

	date.setMinutes(date.getMinutes() - date.getTimezoneOffset()); // time-zone fix

	let dateString = date.toISOString();
	    dateString = dateString.replaceAll('-', '');
	    dateString = dateString.replaceAll('T', '-');
	    dateString = dateString.replaceAll(':', '');
	    dateString = dateString.replace(/\..*/, '');

	return dateString;
}


// backup
async function saveBackup() {

	let dataUrl;

	try {
		const backup = await browser.runtime.sendMessage({
			action: 'addon.backup.create'
		});

		const blob = new Blob([JSON.stringify(backup, null, '\t')], {type : 'application/json'});
		dataUrl    = window.URL.createObjectURL(blob);

		const filename = 'panorama-view-backup-' + getDateString(new Date()) + '.json';

		const id = await browser.downloads.download({
			url: dataUrl,
			filename: filename,
			conflictAction: 'uniquify',
			saveAs: true
		});

		// keep the blob until the download is finished (or failed)
		const onChanged = (delta) => {
			if (delta.id == id && delta.state && delta.state.current != 'in_progress') {
				window.URL.revokeObjectURL(dataUrl);
				browser.downloads.onChanged.removeListener(onChanged);
			}
		};
		browser.downloads.onChanged.addListener(onChanged);

	} catch (error) {
		if (dataUrl) window.URL.revokeObjectURL(dataUrl);

		// the user closing the "Save As" dialog is not an error
		if (error && /cancel/i.test(error.message || '')) return;

		console.error(error);
		alert(error && error.message ? error.message : String(error));
	}
}

let autoBackups = [];

async function openBackup(backup) {
	try {
		const error = await browser.runtime.sendMessage({
			action: 'addon.backup.open',
			data: backup
		});
		if (typeof error == 'string') alert(error);
	} catch (error) {
		console.error(error);
		alert(error && error.message ? error.message : String(error));
	}
}

async function loadBackup() {

	const selectBackup = document.getElementById('selectBackup');

	if (selectBackup.value == 'false') {
		return;
	} else if (selectBackup.value == 'file') {

		const file = document.getElementById('backupFileInput').files[0];

		if (!file) return;

		// some systems report an empty type for .json files
		if (file.type != 'application/json' && !/\.json$/i.test(file.name)) {
			alert(browser.i18n.getMessage('optionLoadError'));
			return;
		}

		const reader = new FileReader();

		reader.onload = (json) => {
			let backup;
			try {
				backup = JSON.parse(json.target.result);
			} catch (e) {
				alert(browser.i18n.getMessage('optionLoadError'));
				return;
			}

			if ((backup.version && backup.version[0] == 'tabGroups' || backup.version && backup.version[0] == 'sessionrestore') && backup.version[1] == 1) {
				// convert from old tab groups backup to version 1 (legacy)
				backup = convertTG(backup);
			}

			if (backup.file && backup.file.type == 'panoramaView' && backup.file.version == 1) {
				// convert from panormama view backup version 1
				backup = convertV1(backup);
			}

			openBackup(backup);
		};

		reader.readAsText(file);

	} else {

		const i = Number(selectBackup.value);

		if (i < 0 || i >= autoBackups.length) {
			return;
		}

		openBackup(autoBackups[i].data);
	}
}

export function convertV1(data) {

	let makeTabData = (tab) => {
		return {
			url:           tab.url,
			title:         tab.title,
			cookieStoreId: 'firefox-default'
		};
	};

	let backup = {
		file: {
			type: 'panoramaView',
			version: 2
		},
		windows: []
	};

	for (const window of data.windows) {

		let pinnedTabs = [];
		let tabGroups  = [];

		for (let tab of window.tabs) {
			if (tab.pinned) {
				pinnedTabs.push(makeTabData(tab));
			}
		}

		for (const group of window.groups) {

			let tabGroup = {
				title: group.name,
				// without a rect, the group is placed where it covers no other group
				rect:  isRect(group.rect) ? {x: group.rect.x, y: group.rect.y, w: group.rect.w, h: group.rect.h} : undefined,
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

export function convertTG(tgData) {
	var data = {
		file: {
			type: 'panoramaView',
			version: 1
		},
		windows: []
	};

	for(var wi in tgData.windows) {

		const tabviewGroup = JSON.parse(tgData.windows[wi].extData['tabview-group']);
		const tabviewGroups = JSON.parse(tgData.windows[wi].extData['tabview-groups']);

		data.windows[wi] = {groups: [], tabs: [], activeGroup: tabviewGroups.activeGroupId, groupIndex: tabviewGroups.nextID};

		for(const gkey in tabviewGroup) {
			data.windows[wi].groups.push({
				id: tabviewGroup[gkey].id,
				name: tabviewGroup[gkey].title,
				rect: undefined, // placed when restored
			});
		}

		for(const ti in tgData.windows[wi].tabs) {

			var tab = tgData.windows[wi].tabs[ti];

			data.windows[wi].tabs.push({
				url: tab.entries[0].url,
				title: tab.entries[0].title,
				groupId: JSON.parse(tab.extData['tabview-tab']).groupID,
				index: Number(ti),
				pinned: false,
			});
		}
	}

	return data;
}


function fillBackupSelection(autoBackups) {

	const elements = document.getElementById('selectBackup').querySelectorAll('.auto');

	for (const element of elements) {
		element.remove();
	}

	for (let i in autoBackups) {
		const time = new Date(autoBackups[i].time);
		selectBackup.appendChild(html.newElement('option', {content: `${browser.i18n.getMessage('optionAutoBackup')} ${time.toLocaleString()}`, value: i, class: 'auto'}));
	}
}


// recently closed windows (kept by the background page)
function fillClosedWindows(closedWindows) {

	const list = document.getElementById('closedWindows');

	while (list.firstChild) {
		list.firstChild.remove();
	}

	if (closedWindows.length == 0) {
		list.appendChild(html.newElement('p', {content: browser.i18n.getMessage('optionClosedWindowsNone')}));
		return;
	}

	for (const closedWindow of closedWindows) {
		const time   = new Date(closedWindow.time).toLocaleString();
		const text   = plurals.parse(browser.i18n.getMessage('optionClosedWindowsValue', [time, closedWindow.title, closedWindow.groupCount, closedWindow.tabCount]));
		const button = html.newElement('button', {content: browser.i18n.getMessage('optionClosedWindowsRestore')});

		button.addEventListener('click', async() => {
			button.disabled = true;
			const error = await browser.runtime.sendMessage({
				action: 'addon.backup.restoreClosedWindow',
				id: closedWindow.id
			}).catch(error => error.message);
			if (error) {
				button.disabled = false;
				console.error('Panorama View: restoring a closed window failed', error);
			}
		});

		list.appendChild(html.newElement('div', {}, [html.newElement('span', {content: text, title: text}), button]));
	}
}


export async function createUI() {

	document.getElementById('saveBackup').addEventListener('click', saveBackup);

	// load backup list
	document.getElementById('loadBackup').addEventListener('click', loadBackup);

	const backupFileInput = document.getElementById('backupFileInput');
	const selectBackup    = document.getElementById('selectBackup');

	autoBackups = await browser.runtime.sendMessage({
		action: 'addon.backup.getBackups'
	});
	fillBackupSelection(autoBackups);

	backupFileInput.addEventListener('change', (e) => {
		const filename = e.target.value.split(/(\\|\/)/g).pop();
		const file = html.newElement('option', {content: filename, value: 'file'});
		selectBackup.appendChild(file);
		selectBackup.value = 'file';
	});

	selectBackup.addEventListener('input', (e) => {
		if (e.target.value == 'browse') {
			backupFileInput.click();
		}
	});

	selectBackup.addEventListener('change', async(e) => {
		const file = e.target.querySelector('[value="file"]')
		if (file) file.remove();
		backupFileInput.value = null;
	}, false);
	// ----

	// Auto-Backup
	const autoBackup         = document.getElementById('autoBackup');
	const autoBackupInterval = document.getElementById('autoBackupInterval');

	autoBackup.value = await browser.runtime.sendMessage({
		action: 'addon.backup.getInterval'
	});

	const formatTime = (value) => {
		const hours   = Math.floor(value / 60);
		const minutes = value % 60;
		if (hours == 0 && minutes == 0) {
			return browser.i18n.getMessage('optionAutomaticBackupIntervalNever');
		} else {
			return plurals.parse(browser.i18n.getMessage('optionAutomaticBackupIntervalValue', [hours, minutes]));
		}
	}

	autoBackupInterval.textContent = formatTime(autoBackup.value);

	autoBackup.addEventListener('input', function() {
		autoBackupInterval.textContent = formatTime(autoBackup.value);
		browser.runtime.sendMessage({
			action: 'addon.backup.setInterval',
			interval: autoBackup.value
		});
	});
	// ----

	// Recently closed windows
	fillClosedWindows((await browser.storage.local.get('closedWindows')).closedWindows || []);

	browser.storage.onChanged.addListener((changes, area) => {
		if (area == 'local' && changes.hasOwnProperty('closedWindows')) {
			fillClosedWindows(changes.closedWindows.newValue || []);
		}
	});
	// ----

	// Max Backups
	const maxBackupsInput = document.getElementById('maxBackups');

	maxBackupsInput.value = await browser.runtime.sendMessage({
		action: 'addon.backup.getMaxBackups'
	});

	maxBackupsInput.addEventListener('change', async function() {
		let value = Math.max(1, Math.min(20, parseInt(this.value, 10) || 3));
		this.value = value;
		await browser.runtime.sendMessage({
			action: 'addon.backup.setMaxBackups',
			count: value
		});

		autoBackups = await browser.runtime.sendMessage({
			action: 'addon.backup.getBackups'
		});
		fillBackupSelection(autoBackups);
	});
	// ----
}
