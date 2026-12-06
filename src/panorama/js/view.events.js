
'use strict';

import {html}  from './html.js'
import * as core from './view.js'
import {isRect} from '/common/arrange.js'


export async function groupCreated(group) {
	if (core.viewWindowId == group.windowId){

		const tabGroupNode = html.groups.create(group);

		// shown right away (its tabs may follow at once), where it covers no
		// other group, then moved to the place the background page gave it
		html.groups.resize(tabGroupNode, core.newGroupRect());
		html.groups.stack(tabGroupNode);

		document.getElementById('groups').appendChild(tabGroupNode);

		html.groups.fitTabs(tabGroupNode);

		const rect = await browser.sessions.getGroupValue(group.id, 'rect').catch(error => undefined);
		if (isRect(rect)) {
			html.groups.resize(tabGroupNode, rect);
		} else {
			browser.sessions.setGroupValue(group.id, 'rect', html.groups.rectOf(tabGroupNode)).catch(error => {});
		}
		html.groups.fitTabs(tabGroupNode);
	}
}


export function groupUpdated(group) {
	if (core.viewWindowId == group.windowId) {
		const groupNode = html.groups.get(group.id);
		if (groupNode) {
			html.groups.update(groupNode, group);
		}
	}
}


export async function groupRemoved(tabGroupId, removeInfo) {
	if (core.viewWindowId == removeInfo.windowId) {
		const groupNode = await html.groups.get(tabGroupId);
		if (groupNode) {
			groupNode.remove();
		}
	}
}


const creating = new Set();

export async function tabCreated(tab) {
	if (core.viewWindowId == tab.windowId) {

		// onCreated can arrive twice (native event + forwarded one), never make a second tile
		if (creating.has(tab.id)) return;
		creating.add(tab.id);

		try {
			const tabGroupNode = html.groups.get(tab.groupId);

			let tabNode = html.tabs.get(tab.id);
			if (!tabNode) {
				tabNode = html.tabs.create(tab);
				html.tabs.updateThumbnail(tabNode, tab.id);
			}
			html.tabs.update(tabNode, tab);

			if (tab.pinned) {
				document.getElementById('pinned').appendChild(tabNode);
			} else if (!await html.tabs.insert(tabNode, tab) && !tabNode.isConnected) {
				document.getElementById('groupless').appendChild(tabNode);
			}

			html.tabs.updateFavicon(tabNode, tab);
			html.groups.fitTabs(tabGroupNode);
		} finally {
			creating.delete(tab.id);
		}
	}
}

export async function tabRemoved(tabId, removeInfo) {
	if (core.viewWindowId == removeInfo.windowId && core.viewTabId != tabId){
		for (const tabNode of document.querySelectorAll(`.tab[data-id="${tabId}"]`)) {
			tabNode.remove();
		}

		html.tabs.setActive();
		html.groups.fitTabs();
	}
}

export async function tabUpdated(tabId, changeInfo, tab) {

	const tabNode = html.tabs.get(tabId);
	if (!tabNode) return;

	if (core.viewWindowId == tab.windowId){
		html.tabs.update(tabNode, tab);
	}

	// moved to another group from the tab strip
	if (changeInfo.groupId != undefined && changeInfo.pinned == undefined) {
		if (core.viewWindowId == tab.windowId && html.groups.get(tab.groupId)) {
			await html.tabs.insert(tabNode, tab);
			html.groups.fitTabs();
		}
		return;
	}

	if (changeInfo.pinned != undefined) {
		if (changeInfo.pinned) {
			document.getElementById('pinned').appendChild(tabNode);
			html.groups.fitTabs();
			html.tabs.setActive();
		} else {
			await html.tabs.insert(tabNode, tab);
			html.groups.fitTabs();
		}
	} else {
		html.tabs.updateFavicon(tabNode, tab);
	}
}

export async function tabActivated(activeInfo) {
	html.tabs.setActive();
}

export async function tabMoved(tabId, moveInfo) {
	if (core.viewWindowId == moveInfo.windowId) {

		const tab = await browser.tabs.get(tabId).catch(() => null);

		const tabNode = html.tabs.get(tabId);

		if (!tab || !tabNode) return;

		await html.tabs.insert(tabNode, tab);

		html.groups.fitTabs();
	}
}

export async function tabAttached(tabId, attachInfo) {
	if (core.viewWindowId == attachInfo.newWindowId) {
		const tab = await browser.tabs.get(tabId).catch(() => null);
		if (!tab) return;
		await tabCreated(tab);
		core.captureThumbnail(tab.id);
	}
}

export function tabDetached(tabId, detachInfo) {
	if (core.viewWindowId == detachInfo.oldWindowId) {
		tabRemoved(tabId, {windowId: detachInfo.oldWindowId});
	}
}
