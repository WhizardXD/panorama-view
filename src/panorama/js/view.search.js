'use strict';

// The search box of the overview (upstream issues 78 and 20). Matching and
// ranking live in search.js; this module keeps the index and marks the tiles.
//
// Non-matching tiles are only dimmed (a class on #groups), never removed or
// moved, so the layout and drag and drop keep working while searching.

import {html} from './html.js'
import * as core from './view.js'
import {indexEntry, parseQuery, search, step} from './search.js'


let box, input, count, hiddenBox, hiddenList;

let index    = null; // Map tabId -> entry, only while the box is open
let results  = [];   // tab IDs, best first
let selected = -1;   // position in results
let marked   = [];   // tiles that carry search classes
let ready    = false; // the index has been read
let timer    = undefined;

const viewURL = browser.runtime.getURL('panorama/view.html');

export function isOpen() {
	return box != undefined && !box.hidden;
}

export function init() {
	box        = document.getElementById('search');
	input      = box.querySelector('input');
	count      = box.querySelector('.count');
	hiddenBox  = box.querySelector('.hidden-matches');
	hiddenList = hiddenBox.querySelector('ul');

	const placeholder = browser.i18n.getMessage('pvSearchPlaceholder');
	input.placeholder = placeholder;
	input.setAttribute('aria-label', placeholder);
	hiddenBox.querySelector('.label').textContent = browser.i18n.getMessage('pvSearchHiddenMatches');

	document.addEventListener('keydown', documentKeyDown, false);
	input.addEventListener('keydown', inputKeyDown, false);
	input.addEventListener('input', schedule, false);

	// nothing typed: put the box away when it loses focus
	input.addEventListener('blur', () => {
		if (input.value.trim() == '') close();
	}, false);

	// keep the focus in the box when choosing a pinned tab with the mouse
	hiddenList.addEventListener('mousedown', (event) => event.preventDefault(), false);
	hiddenList.addEventListener('click', (event) => {
		const item = event.target.closest('li[data-id]');
		if (item) activate(Number(item.dataset.id));
	}, false);
}

// text fields where keys must keep their normal meaning
function isEditable(node) {
	if (!node || node.nodeType != 1) return false;
	if (node.isContentEditable) return true;
	if (node.tagName == 'TEXTAREA' || node.tagName == 'SELECT') return true;
	if (node.tagName == 'INPUT') {
		return !['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file', 'image'].includes(node.type);
	}
	return false;
}

function documentKeyDown(event) {
	if (event.defaultPrevented || event.isComposing) return;
	if (event.target == input || isEditable(event.target)) return;

	// AltGr is reported as Ctrl+Alt on Windows; it types characters ("@", "€")
	const altGraph = event.getModifierState && event.getModifierState('AltGraph');
	const accel    = (event.ctrlKey || event.metaKey) && !altGraph;

	// Ctrl+F (Cmd+F): the overview's own find
	if (accel && !event.altKey && !event.shiftKey && event.key.toLowerCase() == 'f') {
		event.preventDefault();
		open();
		return;
	}
	if (accel || (event.altKey && !altGraph)) return;

	if (event.key == 'Escape' && isOpen()) {
		event.preventDefault();
		close();
		return;
	}

	// "/" opens the box (instead of Firefox's quick find)
	if (event.key == '/') {
		event.preventDefault();
		open();
		return;
	}

	// any other printable character starts (or continues) the query
	if ([...event.key].length == 1 && event.key.trim() != '') {
		event.preventDefault();
		open(event.key);
	}
}

function inputKeyDown(event) {
	if (event.isComposing) return;

	switch (event.key) {
		case 'Escape':
			event.preventDefault();
			close();
			break;

		case 'Enter':
			event.preventDefault();
			flush();
			if (results.length > 0) {
				activate(results[Math.max(selected, 0)]);
			}
			break;

		case 'ArrowDown':
		case 'ArrowUp':
			event.preventDefault();
			flush();
			select(step(selected, results.length, event.key == 'ArrowDown' ? 1 : -1));
			break;

		case 'Tab':
			if (event.ctrlKey || event.altKey || event.metaKey) break;
			flush();
			if (results.length > 0) { // with no results, Tab leaves the box as usual
				event.preventDefault();
				select(step(selected, results.length, event.shiftKey ? -1 : 1));
			}
			break;

		case 'f':
		case 'F':
			if ((event.ctrlKey || event.metaKey) && !event.altKey) {
				event.preventDefault();
				input.select();
			}
			break;

		default:
			break;
	}
}

// open the box (and focus it); `text` is typed at the end of the query
export function open(text) {
	const wasOpen = isOpen();
	box.hidden = false;

	if (!wasOpen) {
		input.value = '';
		buildIndex();
	}

	input.focus();
	if (text) {
		input.value += text;
		schedule();
	} else {
		input.select();
	}
}

export function close() {
	clearTimeout(timer);
	timer = undefined;

	const hadFocus = document.activeElement == input;

	input.value = '';
	if (hadFocus) input.blur(); // (its blur handler calls close() again, which does nothing new)
	box.hidden  = true;
	index       = null;
	ready       = false;
	apply([], []);

	if (hadFocus) html.tabs.setActive();
}

async function buildIndex() {
	const map = new Map();
	index = map;
	ready = false;

	const building = (async() => {
		let tabs = [];
		try {
			tabs = await browser.tabs.query({windowId: core.viewWindowId});
		} catch (error) {
			return;
		}
		if (index != map) return; // closed (or reopened) meanwhile
		for (const tab of tabs) {
			if (indexed(tab)) map.set(tab.id, indexEntry(tab));
		}
	})();

	await building;
	if (index == map) {
		ready = true;
		run();
	}
}

function indexed(tab) {
	return tab.windowId == core.viewWindowId && tab.id != core.viewTabId && !String(tab.url || '').startsWith(viewURL);
}

// ---- index updates, called from view.events.js (no-ops while closed)

export function tabChanged(tab) {
	if (!index || !tab) return;
	if (indexed(tab)) {
		index.set(tab.id, indexEntry(tab));
	} else {
		index.delete(tab.id);
	}
	schedule();
}

export function tabRemoved(tabId) {
	if (!index) return;
	index.delete(tabId);
	schedule();
}

// tiles or groups were added or moved
export function refresh(rebuild = false) {
	if (!index) return;
	if (rebuild) {
		buildIndex();
	} else {
		schedule();
	}
}
// ----

// wait a little while typing; longer for windows with many tabs
function schedule() {
	clearTimeout(timer);
	const delay = (index && index.size > 1000) ? 150 : 50;
	timer = setTimeout(run, delay);
}

// run a pending search now (before Enter or a selection move)
function flush() {
	if (timer != undefined) run();
}

function run() {
	clearTimeout(timer);
	timer = undefined;
	if (!index || !ready) return; // buildIndex runs the search when it is done

	const words = parseQuery(input.value);
	const previous = results[selected];

	results  = search(index.values(), words);
	selected = results.length > 0 ? Math.max(0, results.indexOf(previous)) : -1;

	apply(results, words);
}

function apply(ids, words) {
	const groupsNode = document.getElementById('groups');

	for (const node of marked) {
		node.classList.remove('search-match', 'search-selected');
	}
	marked = [];

	if (words.length == 0) {
		results  = [];
		selected = -1;
		groupsNode.classList.remove('searching');
		for (const node of groupsNode.querySelectorAll(':scope > .group.search-nomatch')) {
			node.classList.remove('search-nomatch');
		}
		hiddenList.replaceChildren();
		hiddenBox.hidden = true;
		count.textContent = '';
		return;
	}

	// one pass over the tiles instead of a querySelector per match
	const tiles = new Map();
	for (const node of groupsNode.querySelectorAll('.tab[data-id]')) {
		tiles.set(Number(node.dataset.id), node);
	}

	const groupHits = new Set();
	const hidden    = [];

	for (const id of ids) {
		const node = tiles.get(id);
		if (node) {
			node.classList.add('search-match');
			marked.push(node);
			const group = node.closest('.group');
			if (group) groupHits.add(group);
		} else {
			hidden.push(id); // pinned or not in a group: no tile on the board
		}
	}

	groupsNode.classList.add('searching');
	for (const group of groupsNode.querySelectorAll(':scope > .group')) {
		group.classList.toggle('search-nomatch', !groupHits.has(group));
	}

	renderHidden(hidden);
	select(selected);
}

// matches without a tile on the board (pinned tabs) are listed in the box
const MAX_HIDDEN = 50;

function renderHidden(ids) {
	const items = [];
	for (const id of ids.slice(0, MAX_HIDDEN)) {
		const tile = document.querySelector(`.tab[data-id="${id}"]`);

		const favicon = html.newElement('img', {class: 'favicon', alt: ''});
		const src = tile && tile.querySelector('.favicon').getAttribute('src');
		if (src) favicon.src = src;

		const title = html.newElement('span', {class: 'title'});
		title.textContent = tile ? tile.querySelector('.title span').textContent : '';
		if (tile) title.title = tile.title;

		items.push(html.newElement('li', {'data-id': id}, [favicon, title]));
	}
	hiddenList.replaceChildren(...items);
	hiddenBox.hidden = items.length == 0;
}

function select(position) {
	for (const node of box.querySelectorAll('.search-selected')) {
		node.classList.remove('search-selected');
	}
	const previous = document.querySelector('#groups .tab.search-selected');
	if (previous) previous.classList.remove('search-selected');

	selected = position;
	updateCount();

	if (selected < 0 || selected >= results.length) return;

	const id   = results[selected];
	const node = document.querySelector(`#groups .tab[data-id="${id}"]`) || hiddenList.querySelector(`li[data-id="${id}"]`);
	if (node) {
		node.classList.add('search-selected');
		node.scrollIntoView({block: 'nearest', inline: 'nearest'});
	}
}

function updateCount() {
	if (results.length == 0) {
		count.textContent = input.value.trim() == '' ? '' : browser.i18n.getMessage('pvSearchNoMatches');
	} else {
		count.textContent = browser.i18n.getMessage('pvSearchCount', [String(selected + 1), String(results.length)]);
	}
}

function activate(tabId) {
	close();
	browser.tabs.update(tabId, {active: true}).catch(() => {});
}
