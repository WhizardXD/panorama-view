
// Unit tests for the overview reconcile logic (issue #152).
// The overview page needs a DOM, so only the pure part is tested here.

import assert from 'node:assert/strict';
import {reconcile} from '../../src/panorama/js/reconcile.js';

const groups = new Set(['1', '2']);

export const scenarios = {
	'ghost tiles for closed tabs are removed': () => {
		const r = reconcile({nodeGroups: {10: '1', 11: '1', 12: '2'}},
			[{id: 10, groupId: 1}, {id: 12, groupId: 2}], groups);
		assert.deepEqual(r, {remove: [11], add: [], move: []});
	},
	'missing tabs get a tile': () => {
		const r = reconcile({nodeGroups: {10: '1'}},
			[{id: 10, groupId: 1}, {id: 13, groupId: 2}], groups);
		assert.deepEqual(r.remove, []);
		assert.deepEqual(r.add.map((t) => t.id), [13]);
		assert.deepEqual(r.move, []);
	},
	'tiles in the wrong group are moved': () => {
		const r = reconcile({nodeGroups: {10: '1', 11: '1'}},
			[{id: 10, groupId: 2}, {id: 11, groupId: 1}], groups);
		assert.deepEqual(r.move.map((t) => t.id), [10]);
	},
	'pinned and groupless tabs are placed correctly': () => {
		const r = reconcile({nodeGroups: {10: '1', 11: 'pinned', 12: 'groupless'}},
			[{id: 10, groupId: 1, pinned: true}, {id: 11, groupId: -1, pinned: true}, {id: 12, groupId: 99}], groups);
		assert.deepEqual(r.move.map((t) => t.id), [10]);
		assert.deepEqual(r.remove, []);
		assert.deepEqual(r.add, []);
	},
	'already consistent overview is a no-op': () => {
		const r = reconcile({nodeGroups: {10: '1', 11: 'groupless'}},
			[{id: 10, groupId: 1}, {id: 11, groupId: -1}], groups);
		assert.deepEqual(r, {remove: [], add: [], move: []});
	},
};
