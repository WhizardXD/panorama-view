
'use strict';

import {newElement} from '/common/html.js'
import * as groups from './html.groups.js'
import * as drag from './view.drag.js'
import * as core from './view.js'
import * as keyboard from './view.keyboard.js'


// Close a tab; if it is already gone, drop its (ghost) tile instead of failing.
export function closeTab(tabId) {
	browser.tabs.remove(tabId).catch(() => {
		for (const node of document.querySelectorAll(`.tab[data-id="${tabId}"]`)) {
			node.remove();
		}
		groups.fitTabs();
	});
}

export function create(tab) {

	const thumbnail = newElement('img', {class: 'thumbnail', alt: ''});
	const favicon   = newElement('img', {class: 'favicon', alt: ''});
	const close     = newElement('div', {class: 'close', role: 'button', 'aria-label': browser.i18n.getMessage('pvCloseTab')});
	const title     = newElement('span');
	const titleSpan = newElement('div', {class: 'title'}, [title]);
	const context   = newElement('div', {class: 'context'})

	const container = newElement('div', {class: 'container'}, [favicon, thumbnail, close, titleSpan]);

	// arrow keys, Delete and more: see view.keyboard.js
	const node = newElement('div', {href: '', class: 'tab', draggable: 'true', 'data-id': tab.id, title: '', tabindex: 0, role: 'option'}, [container, context]);

	if (browser.tabs.warmup) {
		node.addEventListener('mouseenter', () => {
			browser.tabs.warmup(tab.id).catch(() => {});
		}, false);
	}

	node.addEventListener('click', (event) => {
		event.preventDefault();
		if (event.ctrlKey) {
			drag.selectTab(tab.id);

		} else {
			browser.tabs.update(tab.id, {active: true});
		}
	}, false);

	node.addEventListener('keydown', (event) => {
		if (event.key == 'Enter') {
			if (event.ctrlKey) {
				drag.selectTab(tab.id);

			} else {
				browser.tabs.update(tab.id, {active: true});
			}
		}
	}, false);

	// showDefaults not yet working for tabs :C
	/*node.addEventListener('contextmenu', () => {
		browser.menus.overrideContext({
			context: 'tab',
			tabId: tab.id
		});
	}, { capture: true });*/

	node.addEventListener('auxclick', (event) => {
		event.preventDefault();
		if (event.button == 1) { // middle mouse
			closeTab(tab.id);
		}
	}, false);

	node.addEventListener('keyup', (event) => {
		event.preventDefault();
		if (event.ctrlKey && event.key == 'Delete') {
			closeTab(tab.id);
		}
	}, false);

	close.addEventListener('click', (event) => {
		event.preventDefault();
		event.stopPropagation();
		closeTab(tab.id);
	}, false);

	node.addEventListener('dragstart', drag.tabDragStart, false);
	node.addEventListener('drop', drag.tabDrop, false);
	node.addEventListener('dragend', drag.tabDragEnd, false);

	return node;
}

export function get(tabId) {
	return document.querySelector(`.tab[data-id="${tabId}"]`);
}

export async function update(tabNode, tab) {
	if (tabNode) {
		tabNode.querySelector('.title span').textContent = tab.title;
		tabNode.setAttribute('aria-label', tab.pinned ? browser.i18n.getMessage('pvTabPinned', tab.title) : tab.title);

		if (tab.cookieStoreId != 'firefox-default') {
			const contextInfo = await browser.contextualIdentities.get(tab.cookieStoreId);

			tabNode.querySelector('.context').style.backgroundColor = contextInfo.colorCode;
			tabNode.querySelector('.context').title = contextInfo.name;
		}

		let displayUrl = tab.url;
		try { displayUrl = decodeURI(tab.url); } catch (e) { /* malformed URI */ }
		tabNode.title = tab.title + ((tab.url.substr(0, 5) != 'data:') ? ' - ' + displayUrl : '');

		if (tab.discarded) {
			tabNode.classList.add('inactive');
		} else {
			tabNode.classList.remove('inactive');
		}
	}
}

export async function updateFavicon(tabNode, tab) {
	if (tabNode) {
		if (tab.favIconUrl &&
		    tab.favIconUrl.substr(0, 22) != 'chrome://mozapps/skin/' &&
		    tab.favIconUrl != tab.url) {
			tabNode.querySelector('.favicon').src = tab.favIconUrl;
		}
	}
}


export async function updateThumbnail(tabNode, tabId, thumbnail) {
	if (tabNode) {
		if (!thumbnail) thumbnail = await browser.sessions.getTabValue(tabId, 'thumbnail');
		if (thumbnail)  tabNode.querySelector('.thumbnail').src = thumbnail;
	}
}

// Marks the most recently used tab and focuses it. With keepFocus, a keyboard
// user's focus stays where it is (e.g. on the neighbour of a closed tab).
export async function setActive({keepFocus = false} = {}) {

	let tabs;
	try {
		tabs = await browser.tabs.query({currentWindow: true});
	} catch (error) {
		return;
	}

	tabs.sort((tabA, tabB) => {
		return tabB.lastAccessed - tabA.lastAccessed;
	});

	const activeTabId = (tabs[0].url.includes(browser.runtime.getURL('panorama/view.html'))) ? tabs[1].id : tabs[0].id ;

	const tabNode    = get(activeTabId);
	const activeNode = document.querySelector('.tab.active');

	if (activeNode) {
		activeNode.classList.remove('active');
		activeNode.removeAttribute('aria-current');
	}
	if (tabNode) {
		tabNode.classList.add('active');
		tabNode.setAttribute('aria-current', 'page');
		// don't take the focus from the search box or a group title being typed in
		const focused = document.activeElement;
		const typing  = focused && ['INPUT', 'TEXTAREA'].includes(focused.tagName);
		if (!typing && !(keepFocus && keyboard.hasKeyboardFocus())) {
			keyboard.focus(tabNode);
		}
	}
}

export async function insert(tabNode, tab) {

	const tabGroupNode = document.querySelector(`.group[data-id="${tab.groupId}"]`);

	// no such group (yet): leave the tile where it is rather than throwing
	if (!tabNode || !tabGroupNode) return false;

	const tabs = await browser.tabs.query({windowId: core.viewWindowId});

	const tabGroupTabsNode = tabGroupNode.querySelector('.tabs');

	let lastTab = undefined;
	for (const _tab of tabs) {

		if (_tab.groupId != tab.groupId) continue;

		if (_tab.id == tab.id) {

			const lastNode = (lastTab && lastTab.groupId == tab.groupId) ? get(lastTab.id) : null;

			if (lastNode && lastNode != tabNode) {
				lastNode.insertAdjacentElement('afterend', tabNode);
			} else {
				tabGroupTabsNode.insertAdjacentElement('afterbegin', tabNode);
			}
			return true;
		}
		lastTab = _tab;
	}
	return false;
}
