// Issues #144/#134: a group in list view must scroll when its rows overflow.
// Page-only logic; tests the pure layout helpers used by the overview.

import assert from 'node:assert/strict';
import {listOverflows, LIST_ROW_HEIGHT, tileLayout} from '../../src/panorama/js/layout.js';

export const scenarios = {
	async listOverflow() {
		assert.equal(listOverflows(5, 5 * LIST_ROW_HEIGHT), false);
		assert.equal(listOverflows(6, 5 * LIST_ROW_HEIGHT), true);
		assert.equal(listOverflows(1, 0), true);
		assert.equal(listOverflows(5, 5 * LIST_ROW_HEIGHT, 2), true, 'rows are taller at 200%');
		assert.equal(listOverflows(5, 10 * LIST_ROW_HEIGHT, 2), false);
	},
	async listViewScrollsWhenRowsOverflow() {
		// a narrow group whose square fit succeeds at 20-24px tiles, but whose list rows don't fit
		let found = 0;
		for (let width = 40; width <= 300; width += 2) {
			for (let height = 40; height <= 300; height += 2) {
				for (let amount = 2; amount <= 60; amount++) {
					const layout = tileLayout({width, height, amount, ratio: 0.6, listView: true});
					if (layout.size != 'list') continue;
					if (listOverflows(amount, height)) {
						assert.equal(layout.scroll, true, `${width}x${height}, ${amount} tabs`);
						found++;
					}
				}
			}
		}
		assert.ok(found > 0, 'some list layouts overflow');
	},
};
