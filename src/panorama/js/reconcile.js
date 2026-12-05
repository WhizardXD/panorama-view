
'use strict';

// Pure helper (no DOM access) so it can be unit tested in Node.
//
// nodeGroups: {tabId: location} for every tile currently in the overview, where
//             location is 'pinned', 'groupless' or a group id (as string).
// tabs:       result of browser.tabs.query for the window.
// groupIds:   ids (strings) of the groups that have a node in the overview.
//
// Returns the tile ids to remove, the tabs that need a new tile and the tabs
// whose tile sits in the wrong place.

export function locate(tab, groupIds) {
	if (tab.pinned) return 'pinned';
	return groupIds.has(String(tab.groupId)) ? String(tab.groupId) : 'groupless';
}

export function reconcile({nodeGroups}, tabs, groupIds = new Set()) {
	const known  = new Set(tabs.map((tab) => String(tab.id)));
	const remove = [];
	const add    = [];
	const move   = [];

	for (const id of Object.keys(nodeGroups)) {
		if (!known.has(id)) remove.push(Number(id));
	}

	for (const tab of tabs) {
		const current = nodeGroups[tab.id];
		if (current === undefined) {
			add.push(tab);
		} else if (current !== locate(tab, groupIds)) {
			move.push(tab);
		}
	}

	return {remove, add, move};
}
