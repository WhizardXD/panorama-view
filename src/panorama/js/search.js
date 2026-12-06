'use strict';

// Tab search in the overview (upstream issues 78 and 20): matching and ranking.
// No DOM or browser API here, so it can be tested in Node.
//
// A query is split into words. A tab matches when every word is found in its
// title or URL, in any order, ignoring case and diacritics ("cafe" finds
// "Café"). Each word is a plain substring, so "wiki" finds "wikipedia.org".

// data: URLs can be megabytes long; only their start is worth searching
export const MAX_URL_LENGTH = 2048;

const COMBINING_MARKS = /[̀-ͯ]/g;
const WORD_CHAR       = /[\p{L}\p{N}]/u;

// lower case, without diacritics
export function normalize(text) {
	if (text == undefined) return '';
	return String(text).normalize('NFD').replace(COMBINING_MARKS, '').toLowerCase();
}

// "Foo  bar foo" -> ['foo', 'bar']
export function parseQuery(query) {
	return [...new Set(normalize(query).split(/\s+/).filter(Boolean))];
}

function hostOf(url) {
	const match = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?([^/?#:]*)/.exec(url);
	return match ? match[1].replace(/^www\./, '') : '';
}

// What the search needs to know about a tab, normalized once (when the search
// opens, or when the tab changes) rather than on every key press.
export function indexEntry(tab) {
	let url = String(tab.url || '');
	if (url.length > MAX_URL_LENGTH) url = url.slice(0, MAX_URL_LENGTH);
	try { url = decodeURI(url); } catch (e) { /* malformed URI: search it as it is */ }
	url = normalize(url);

	return {
		id:      tab.id,
		index:   Number.isFinite(tab.index) ? tab.index : 0,
		pinned:  !!tab.pinned,
		groupId: tab.groupId,
		title:   normalize(tab.title),
		url:     url,
		host:    hostOf(url),
	};
}

// does `word` start a word in `text` (at the start, or after a non letter/digit)?
function startsWord(text, word) {
	let at = text.indexOf(word);
	while (at != -1) {
		if (at == 0 || !WORD_CHAR.test(text[at - 1])) return true;
		at = text.indexOf(word, at + 1);
	}
	return false;
}

// Score of one entry for the words of a query: 0 when a word is missing.
// Per word: start of a word in the title 8, elsewhere in the title 4, in the
// host name 3, elsewhere in the URL 1. The whole query as a phrase in the
// title adds 4, and a title that starts with it another 4.
export function score(entry, words) {
	if (words.length == 0) return 0;

	let total = 0;
	for (const word of words) {
		if (entry.title.includes(word)) {
			total += startsWord(entry.title, word) ? 8 : 4;
		} else if (entry.host.includes(word)) {
			total += 3;
		} else if (entry.url.includes(word)) {
			total += 1;
		} else {
			return 0;
		}
	}

	const phrase = words.join(' ');
	if (entry.title.startsWith(phrase)) {
		total += 8;
	} else if (words.length > 1 && entry.title.includes(phrase)) {
		total += 4;
	}
	return total;
}

// IDs of the matching entries, best first; equal scores keep the tab order.
export function search(entries, query) {
	const words = Array.isArray(query) ? query : parseQuery(query);
	if (words.length == 0) return [];

	const hits = [];
	for (const entry of entries) {
		const value = score(entry, words);
		if (value > 0) hits.push({entry, value});
	}
	hits.sort((a, b) => (b.value - a.value) || (a.entry.index - b.entry.index) || (a.entry.id - b.entry.id));
	return hits.map(hit => hit.entry.id);
}

// Move a selection through `count` results, wrapping around at both ends.
export function step(current, count, delta) {
	if (count <= 0) return -1;
	if (current < 0 || current >= count) return delta < 0 ? count - 1 : 0;
	return ((current + delta) % count + count) % count;
}
