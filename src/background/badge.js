'use strict';

// Toolbar button badge: the number of groups ("views") of the window, shown
// only when the window has more than one, so a window with hidden groups is
// not closed by accident. Optional (storage key "badge"), off by default.

import * as tabGroups from './addon.tabGroups.js';

const DELAY = 50;
const COLOR = '#5b5b66';

let enabled   = false;
let timer     = undefined;
let scheduled = new Set();
let all       = false;


export function isEnabled() {
	return enabled;
}

// text for a window with the given number of groups
export function textFor(count) {
	return count > 1 ? String(count) : '';
}

export async function start() {
	enabled = !!(await browser.storage.local.get('badge')).badge;

	browser.storage.onChanged.addListener((changes, area) => {
		if (area != 'local' || !changes.badge) return;
		const value = !!changes.badge.newValue;
		if (value == enabled) return;
		enabled = value;
		if (enabled) {
			schedule();
		} else {
			clear();
		}
	});

	browser.windows.onCreated.addListener(window => schedule(window.id));

	schedule();
}

export function schedule(windowId) {
	if (!enabled) return;

	if (windowId == undefined) {
		all = true;
	} else {
		scheduled.add(windowId);
	}
	clearTimeout(timer);
	timer = setTimeout(update, DELAY);
}

async function update() {
	if (!enabled) return;

	const windowIds = all ? (await browser.windows.getAll({})).map(window => window.id) : [...scheduled];
	all = false;
	scheduled = new Set();

	await browser.browserAction.setBadgeBackgroundColor({color: COLOR});

	for (const windowId of windowIds) {
		if (!tabGroups.isWindowReady(windowId)) continue; // scheduled again when its groups exist
		try {
			const groups = await tabGroups.query({windowId});
			if (!enabled) return;
			await browser.browserAction.setBadgeText({text: textFor(groups.length), windowId});
		} catch (error) {
			// window closed meanwhile
		}
	}
}

async function clear() {
	clearTimeout(timer);
	all = false;
	scheduled = new Set();

	for (const window of await browser.windows.getAll({})) {
		await browser.browserAction.setBadgeText({text: '', windowId: window.id}).catch(() => {});
	}
	await browser.browserAction.setBadgeText({text: ''});
}
