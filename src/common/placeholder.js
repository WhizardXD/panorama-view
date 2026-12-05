'use strict';

// Placeholder tabs (#121)
//
// Firefox doesn't let add-ons open file:, about: and similar addresses. When
// a backup contains such a tab, an extension page that shows the address (and
// lets the user copy it) is opened instead. Backups and snapshots must store
// the original address, so they never contain placeholders.

export const PLACEHOLDER_PATH = 'placeholder/placeholder.html';

const MAX_URL_LENGTH   = 8192;
const MAX_TITLE_LENGTH = 500;

// addresses that get a placeholder
const PLACEHOLDER_SCHEMES = /^(file|about|chrome|view-source|resource|jar):/i;

// about: pages that are just an empty tab, not worth a placeholder
const EMPTY_PAGES = /^about:(blank|newtab|home)([?#].*)?$/i;


// the address to show on a placeholder, or undefined if the tab is not worth restoring
export function placeholderTarget(url) {

	if (typeof url != 'string') return undefined;

	url = url.trim();

	if (url.length == 0 || url.length > MAX_URL_LENGTH) return undefined;
	if (/[\u0000-\u001f]/.test(url))                    return undefined;
	if (!PLACEHOLDER_SCHEMES.test(url))                 return undefined; // data:, javascript:, blob: and garbage are skipped
	if (EMPTY_PAGES.test(url))                          return undefined;
	if (/^about:reader/i.test(url))                     return undefined;

	return url;
}

// base: the extension's base URL (browser.runtime.getURL('/'))
export function placeholderUrl(base, url, title) {
	const params = new URLSearchParams();
	params.set('url', url);
	params.set('title', String(title || '').slice(0, MAX_TITLE_LENGTH));
	return base + PLACEHOLDER_PATH + '?' + params.toString();
}

// {url, title} of a placeholder page URL, or undefined if it isn't one
export function parsePlaceholder(pageUrl) {

	if (typeof pageUrl != 'string' || !pageUrl.startsWith('moz-extension:')) return undefined;

	let parsed;
	try {
		parsed = new URL(pageUrl);
	} catch (e) {
		return undefined;
	}

	if (parsed.pathname != '/' + PLACEHOLDER_PATH) return undefined;

	const url = parsed.searchParams.get('url');
	if (!url) return undefined;

	return {url: url, title: parsed.searchParams.get('title') || ''};
}

// the url and title to store for a tab: a placeholder gives its original ones
export function originalOf(tab) {
	return parsePlaceholder(tab.url) || {url: tab.url, title: tab.title};
}
