// Issues #78, #20: search tabs in the overview. Tests the matching and
// ranking of the overview's search (search.js), and that the page has the
// search box and strings that view.search.js uses.

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalize, parseQuery, indexEntry, score, search, step, MAX_URL_LENGTH} from '../../src/panorama/js/search.js';

let nextId = 1;
function tab(title, url = 'https://example.com/', extra = {}) {
	const id = nextId++;
	return {id, index: id, title, url, pinned: false, groupId: 0, ...extra};
}

function find(tabs, query) {
	return search(tabs.map(indexEntry), query);
}

export const scenarios = {
	async normalizesCaseAndDiacritics() {
		assert.equal(normalize('Café CRÈME Ångström'), 'cafe creme angstrom');
		assert.equal(normalize(undefined), '');
		assert.equal(normalize(null), '');
		assert.deepEqual(parseQuery('  Foo   bar\tFOO '), ['foo', 'bar']);
		assert.deepEqual(parseQuery('   '), []);

		const tabs = [tab('Café de Flore'), tab('Crème brûlée recipe'), tab('Coffee')];
		assert.deepEqual(find(tabs, 'cafe'), [tabs[0].id]);
		assert.deepEqual(find(tabs, 'CAFÉ'), [tabs[0].id]);
		assert.deepEqual(find(tabs, 'creme brulee'), [tabs[1].id]);
	},

	async allWordsInAnyOrder() {
		const tabs = [
			tab('Mozilla Firefox release notes'),
			tab('Firefox add-ons'),
			tab('Release notes of something else'),
		];
		assert.deepEqual(find(tabs, 'notes firefox'), [tabs[0].id], 'every word, any order');
		assert.deepEqual(find(tabs, 'firefox notes release'), [tabs[0].id]);
		assert.deepEqual(new Set(find(tabs, 'firefox')), new Set([tabs[0].id, tabs[1].id]));
		assert.deepEqual(find(tabs, 'firefox chrome'), [], 'a missing word means no match');
		assert.deepEqual(find(tabs, ''), [], 'an empty query matches nothing');
		assert.deepEqual(find(tabs, 'fox'), [tabs[0].id, tabs[1].id], 'words are substrings');
	},

	async matchesTheUrl() {
		const tabs = [
			tab('Welcome', 'https://www.wikipedia.org/wiki/Main_Page'),
			tab('Some page', 'https://example.com/search?q=panorama%20view'),
			tab('Résumé', 'https://example.com/r%C3%A9sum%C3%A9'),
			tab('Inbox', 'https://mail.example.org/inbox'),
		];
		assert.deepEqual(find(tabs, 'wikipedia'), [tabs[0].id], 'host name');
		assert.deepEqual(find(tabs, 'main_page'), [tabs[0].id], 'path');
		assert.deepEqual(find(tabs, 'panorama view'), [tabs[1].id], 'percent-encoded URL is decoded');
		assert.deepEqual(find(tabs, 'example.com/resume'), [tabs[2].id], 'decoded and without diacritics');
		assert.deepEqual(find(tabs, 'inbox mail.example'), [tabs[3].id], 'title and URL words together');
		assert.deepEqual(find([tab('Broken', 'https://example.com/%E0%A4%A')], 'broken').length, 1, 'malformed URL does not throw');
	},

	async ordering() {
		const urlOnly    = tab('Something', 'https://example.com/git/');
		const hostOnly   = tab('Something else', 'https://git.example.com/');
		const inTitle    = tab('Learn digital things');   // "git" inside a word
		const wordStart  = tab('How to use git well');    // "git" starts a word
		const titleStart = tab('Git book');               // the title starts with it
		const other      = tab('Unrelated');
		const tabs = [urlOnly, hostOnly, inTitle, wordStart, titleStart, other];

		assert.deepEqual(find(tabs, 'git'), [titleStart.id, wordStart.id, inTitle.id, hostOnly.id, urlOnly.id]);

		// equal scores keep the tab order
		const a = tab('Docs A', 'https://a.example/', {index: 7});
		const b = tab('Docs B', 'https://b.example/', {index: 3});
		const c = tab('Docs C', 'https://c.example/', {index: 5});
		assert.deepEqual(find([a, b, c], 'docs'), [b.id, c.id, a.id]);

		// the query as a phrase ranks first
		const phrase    = tab('Tab groups for Firefox');
		const scattered = tab('Groups of people who like a tab');
		assert.deepEqual(find([scattered, phrase], 'tab groups'), [phrase.id, scattered.id]);
	},

	async everyKindOfTab() {
		// pinned tabs and tabs of every group (the shown one and hidden ones) are searched
		const tabs = [
			tab('Calendar', 'https://calendar.example/', {pinned: true, groupId: -1}),
			tab('Calendar notes', 'https://notes.example/', {groupId: 3}),
			tab('Team calendar', 'https://team.example/', {groupId: 9}),
		];
		assert.deepEqual(new Set(find(tabs, 'calendar')), new Set(tabs.map(t => t.id)));
		const entry = indexEntry(tabs[0]);
		assert.equal(entry.pinned, true);
		assert.equal(entry.groupId, -1);
	},

	async longUrlsAreCut() {
		const data = 'data:text/plain,' + 'a'.repeat(100000) + 'needle';
		const entry = indexEntry(tab('Data', data));
		assert.ok(entry.url.length <= MAX_URL_LENGTH);
		assert.equal(score(entry, ['needle']), 0);
	},

	async stepWraps() {
		assert.equal(step(-1, 0, 1), -1, 'no results');
		assert.equal(step(-1, 3, 1), 0);
		assert.equal(step(-1, 3, -1), 2);
		assert.equal(step(0, 3, 1), 1);
		assert.equal(step(2, 3, 1), 0, 'wraps forward');
		assert.equal(step(0, 3, -1), 2, 'wraps back');
		assert.equal(step(5, 3, 1), 0, 'out of range starts again');
	},

	async fastWithThousandsOfTabs() {
		const words = ['alpha', 'beta', 'gamma', 'delta', 'news', 'mail', 'docs', 'video', 'shop', 'forum'];
		const tabs = [];
		for (let i = 0; i < 10000; i++) {
			tabs.push(tab(`${words[i % 10]} page ${i} ${words[(i * 7) % 10]}`, `https://${words[(i * 3) % 10]}.example.com/item/${i}?ref=${words[i % 7]}`));
		}
		const t0 = performance.now();
		const entries = tabs.map(indexEntry);
		const t1 = performance.now();
		let hits;
		for (const query of ['n', 'ne', 'new', 'news', 'news p', 'news pa', 'news page 12']) {
			hits = search(entries, query);
		}
		const t2 = performance.now();
		assert.ok(hits.length > 0);
		assert.ok(t1 - t0 < 1000, `indexing 10000 tabs took ${t1 - t0} ms`);
		assert.ok((t2 - t1) / 7 < 100, `a search over 10000 tabs took ${(t2 - t1) / 7} ms`);
	},

	async pageHasTheSearchBox() {
		const root = new URL('../../src/', import.meta.url);
		const view = readFileSync(new URL('panorama/view.html', root), 'utf8');
		assert.match(view, /<div id="search"[^>]*hidden/, 'search box, hidden at first');
		for (const part of ['<input type="search"', 'class="count"', 'class="hidden-matches"', '<ul>']) {
			assert.ok(view.includes(part), part);
		}
		assert.ok(!view.includes('<!--div id="search"'), 'no longer commented out');

		const messages = JSON.parse(readFileSync(new URL('_locales/en/messages.json', root), 'utf8'));
		for (const key of ['pvSearchPlaceholder', 'pvSearchCount', 'pvSearchNoMatches', 'pvSearchHiddenMatches']) {
			assert.ok(messages[key]?.message, key);
		}
	},
};
