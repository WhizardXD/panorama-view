'use strict';

// Group numbers in the overview (option "groupNumbers", upstream issue 136):
// a group's number is its place in the window's group order, the order that
// "Next/Previous Tab Group" and the tab bar follow. Numbers have no gaps, so
// removing a group renumbers the ones after it.


// group ID -> {index, number, total, first, last}
export function orderInfo(ids) {
	let info = new Map();
	ids.forEach((id, index) => {
		info.set(id, {
			index:  index,
			number: index + 1,
			total:  ids.length,
			first:  index == 0,
			last:   index == ids.length - 1,
		});
	});
	return info;
}

// the place a group moves to when moved one step earlier (-1) or later (1),
// or undefined if it can't move that way
export function stepIndex(ids, id, step) {
	const index = ids.indexOf(id);
	if (index == -1) return undefined;
	const to = index + step;
	if (to < 0 || to >= ids.length) return undefined;
	return to;
}
