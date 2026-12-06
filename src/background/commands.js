
'use strict';

import {addon} from './addon.js';
import * as core from './core.js';
import * as groupOrder from './groupOrder.js';

export async function handleCommands(command) {
	switch (command) {
		case 'toggle_panorama_view': {
			core.toggleView();
			break;
		}

		case 'new_tab_group': {
			const group = await addon.tabGroups.create({populate: true}, (await browser.windows.getCurrent()).id);
			break;
		}
		case 'next_group':
		case 'previous_group': {
			// follows the window's group order (see groupOrder.js), wrapping around
			const windowId = (await browser.windows.getCurrent()).id;
			const groups = await addon.tabGroups.query({windowId: windowId});
			if (groups.length == 0) break;

			const activeGroup = await browser.sessions.getWindowValue(windowId, 'activeGroup');
			const newGroup = groupOrder.adjacent(groups.map(group => group.id), activeGroup, (command == 'next_group') ? 1 : -1);

			await browser.sessions.setWindowValue(windowId, 'activeGroup', newGroup);

			await core.toggleVisibleTabs(windowId, newGroup, true);

			break;
		}
		case 'move_group_earlier':
		case 'move_group_later': {
			// moves the active group in the group order (no default shortcut)
			const windowId = (await browser.windows.getCurrent()).id;
			const activeGroup = await browser.sessions.getWindowValue(windowId, 'activeGroup');
			if (!addon.tabGroups.isGroupId(activeGroup)) break;

			await addon.tabGroups.moveBy(activeGroup, (command == 'move_group_earlier') ? -1 : 1).catch(error => console.error(error));
			break;
		}
		default:
			console.log('Unknown command');
	}
}
