'use strict';

// Optionally shows the name of a window's active group in the window title
// (titlePreface), controlled by the "windowTitle" option.

import * as tabGroups from './addon.tabGroups.js';

let enabled   = false;
let scheduled = new Set();


export function prefaceFor(title) {
	return title ? title + ' - ' : '';
}

async function updateWindow(windowId) {
	try {
		let preface = '';

		if (enabled) {
			if (!tabGroups.isWindowReady(windowId)) return;

			const activeId = await tabGroups.getActiveId(windowId);
			const group = activeId == undefined ? undefined : await tabGroups.get(activeId);
			preface = prefaceFor(group ? group.title : '');
		}

		await browser.windows.update(windowId, {titlePreface: preface});
	} catch (error) {
		// the window may be gone
	}
}

// update one window (or, without an ID, all normal windows) soon, merging repeated calls
export function schedule(windowId) {
	if (!enabled && windowId != undefined) return;

	const wasEmpty = scheduled.size == 0;
	scheduled.add(windowId);
	if (!wasEmpty) return;

	setTimeout(async() => {
		const ids = scheduled;
		scheduled = new Set();

		let windowIds = [...ids];
		if (ids.has(undefined)) {
			windowIds = (await browser.windows.getAll({windowTypes: ['normal']})).map(window => window.id);
		}
		for (const id of windowIds) {
			await updateWindow(id);
		}
	}, 0);
}

export async function initialize() {

	enabled = !!(await browser.storage.local.get('windowTitle')).windowTitle;

	browser.storage.onChanged.addListener((changes, area) => {
		if (area != 'local' || !changes.hasOwnProperty('windowTitle')) return;

		enabled = !!changes.windowTitle.newValue;
		schedule();
	});

	// new or restored windows: wait for their groups
	browser.windows.onCreated.addListener(async(window) => {
		if (!enabled) return;
		await tabGroups.windowReady(window.id);
		schedule(window.id);
	});

	if (enabled) schedule();
}
