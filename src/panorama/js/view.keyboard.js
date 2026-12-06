'use strict';

// Keyboard navigation and screen reader support for the overview (upstream
// issue 63). The direction maths lives in keyboard.js; this module only reads
// the tile positions from the page and moves the focus.
//
//   Arrow keys         move between the header and tiles of a group, and on
//                      to the nearest group past its edge
//   Shift+arrow keys   jump to the header of the nearest group
//   Home / End         first / last tile of the group
//   Delete             close the focused tab (Ctrl+Delete still works too)
//   Ctrl+Shift+arrows  move the focused tab (or the Ctrl+Enter selection) to
//                      the nearest group in that direction
//   On a group header: Enter, F2 or Space renames it, Delete closes it
//   On a "+" tile:     Enter or Space opens a new tab in the group

import {html} from './html.js'
import * as core from './view.js'
import * as drag from './view.drag.js'
import {navigate, nearestGroup, DIRECTIONS} from './keyboard.js'


let keyboardInput = false; // last input came from the keyboard
let lastFocused   = null;  // last focused header or tile in the groups
let lastGroup     = null;  // and its group

// True while the user is working with the keyboard: focus moved by this
// module is then shown (focus-visible) and kept when tabs close or move.
export function usingKeyboard() {
	return keyboardInput;
}

// True if a keyboard user has the focus on a header or tile.
export function hasKeyboardFocus() {
	const active = document.activeElement;
	return keyboardInput && active != null && active != document.body && active.isConnected && document.getElementById('groups').contains(active);
}

export function focus(node) {
	if (node) node.focus({focusVisible: keyboardInput});
}

function visible(node) {
	return node.isConnected && node.getClientRects().length > 0;
}

function toRect(node) {
	const r = node.getBoundingClientRect();
	return {x: r.left, y: r.top, w: r.width, h: r.height};
}

function groupNodes() {
	return [...document.querySelectorAll('#groups > .group')];
}

// header first, then the visible tiles and "+" tile in order
function groupItems(groupNode) {
	return [
		groupNode.querySelector('.header'),
		...[...groupNode.querySelectorAll('.tabs > .tab, .tabs > .newtab')].filter(visible)
	];
}

function isItem(node) {
	return node instanceof Element && (node.classList.contains('tab') || node.classList.contains('newtab') || node.classList.contains('header'));
}

export function announce(text) {
	const region = document.getElementById('pv-announcer');
	if (!region) return;
	region.textContent = '';
	setTimeout(() => { region.textContent = text; }, 50);
}


function rename(groupNode) {
	const header = groupNode.querySelector('.header');
	const input  = header.querySelector('input');

	// back to the header when done, unless something else took the focus
	input.addEventListener('blur', () => {
		setTimeout(() => {
			if (groupNode.isConnected && (!document.activeElement || document.activeElement == document.body)) {
				focus(header);
			}
		}, 0);
	}, {once: true});

	// same as double clicking the header
	header.dispatchEvent(new MouseEvent('dblclick', {bubbles: false}));
}

function closeGroup(groupNode) {
	// asks for confirmation like the close button does
	groupNode.querySelector('.header .close').click();
}

async function moveTabs(tabNode, direction) {
	const groups  = groupNodes();
	const current = groups.indexOf(tabNode.closest('.group'));
	if (current < 0) return;

	const target = nearestGroup(groups.map(toRect), current, toRect(tabNode), direction);
	if (target < 0) return;
	const targetNode = groups[target];

	const tabId = parseInt(tabNode.dataset.id);
	let tabIds = drag.getSelectedTabs();
	if (!tabIds.includes(tabId)) tabIds = [tabId];

	// move the tiles right away, like a drop does, and keep the focus on the tab
	const newtab = targetNode.querySelector('.newtab');
	for (const id of tabIds) {
		const node = html.tabs.get(id);
		if (node) newtab.insertAdjacentElement('beforebegin', node);
	}
	html.groups.fitTabs();
	focus(tabNode);

	drag.clearTabSelection({ctrlKey: false});

	const name = targetNode.querySelector('.header .name').textContent;
	announce(browser.i18n.getMessage('pvMovedToGroup', name));

	await browser.tabs.move(tabIds, {index: -1, windowId: core.viewWindowId, groupId: parseInt(targetNode.dataset.id)});
}

function onKeyDown(event) {
	const target = event.target;
	if (!isItem(target) || event.altKey || event.metaKey) return;

	const groupNode = target.closest('#groups > .group');
	if (!groupNode) return;

	const plain = !event.ctrlKey && !event.shiftKey;

	if (target.classList.contains('header')) {
		if (plain && (event.key == 'Enter' || event.key == 'F2' || event.key == ' ')) {
			event.preventDefault();
			rename(groupNode);
			return;
		}
		if (plain && event.key == 'Delete') {
			event.preventDefault();
			closeGroup(groupNode);
			return;
		}
	}

	if (target.classList.contains('newtab')) {
		if (plain && (event.key == 'Enter' || event.key == ' ')) {
			event.preventDefault();
			target.click();
			return;
		}
	}

	if (target.classList.contains('tab')) {
		// Ctrl+Delete is handled on keyup by the tile itself
		if (plain && event.key == 'Delete') {
			event.preventDefault();
			html.tabs.closeTab(parseInt(target.dataset.id));
			return;
		}
		if (event.ctrlKey && event.shiftKey && DIRECTIONS[event.key]) {
			event.preventDefault();
			moveTabs(target, DIRECTIONS[event.key]);
			return;
		}
	}

	if (event.ctrlKey) return;
	if (event.shiftKey && !DIRECTIONS[event.key]) return;
	if (!DIRECTIONS[event.key] && event.key != 'Home' && event.key != 'End') return;

	event.preventDefault(); // don't scroll

	const groups = groupNodes();
	const items  = groups.map(groupItems);
	const model  = groups.map((node, i) => ({rect: toRect(node), items: items[i].map(toRect)}));

	const group = groups.indexOf(groupNode);
	const item  = items[group].indexOf(target);
	if (item < 0) return;

	const next = navigate(model, {group, item}, event.key, {shift: event.shiftKey});
	if (next) focus(items[next.group][next.item]);
}

// The focused tile or group went away (closed, or moved by something else):
// focus its neighbour. A tile that only moved within its group keeps the focus.
function onMutations(records) {
	if (!keyboardInput || !lastFocused) return;
	if (document.activeElement && document.activeElement != document.body) return;

	if (visible(lastFocused) && lastFocused.closest('.group') == lastGroup) {
		focus(lastFocused);
		return;
	}

	for (const record of records) {
		const removed = [...record.removedNodes].find(node => node == lastFocused || (node instanceof Element && node.contains(lastFocused)));
		if (!removed) continue;

		const candidates = [record.nextSibling, record.previousSibling];
		const parentGroup = record.target.closest && record.target.closest('.group');

		for (const node of candidates) {
			if (!(node instanceof Element) || !node.isConnected) continue;
			if (node.classList.contains('group')) { // a group went away: its neighbour's header
				focus(node.querySelector('.header'));
				return;
			}
			if (isItem(node) && visible(node)) {
				focus(node);
				return;
			}
		}
		if (parentGroup && parentGroup.isConnected) {
			focus(parentGroup.querySelector('.header'));
			return;
		}
		const first = groupNodes()[0];
		if (first) focus(first.querySelector('.header'));
		return;
	}
}

export function init() {
	const groupsNode = document.getElementById('groups');

	// screen reader structure: a region of groups, with a short help text
	const help = html.newElement('div', {id: 'pv-keyboard-help', class: 'visually-hidden'}, []);
	help.textContent = browser.i18n.getMessage('pvKeyboardHelp');

	const announcer = html.newElement('div', {id: 'pv-announcer', class: 'visually-hidden', role: 'status', 'aria-live': 'polite'}, []);

	document.body.append(help, announcer);

	groupsNode.setAttribute('role', 'region');
	groupsNode.setAttribute('aria-label', browser.i18n.getMessage('pvGroupsLabel'));
	groupsNode.setAttribute('aria-describedby', help.id);

	document.addEventListener('keydown', () => { keyboardInput = true; }, true);
	document.addEventListener('mousedown', () => { keyboardInput = false; }, true);

	groupsNode.addEventListener('focusin', (event) => {
		if (isItem(event.target)) {
			lastFocused = event.target;
			lastGroup   = event.target.closest('.group');
		}
	}, false);

	groupsNode.addEventListener('keydown', onKeyDown, false);

	new MutationObserver(onMutations).observe(groupsNode, {childList: true, subtree: true});
}
