// Issues #181, #111: "Size" option for the overview (text and tiles too small
// on 4K screens). Tests the tile layout maths of the overview (layout.js).

import assert from 'node:assert/strict';
import {tileLayout, normalizeScale} from '../../src/panorama/js/layout.js';


// fitTabsInGroup as it was before the "Size" option, for comparison at 100%
function oldLayout({width, height, amount, ratio, listView}) {
	function getFit(param) {
		let w = 0, h = 0, area = 0;
		for (let x = param.amount; x >= 1; x--) {
			let y = Math.ceil(param.amount / x)
			let a = (param.width - (x * (param.marginX*2))) / x;
			a = Math.min(a, param.max);
			let b = (a * param.ratio);
			if (b * y >  param.height - (y * (param.marginY*2)) || b > param.max) {
				b = (param.height - (y * (param.marginY*2))) / y
				b = Math.min(b, param.max);
				a = b / param.ratio;
			}
			let tmp_area = a * b;
			if (tmp_area > area) { area = tmp_area; w = a; h = b; }
		}
		let fits = true;
		if (w < param.min || h < param.min) fits = false;
		return {fits: fits, width: w - 0.1, ratio: param.ratio};
	}
	let fit = getFit({width, height, marginX: 4, marginY: 4, min: 70, max: 375, ratio, amount});
	if (!fit.fits) fit = getFit({width, height, marginX: 4, marginY: 4, min: 60, max: 160, ratio: (1 + fit.ratio + fit.ratio) / 3, amount});
	if (!fit.fits) fit = getFit({width, height, marginX: 4, marginY: 4, min: 20, max: 100, ratio: 1, amount});
	let w = fit.width;
	let h = w * fit.ratio;
	if (w < 20) w = 20;
	if (h < 20) h = 20;
	let size = 'normal';
	if (w < 56) size = 'small';
	if (w < 32) size = 'tiny';
	if (w < 24 && listView == true) size = 'list';
	// plus #144: list rows (30px) that overflow scroll too
	return {width: w, height: h, size, scroll: !fit.fits || (size == 'list' && amount * 30 > height)};
}

// a spread of group sizes, tab counts and window shapes
function* cases() {
	for (const width of [92, 150, 300, 517, 800, 1263, 1900, 3800])
	for (const height of [60, 110, 240, 433, 700, 1050, 2100])
	for (const amount of [1, 2, 3, 5, 8, 13, 21, 40, 90, 200])
	for (const ratio of [9/16, 10/16, 3/4, 1.2])
		yield {width, height, amount, ratio};
}

// lay the tiles out like the flex-wrap tab area does and check they fit
function checkFits(c, scale, l) {
	const outerW = l.width  + 2 * l.margin;
	const outerH = l.height + 2 * l.margin;
	const columns = Math.floor(c.width / outerW);
	assert.ok(columns >= 1, `at least one column ${JSON.stringify({c, scale, l})}`);
	const rows = Math.ceil(c.amount / columns);
	assert.ok(rows * outerH <= c.height + 1e-6, `tiles fit the height ${JSON.stringify({c, scale, l, rows})}`);
}

export const scenarios = {
	async normalizeScale() {
		assert.equal(normalizeScale(undefined), 1);
		assert.equal(normalizeScale('nonsense'), 1);
		assert.equal(normalizeScale(100), 1);
		assert.equal(normalizeScale('125'), 1.25);
		assert.equal(normalizeScale(150), 1.5);
		assert.equal(normalizeScale(175), 1.75);
		assert.equal(normalizeScale(200), 2);
		assert.equal(normalizeScale(50), 1, 'never smaller than 100%');
		assert.equal(normalizeScale(500), 2, 'at most 200%');
	},

	async defaultSizeUnchanged() {
		let n = 0;
		for (const c of cases()) {
			for (const listView of [false, true]) {
				const {width, height, size, scroll} = tileLayout({...c, listView});
				assert.deepEqual({width, height, size, scroll}, oldLayout({...c, listView}), JSON.stringify(c));
				const at1 = tileLayout({...c, listView, scale: 1});
				assert.deepEqual({width: at1.width, height: at1.height, size: at1.size, scroll: at1.scroll}, oldLayout({...c, listView}));
				n++;
			}
		}
		assert.ok(n > 1000);
	},

	async tilesFitAtEverySize() {
		for (const scale of [1, 1.25, 1.5, 1.75, 2]) {
			let fitted = 0;
			for (const c of cases()) {
				const l = tileLayout({...c, scale});
				assert.equal(l.margin, 4 * scale);
				assert.ok(l.width >= 20 * scale && l.height >= 20 * scale, 'tiles never smaller than the scaled minimum');
				if (l.scroll) continue;
				checkFits(c, scale, l);
				fitted++;
			}
			assert.ok(fitted > 500, `most cases fit without scrolling at ${scale}`);
		}
	},

	async largerSizeGivesLargerTiles() {
		// a big group with a few tabs: thumbnails grow with the option
		const c = {width: 1900, height: 1050, amount: 6, ratio: 9/16};
		const sizes = [1, 1.25, 1.5, 1.75, 2].map(scale => tileLayout({...c, scale}).width);
		// up to 150% the largest tile size (375px at 100%) grows with the option;
		// above that the group itself is the limit
		assert.deepEqual(sizes.slice(0, 3), [374.9, 468.65, 562.4], `tiles grow: ${sizes}`);
		assert.ok(sizes[3] > sizes[2] && sizes[4] > sizes[2], `tiles at 175% and 200% are larger still: ${sizes}`);

		// same group, many tabs: at 100% they still fit, at 200% they need to scroll
		const many = {width: 600, height: 300, amount: 90, ratio: 9/16};
		assert.equal(tileLayout({...many, scale: 1}).scroll, false);
		assert.equal(tileLayout({...many, scale: 2}).scroll, true);
		assert.ok(tileLayout({...many, scale: 2}).width >= 40);
	},

	async sizeClassesScale() {
		// the same group at twice the scale and twice the size picks the same classes
		for (const c of cases()) {
			for (const listView of [false, true]) {
				const a = tileLayout({...c, listView, scale: 1});
				const b = tileLayout({...c, width: c.width * 2, height: c.height * 2, listView, scale: 2});
				assert.equal(b.size, a.size, JSON.stringify(c));
				assert.equal(b.scroll, a.scroll, JSON.stringify(c));
				assert.ok(Math.abs(b.width - 2 * a.width) < 0.2 + 1e-9, JSON.stringify({c, a, b}));
			}
		}
	},
};
