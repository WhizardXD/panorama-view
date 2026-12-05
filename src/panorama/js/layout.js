'use strict';

// Tile layout maths for the overview, kept free of DOM and browser APIs so it
// can be tested. Every pixel size here is a size at 100% and is multiplied by
// the "Size" option (the --pv-scale CSS variable uses the same factor).

export const SCALE_MIN = 1;
export const SCALE_MAX = 2;

// "Size" option (stored as a percentage) -> scale factor
export function normalizeScale(percent) {
	const value = parseFloat(percent);
	if (!Number.isFinite(value)) return 1;
	const scale = Math.round(value / 5) * 5 / 100; // 5% steps
	return Math.min(SCALE_MAX, Math.max(SCALE_MIN, scale));
}

// Height of one row in list view at 100%: 22px content + 4px padding on each side
export const LIST_ROW_HEIGHT = 30;

// True if `amount` rows of list view don't fit into `height` px
export function listOverflows(amount, height, scale = 1) {
	return amount * LIST_ROW_HEIGHT * scale > height;
}

function getFit(param) {

	let w = 0;
	let h = 0;
	let area = 0;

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

		if (tmp_area > area) {
			area = tmp_area;
			w = a;
			h = b;
		}
	}

	let fits = true;
	if (w < param.min || h < param.min) {
		fits = false;
	}

	return {fits: fits, width: w - 0.1, ratio: param.ratio};
}

// Size of the tiles in a group's tab area.
//   width, height: the tab area (.tabs) in pixels
//   amount:        number of tiles, including the "+" tile
//   ratio:         thumbnail height / width (the window's aspect ratio)
//   scale:         the "Size" option as a factor (1 = 100%)
//   listView:      the "List view for tiny tabs" option
// Returns the tile width and height (without the padding of `margin` on each
// side), the size class ('normal', 'small', 'tiny' or 'list') and whether the
// tab area must scroll.
export function tileLayout({width, height, amount, ratio, scale = 1, listView = false}) {

	const margin = 4 * scale; // .tab padding / .newtab margin

	const fitParams = (min, max, ratio) => ({
		width, height, amount, ratio,
		marginX: margin,
		marginY: margin,
		min: min * scale,
		max: max * scale,
	});

	let fit = getFit(fitParams(70, 375, ratio));

	// squished view
	if (!fit.fits) {
		fit = getFit(fitParams(60, 160, (1 + fit.ratio + fit.ratio) / 3));
	}

	// square view
	if (!fit.fits) {
		fit = getFit(fitParams(20, 100, 1));
	}

	let w = fit.width;
	let h = w * fit.ratio;
	if (w < 20 * scale) w = 20 * scale;
	if (h < 20 * scale) h = 20 * scale;

	// icon view
	let size = 'normal';

	if (w < 56 * scale) size = 'small';
	if (w < 32 * scale) size = 'tiny';

	if (w < 24 * scale && listView == true) {
		size = 'list';
	}

	// list rows have a fixed height, so they can overflow even when the square fit succeeded
	const scroll = !fit.fits || (size == 'list' && listOverflows(amount, height, scale));

	return {width: w, height: h, margin, size, scroll};
}
