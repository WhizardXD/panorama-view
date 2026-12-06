
'use strict';

import * as html    from '/common/html.js'
import * as plurals from '/common/plurals.js'
import * as theme   from '/common/theme.js'

import * as backup  from './options.backup.js'


// commands
async function getCommands() {

	let commands = await browser.commands.getAll();
	let fragment = document.createDocumentFragment();

	for (let command of commands) {

		let platformInfo = await browser.runtime.getPlatformInfo();
		let shortcut = command.shortcut || 'Not set';

		if (platformInfo.os == 'mac') {
			shortcut = shortcut.replace('Ctrl', 'Command');
			shortcut = shortcut.replace('MacCtrl', 'Ctrl');
			shortcut = shortcut.replace('Alt', 'Option');
		}

		shortcut = shortcut.replaceAll('+', ' + ');

		let span  = html.newElement('span', {content: shortcut});
		let label = html.newElement('label', {content: command.description});

		let commandNode = html.newElement('div', {}, [label, span]);
		fragment.appendChild(commandNode);
	}

	document.getElementById('keyboardShortcuts').appendChild(fragment);
}
// ----


// statistics
function formatByteSize(bytes) {
	if      (bytes < 1024)       return (bytes)                         + ' bytes';
	else if (bytes < 1048576)    return (bytes / 1024).toFixed(2)       + ' KiB';
	else if (bytes < 1073741824) return (bytes / 1048576).toFixed(2)    + ' MiB';
	else                         return (bytes / 1073741824).toFixed(2) + ' GiB';
};

async function getStatistics() {

	const tabs = await browser.tabs.query({});

	let totalSize = 0;
	let numActiveTabs = 0;

	for (const tab of tabs) {
		const thumbnail = await browser.sessions.getTabValue(tab.id, 'thumbnail');

		if (thumbnail)      totalSize += thumbnail.length;
		if (!tab.discarded) numActiveTabs++;
	}

	document.getElementById('numberOfTabs').textContent = plurals.parse(browser.i18n.getMessage('optionNumberOfTabsValue', [tabs.length, numActiveTabs]));
	document.getElementById('thumbnailCacheSize').textContent = formatByteSize(totalSize);
}
// ----


document.addEventListener('DOMContentLoaded', async() => {

	document.querySelectorAll("[data-i18n-message-name]").forEach(element => {
		element.textContent = browser.i18n.getMessage(element.dataset.i18nMessageName);
	});

	getCommands();
	getStatistics();

	const storage = await browser.storage.local.get();

	// theme override select
	const themeSelect = document.getElementById('themeSelect');

	if (storage.hasOwnProperty('themeOverride')) {
		themeSelect.value = storage.themeOverride;
	}

	theme.set(storage.themeOverride);

	browser.theme.onUpdated.addListener(({newTheme, windowId}) => {
		theme.set(storage.themeOverride, newTheme);
	});

	themeSelect.addEventListener('input', async(e) => {

		storage.themeOverride = false;

		switch(e.target.value) {
			case 'custom': {
				storage.themeOverride = 'custom';
				await browser.storage.local.set({themeOverride: storage.themeOverride});
				break;
			}
			case 'light': {
				storage.themeOverride = 'light';
				await browser.storage.local.set({themeOverride: storage.themeOverride});
				break;
			}
			case 'dark': {
				storage.themeOverride = 'dark';
				await browser.storage.local.set({themeOverride: storage.themeOverride});
				break;
			}
			default: {
				await browser.storage.local.remove('themeOverride');
				break;
			}
		}
		browser.runtime.sendMessage({event: 'addon.options.onUpdated', data: {themeOverride: storage.themeOverride}});
		theme.set(storage.themeOverride);
	});
	// ----

	// list view
	const listView = document.getElementById('listView');

	if (storage.hasOwnProperty('listView')) {
		listView.checked = storage.listView;
	}

	listView.addEventListener('change', async(e) => {
		await browser.storage.local.set({listView: e.target.checked});
		browser.runtime.sendMessage({event: 'addon.options.onUpdated', data: {listView: e.target.checked}});
	});
	// ----

	// size of text, tiles and buttons in the overview
	const viewScale = document.getElementById('viewScale');

	if (storage.hasOwnProperty('viewScale')) {
		viewScale.value = storage.viewScale;
	}
	if (viewScale.selectedIndex < 0) {
		viewScale.value = '100';
	}

	viewScale.addEventListener('change', async(e) => {
		const value = parseInt(e.target.value);
		if (value == 100) {
			await browser.storage.local.remove('viewScale');
		} else {
			await browser.storage.local.set({viewScale: value});
		}
		browser.runtime.sendMessage({event: 'addon.options.onUpdated', data: {viewScale: value}});
	});
	// ----

	// active group name in the window title (handled by the background page)
	const windowTitle = document.getElementById('windowTitle');

	windowTitle.checked = !!storage.windowTitle;

	windowTitle.addEventListener('change', async(e) => {
		await browser.storage.local.set({windowTitle: e.target.checked});
	});
	// ----

	// group count badge on the toolbar button
	const badge = document.getElementById('badge');

	badge.checked = storage.badge === true;

	badge.addEventListener('change', async(e) => {
		await browser.storage.local.set({badge: e.target.checked});
	});
	// ----

	// the overview in new tabs (handled by the background page)
	const newTabView = document.getElementById('newTabView');

	newTabView.checked = storage.newTabView === true;

	newTabView.addEventListener('change', async(e) => {
		await browser.storage.local.set({newTabView: e.target.checked});
	});
	// ----

	// custom css
	const customCSS = document.getElementById('customCSS');

	customCSS.value = storage.customCSS || '';

	customCSS.addEventListener('change', async(e) => {
		await browser.storage.local.set({customCSS: e.target.value});
		browser.runtime.sendMessage({event: 'addon.options.onUpdated', data: {customCSS: e.target.value}});
	});
	// ----

	// hide new tab tiles
	const hideNewTabTiles = document.getElementById('hideNewTabTiles');

	hideNewTabTiles.checked = storage.hideNewTabTiles === true;

	hideNewTabTiles.addEventListener('change', async(e) => {
		await browser.storage.local.set({hideNewTabTiles: e.target.checked});
		browser.runtime.sendMessage({event: 'addon.options.onUpdated', data: {hideNewTabTiles: e.target.checked}});
	});

	const clickToActivate = document.getElementById('clickToActivate');

	clickToActivate.checked = storage.clickToActivate === true;

	clickToActivate.addEventListener('change', async(e) => {
		await browser.storage.local.set({clickToActivate: e.target.checked});
		browser.runtime.sendMessage({event: 'addon.options.onUpdated', data: {clickToActivate: e.target.checked}});
	});
	// ----

	// arranging groups (handled by the background page)
	for (const key of ['autoArrangeGroups', 'arrangeByTabCount']) {
		const checkbox = document.getElementById(key);

		checkbox.checked = storage[key] === true;

		checkbox.addEventListener('change', async(e) => {
			await browser.storage.local.set({[key]: e.target.checked});
		});
	}
	// ----

	// group numbers and order buttons in the overview
	const groupNumbers = document.getElementById('groupNumbers');

	groupNumbers.checked = storage.groupNumbers === true;

	groupNumbers.addEventListener('change', async(e) => {
		await browser.storage.local.set({groupNumbers: e.target.checked});
		browser.runtime.sendMessage({event: 'addon.options.onUpdated', data: {groupNumbers: e.target.checked}});
	});
	// ----

	// tab bar mode (needs Firefox's native tab groups)
	const tabBarMode = document.getElementById('tabBarMode');

	tabBarMode.value = storage.tabBarMode || 'hide';

	if (!browser.tabGroups || typeof browser.tabs.group != 'function') {
		tabBarMode.value    = 'hide';
		tabBarMode.disabled = true;
		tabBarMode.title    = browser.i18n.getMessage('optionTabBarModeUnavailable');
	}

	tabBarMode.addEventListener('change', async(e) => {
		await browser.storage.local.set({tabBarMode: e.target.value});
	});
	// ----

	backup.createUI();

	browser.tabs.onUpdated.addListener(getStatistics);
});
