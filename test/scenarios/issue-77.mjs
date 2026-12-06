// #77: the backup file format is documented in docs/backup-format.md and
// docs/backup-format.schema.json. A backup made by backup.create() must
// match it. The checker below handles just the keywords the schema uses.

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setup, b, boot, existingPanorama, SRC} from '../lib.mjs';

const schema = JSON.parse(readFileSync(new URL('../../docs/backup-format.schema.json', import.meta.url), 'utf8'));

const typeOf = (v) => v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;

// returns a list of problems
function check(value, s, path = '$') {
	if (s.$ref) return check(value, s.$ref.split('/').slice(1).reduce((o, k) => o[k], schema), path);
	let errors = [];
	if ('const' in s && value !== s.const) errors.push(`${path}: expected ${JSON.stringify(s.const)}`);
	if (s.enum && !s.enum.includes(value)) errors.push(`${path}: ${JSON.stringify(value)} not in enum`);
	if (s.type && typeOf(value) != s.type) return errors.concat(`${path}: expected ${s.type}, got ${typeOf(value)}`);
	if (s.type == 'object') {
		for (const key of s.required || []) {
			if (!(key in value)) errors.push(`${path}.${key}: missing`);
		}
		for (const [key, sub] of Object.entries(s.properties || {})) {
			if (key in value) errors = errors.concat(check(value[key], sub, `${path}.${key}`));
		}
	}
	if (s.type == 'array') {
		value.forEach((item, i) => { errors = errors.concat(check(item, s.items, `${path}[${i}]`)); });
	}
	return errors;
}

export const scenarios = {
	async checkerCatchesErrors() {
		const ok = {file: {type: 'panoramaView', version: 2}, windows: [{tabGroups: [{title: 'A', rect: {x: 0, y: 0, w: 0.5, h: 0.5}, tabs: [{url: 'https://a.example/'}]}]}]};
		assert.deepEqual(check(ok, schema), []);
		const bad = structuredClone(ok);
		bad.file.version = 1;
		bad.windows[0].tabGroups[0].color = 'magenta';
		delete bad.windows[0].tabGroups[0].rect.w;
		bad.windows[0].tabGroups[0].tabs[0].url = 5;
		assert.equal(check(bad, schema).length, 4, check(bad, schema).join('\n'));
	},

	async createMatchesDocumentedFormat() {
		setup();
		const {w} = existingPanorama();
		const pinned = b._addTab(w);
		pinned.pinned = true;
		await boot();
		const backup = await import(SRC + 'backup.js');
		const created = JSON.parse(JSON.stringify(await backup.create())); // as written to a file
		assert.deepEqual(check(created, schema), []);

		assert.deepEqual(created.file, {type: 'panoramaView', version: 2});
		assert.equal(created.windows.length, 1);
		const win = created.windows[0];
		assert.deepEqual(Object.keys(win).sort(), ['pinnedTabs', 'tabGroups']);
		assert.deepEqual(win.tabGroups.map(g => g.title), ['Work', 'Fun', 'Empty', 'Solo'], 'oldest group first');
		assert.deepEqual(win.tabGroups.map(g => g.tabs.length), [3, 2, 0, 1]);
		for (const group of win.tabGroups) {
			assert.deepEqual(Object.keys(group.rect).sort(), ['h', 'w', 'x', 'y']);
			for (const tab of group.tabs) assert.deepEqual(Object.keys(tab).sort(), ['cookieStoreId', 'title', 'url']);
		}
		assert.equal(win.pinnedTabs.length, 1);
		assert.equal(win.pinnedTabs[0].cookieStoreId, 'firefox-default');
	},
};
