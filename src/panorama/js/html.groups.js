
'use strict';

import {newElement} from '/common/html.js'
import {tabGroups} from '/common/panorama-api.js'
import * as plurals from '/common/plurals.js'

import * as drag from './view.drag.js'
import {options, viewWindowId} from './view.js'
import {tileLayout} from './layout.js'
import {orderInfo, stepIndex} from './groupNumbers.js'


// the window's group order (IDs), see refreshOrder()
let groupOrder = [];


export function create(group) {

	// edges
	const top    = newElement('div', {class: 'top'});
	const right  = newElement('div', {class: 'right'});
	const bottom = newElement('div', {class: 'bottom'});
	const left   = newElement('div', {class: 'left'});

	// corners
	const top_right    = newElement('div', {class: 'top_right'});
	const bottom_right = newElement('div', {class: 'bottom_right'});
	const bottom_left  = newElement('div', {class: 'bottom_left'});
	const top_left     = newElement('div', {class: 'top_left'});

	// header
	const name     = newElement('span', {class: 'name', content: group.title, 'aria-hidden': 'true'});
	const input    = newElement('input', {type: 'text', value: group.title, tabindex: -1, 'aria-label': i18n('pvGroupNameLabel')});
	const tabCount = newElement('span', {class: 'tab_count', 'aria-hidden': 'true'});
	const close    = newElement('div', {class: 'close', role: 'button', 'aria-label': i18n('pvCloseGroup')});

	// group number and buttons to change the group order (shown with the "groupNumbers" option)
	const earlier = newElement('div', {class: 'order_earlier', title: browser.i18n.getMessage('pvMoveGroupEarlier'), content: '‹'});
	const number  = newElement('span', {class: 'order_number'});
	const later   = newElement('div', {class: 'order_later', title: browser.i18n.getMessage('pvMoveGroupLater'), content: '›'});
	const order   = newElement('div', {class: 'order'}, [earlier, number, later]);

	// focusable for keyboard users (see view.keyboard.js): Enter or F2 renames, Delete closes
	const header = newElement('div', {class: 'header', tabindex: 0, role: 'button', 'aria-keyshortcuts': 'Enter F2 Delete'}, [order, name, input, tabCount, close]);
	// ----

	// newtab
	const newtab = newElement('div', {class: 'newtab', tabindex: 0, role: 'option', 'aria-label': i18n('pvNewTab')}, [newElement('div', {class: 'border'})]);

	// group
	const tabs   = newElement('div', {class: 'tabs transition', role: 'listbox', 'aria-label': i18n('pvTabListLabel')}, [newtab]);
	const resize = newElement('div', {class: 'resize', 'aria-hidden': 'true'}, [top, right, bottom, left, top_right, bottom_right, bottom_left, top_left]);
	const node   = newElement('div', {class: 'group', 'data-id': group.id, role: 'group'}, [resize, header, tabs]);
	// ----

	setColor(node, group.color);
	label(node);

	close.addEventListener('click', function(event) {
		event.stopPropagation();

		const childNodes = tabs.childNodes;
		const tabCount = childNodes.length-1;

		let closing = false;

		if (tabCount > 0) {
			if (window.confirm(plurals.parse(browser.i18n.getMessage('pvCloseGroupConfirmation', tabCount)))) {
				closing = true;
			}
		} else {
			closing = true;
		}

		if (closing) {
			tabGroups.remove(group.id).then((removedId) => {
				if (removedId != undefined) node.remove();
			});
		}
	}, false);

	// click a group to switch to it (option). A click must not be the end of a
	// move, and it waits out the double click interval where a double click
	// does something (renaming; opening a tab with the "+" tile hidden).
	let downX = 0, downY = 0, activateTimer = undefined;

	node.addEventListener('mousedown', function(event) {
		downX = event.clientX;
		downY = event.clientY;
	}, true);

	const cancelActivate = function() {
		clearTimeout(activateTimer);
		activateTimer = undefined;
	};

	const clickActivate = function(event, delay) {
		cancelActivate();
		if (!options.clickToActivate || event.button != 0 || event.detail > 1) return;
		if (Math.abs(event.clientX - downX) > 3 || Math.abs(event.clientY - downY) > 3) return;

		if (delay) {
			activateTimer = setTimeout(() => tabGroups.activate(group.id), 300);
		} else {
			tabGroups.activate(group.id);
		}
	};

	header.addEventListener('click', function(event) {
		if (editing || event.target == input || close.contains(event.target) || order.contains(event.target)) return;
		clickActivate(event, true);
	}, false);

	header.addEventListener('dblclick', cancelActivate, true);

	tabs.addEventListener('click', function(event) {
		event.stopPropagation();
		if (event.target == tabs) clickActivate(event, options.hideNewTabTiles);
	}, false);

	tabs.addEventListener('dblclick', cancelActivate, true);

	// with the new tab tile hidden, double click on empty space in the group opens a new tab
	tabs.addEventListener('dblclick', async function(event) {
		if (options.hideNewTabTiles && event.target == tabs) {
			event.stopPropagation();
			await browser.tabs.create({active: true, groupId: group.id});
		}
	}, false);

	newtab.addEventListener('click', async function(event) {
		event.stopPropagation();
		await browser.tabs.create({active: true, groupId: group.id});
	}, false);

	// group order
	for (const [button, step] of [[earlier, -1], [later, 1]]) {
		// not a group move or a rename
		button.addEventListener('mousedown', event => event.stopPropagation(), false);
		button.addEventListener('dblclick', event => event.stopPropagation(), false);

		button.addEventListener('click', function(event) {
			event.stopPropagation();
			const index = stepIndex(groupOrder, group.id, step);
			if (index != undefined) {
				tabGroups.move(group.id, {index: index});
			}
		}, false);
	}

	// move
	var moveFunc = function(event) {
		if (event.buttons == 1) { // only move on left click
			event.preventDefault();
			event.stopPropagation();
			groupTransform(group, node, 1, 1, 1, 1, header);
		}
	};
	header.addEventListener('mousedown', moveFunc, false);

	// renaming groups
	var editing = false;

	header.addEventListener('dblclick', function(event) {
		if(!editing) {
			editing = true;

			header.removeEventListener('mousedown', moveFunc, false);

			//header.classList.add('edit');
			input.setSelectionRange(0, input.value.length);
			input.focus();
		}
	}, false);

	input.addEventListener('input', function(event) {
		name.textContent = this.value;
		label(node);
	}, false);

	input.addEventListener('keydown', function(event) {
		if(event.key == 'Enter') {
			input.blur();
		}
	}, false);

	// Escape cancels the rename
	let originalTitle = input.value;
	input.addEventListener('focus', function(event) {
		originalTitle = input.value;
		header.removeAttribute('role'); // a button's content is hidden from screen readers
	}, false);

	input.addEventListener('keydown', function(event) {
		if (event.key == 'Escape') {
			event.preventDefault();
			input.value = originalTitle;
			name.textContent = originalTitle;
			label(node);
			input.blur();
		}
	}, false);

	input.addEventListener('blur', function(event) {
		header.setAttribute('role', 'button');
	}, false);

	input.addEventListener('blur', function(event) {
		input.setSelectionRange(0, 0);

		tabGroups.update(group.id, {title: input.value});

		header.addEventListener('mousedown', moveFunc, false);

		editing = false;
	}, false);

	const titleResize = function () {
		input.style.width = name.getBoundingClientRect().width + 'px';
	}

	new ResizeObserver(titleResize).observe(name);
	// ----

	tabs.addEventListener('dragover', drag.groupDragOver, false);
	tabs.addEventListener('drop', drag.groupDrop, false);

	// resize
	top.addEventListener('mousedown', function(event) {
		if (event.buttons == 1) {
			event.preventDefault();
			event.stopPropagation();
			groupTransform(group, node, 1, 0, 0, 0, this);
		}
	}, false);

	right.addEventListener('mousedown', function(event) {
		if (event.buttons == 1) {
			event.preventDefault();
			event.stopPropagation();
			groupTransform(group, node, 0, 1, 0, 0, this);
		}
	}, false);

	bottom.addEventListener('mousedown', function(event) {
		if (event.buttons == 1) {
			event.preventDefault();
			event.stopPropagation();
			groupTransform(group, node, 0, 0, 1, 0, this);
		}
	}, false);

	left.addEventListener('mousedown', function(event) {
		if (event.buttons == 1) {
			event.preventDefault();
			event.stopPropagation();
			groupTransform(group, node, 0, 0, 0, 1, this);
		}
	}, false);

	top_right.addEventListener('mousedown', function(event) {
		if (event.buttons == 1) {
			event.preventDefault();
			event.stopPropagation();
			groupTransform(group, node, 1, 1, 0, 0, this);
		}
	}, false);

	bottom_right.addEventListener('mousedown', function(event) {
		if (event.buttons == 1) {
			event.preventDefault();
			event.stopPropagation();
			groupTransform(group, node, 0, 1, 1, 0, this);
		}
	}, false);

	bottom_left.addEventListener('mousedown', function(event) {
		if (event.buttons == 1) {
			event.preventDefault();
			event.stopPropagation();
			groupTransform(group, node, 0, 0, 1, 1, this);
		}
	}, false);

	top_left.addEventListener('mousedown', function(event) {
		if (event.buttons == 1) {
			event.preventDefault();
			event.stopPropagation();
			groupTransform(group, node, 1, 0, 0, 1, this);
		}
	}, false);

	return node;
}

export function get(tabGroupId) {
	return document.querySelector(`.group[data-id="${tabGroupId}"]`);
}

// title or color changed (e.g. renamed in the tab strip)
export function update(node, group) {
	const name  = node.querySelector('.header .name');
	const input = node.querySelector('.header input');

	if (group.title != undefined && document.activeElement != input) {
		name.textContent = group.title;
		input.value      = group.title;
	}
	setColor(node, group.color);
	label(node);
}

function i18n(name, substitutions) {
	return browser.i18n.getMessage(name, substitutions);
}

// screen reader labels: the group by its title and tab count, the header by its title
export function label(node) {
	const title = node.querySelector('.header .name').textContent;
	const count = node.querySelectorAll('.tabs > .tab').length;

	node.setAttribute('aria-label', plurals.parse(i18n('pvGroupLabel', [title, String(count)])));
	node.querySelector('.header').setAttribute('aria-label', title);
}

// numbers the group nodes by the window's group order (shown with the "groupNumbers" option)
export async function refreshOrder() {
	let groups;
	try {
		groups = await tabGroups.query({windowId: viewWindowId});
	} catch (error) {
		return;
	}
	groupOrder = groups.map(group => group.id);

	const info = orderInfo(groupOrder);

	for (const node of document.querySelectorAll('#groups > .group')) {
		const order = info.get(parseInt(node.dataset.id));
		const number = node.querySelector('.header .order_number');
		if (!order || !number) continue;

		number.textContent = order.number;
		number.title = browser.i18n.getMessage('pvGroupNumber', [order.number, order.total]);

		node.classList.toggle('order_first', order.first);
		node.classList.toggle('order_last', order.last);
	}
}

function setColor(node, color) {
	// matches the color names of Firefox's native tab groups
	node.dataset.color = color || '';
}

export async function resize(node, rect) {
	node.style.top    = (rect.y * 100) + '%';
	node.style.left   = (rect.x * 100) + '%';
	node.style.width  = (rect.w * 100) + '%';
	node.style.height = (rect.h * 100) + '%';
}

// the rect a group node is shown at (see resize)
export function rectOf(node) {
	return {
		x: parseFloat(node.style.left)   / 100,
		y: parseFloat(node.style.top)    / 100,
		w: parseFloat(node.style.width)  / 100,
		h: parseFloat(node.style.height) / 100
	};
}

export async function stack(node, tabGroup) {
	const tabGroupId = parseInt(node.dataset.id);

	tabGroup = tabGroup || await tabGroups.get(tabGroupId);

	node.style.zIndex = Math.floor(tabGroup.lastAccessed / 100).toString().substr(-9);
}

export function fitTabs(tabGroupNode) {
	if (tabGroupNode == undefined) {
		document.getElementById('groups').childNodes.forEach(async(tabGroupNode) => {
			fitTabsInGroup(tabGroupNode);
		});
	} else {
		fitTabsInGroup(tabGroupNode);
	}
}

export function fitTabsInGroup(tabGroupNode) {

	const tabsNode   = tabGroupNode.querySelector('.tabs');
	const tabNodes = tabsNode.childNodes;
	// the "+" tile takes no room when hidden (at least 1, so an empty group doesn't scroll)
	const tabCount = Math.max(1, tabNodes.length - (options.hideNewTabTiles ? 1 : 0));

	tabGroupNode.querySelector('.tab_count').textContent = tabNodes.length - 1;
	label(tabGroupNode);

	// fit
	// clientWidth/clientHeight exclude the scrollbar (its space is reserved by
	// scrollbar-gutter), so a scrollbar appearing doesn't change the fit
	const rect = {width: tabsNode.clientWidth, height: tabsNode.clientHeight};

	const fit = tileLayout({
		width:    rect.width,
		height:   rect.height,
		amount:   tabCount,
		ratio:    window.innerHeight / window.innerWidth,
		scale:    options.scale,
		listView: options.listView,
	});

	if (fit.scroll) {
		tabsNode.classList.add('scroll');
	} else {
		tabsNode.classList.remove('scroll');
	}

	const w = fit.width;
	const h = fit.height;
	const size = fit.size;

	tabsNode.classList.remove('small');
	tabsNode.classList.remove('tiny');
	tabsNode.classList.remove('list');

	switch (size) {
		case 'small': tabsNode.classList.add('small'); break;
		case 'tiny':  tabsNode.classList.add('tiny');  break;
		case 'list':  tabsNode.classList.add('list');  break;
		default: break;
	}

	tabNodes.forEach(async(tabNode, index) => {
		tabNode.style.width  = w + 'px';
		tabNode.style.height = h + 'px';
	});
}


async function groupTransform(group, node, top, right, bottom, left, elem) {

	const snapValue = function(a, b, dst) {
		if (a >= b - dst && a <= b + dst){
			return b;
		} else {
			return a;
		}
	};

	document.body.setAttribute('style', 'cursor: ' + window.getComputedStyle(elem).cursor);

	const groupsRect = document.getElementById('groups').getBoundingClientRect();

	group.rect = await browser.sessions.getGroupValue(group.id, 'rect');

	// matches the min-width / min-height of .group in group.css
	const minw = 100 * options.scale / groupsRect.width;
	const minh = 80 * options.scale / groupsRect.height;

	const snap_dstx = 5 / groupsRect.width;
	const snap_dsty = 5 / groupsRect.height;

	const clamp = function(num, min, max) {
		return num <= min ? min : num >= max ? max : num;
	};

	let first = true;
	let x, y, lx, ly;

	let rect = {};

	const onmousemove = function(event) {
		event.preventDefault();
		x = event.pageX / groupsRect.width;
		y = event.pageY / groupsRect.height;

		if (first) {
			lx = x;
			ly = y;
			first = false;
			browser.sessions.setGroupValue(group.id, 'rect', group.rect);
			tabGroups.update(group.id, {}).then(group => stack(node, group));
		}

		rect.x = group.rect.x;
		rect.y = group.rect.y;
		rect.w = Math.max(group.rect.w, minw);
		rect.h = Math.max(group.rect.h, minh);

		let rect_i = rect.x + rect.w;
		let rect_j = rect.y + rect.h;

		if (top)    { rect.y += (y - ly); }
		if (right)  { rect_i += (x - lx); }
		if (bottom) { rect_j += (y - ly); }
		if (left)   { rect.x += (x - lx); }

		// snap (seems a bit over complicated, but it works for now)
		for (const tabGroupNode of document.getElementById('groups').childNodes) {

			if (node != tabGroupNode) {

				const _rect = {
					x: parseFloat(tabGroupNode.style.left)   / 100,
					y: parseFloat(tabGroupNode.style.top)    / 100,
					w: parseFloat(tabGroupNode.style.width)  / 100,
					h: parseFloat(tabGroupNode.style.height) / 100
				}

				if (top && bottom) {
					rect.y = snapValue(rect.y, _rect.y, snap_dsty);
					rect.y = snapValue(rect.y, _rect.y + _rect.h, snap_dsty);

					rect.y = snapValue(rect.y + rect.h, _rect.y, snap_dsty) - rect.h;
					rect.y = snapValue(rect.y + rect.h, _rect.y + _rect.h, snap_dsty) - rect.h;
				} else if (top) {
					rect.y = snapValue(rect.y, _rect.y, snap_dsty);
					rect.y = snapValue(rect.y, _rect.y + _rect.h, snap_dsty);
				} else if (bottom) {
					rect_j = snapValue(rect_j, _rect.y, snap_dsty);
					rect_j = snapValue(rect_j, _rect.y + _rect.h, snap_dsty);
				}

				if (left && right) {
					rect.x = snapValue(rect.x, _rect.x, snap_dstx);
					rect.x = snapValue(rect.x, _rect.x + _rect.w, snap_dstx);

					rect.x = snapValue(rect.x + rect.w, _rect.x, snap_dstx) - rect.w;
					rect.x = snapValue(rect.x + rect.w, _rect.x + _rect.w, snap_dstx) - rect.w;
				} else if (left) {
					rect.x = snapValue(rect.x, _rect.x, snap_dstx);
					rect.x = snapValue(rect.x, _rect.x + _rect.w, snap_dstx);
				} else if (right) {
					rect_i = snapValue(rect_i, _rect.x, snap_dstx);
					rect_i = snapValue(rect_i, _rect.x + _rect.w, snap_dstx);
				}
			}
		}
		// ----

		if (top && right && bottom && left) {
			if (rect.x < 0) {
				rect.x = 0;
				rect_i = rect.x + rect.w;
			}
			if (rect_i > 1) {
				rect_i = 1;
				rect.x = rect_i - rect.w;
			}

			if (rect.y < 0) {
				rect.y = 0;
				rect_j = rect.y + rect.h;
			}
			if (rect_j > 1) {
				rect_j = 1;
				rect.y = rect_j - rect.h;
			}
		} else {
			if (left)   { rect.x = clamp(rect.x, 0, rect_i-minw); }
			if (right)  { rect_i = clamp(rect_i, rect.x+minw, 1); }

			if (top)    { rect.y = clamp(rect.y, 0, rect_j-minh); }
			if (bottom) { rect_j = clamp(rect_j, rect.y+minh, 1); }

			rect.w = Math.max(rect_i - rect.x, minw);
			rect.h = Math.max(rect_j - rect.y, minh);
		}

		resize(node, rect);
		fitTabs(node);
	}

	const onmouseup = () => {
		if(rect.x !== undefined) {
			browser.sessions.setGroupValue(group.id, 'rect', rect);
		}

		document.body.removeAttribute('style');

		document.removeEventListener('mousemove', onmousemove);
		document.removeEventListener('mouseup', onmouseup);
	};

	document.addEventListener('mousemove', onmousemove, false);
	document.addEventListener('mouseup', onmouseup, false);

}
