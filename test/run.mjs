// Runs Panorama View's background page against a simulated Firefox API.
//   node --import ./test/register.mjs test/run.mjs                (all scenarios)
//   node --import ./test/register.mjs test/run.mjs migrate        (one scenario)
//   node --import ./test/register.mjs test/run.mjs issue-149.mjs  (one file)
//
// Scenarios live in test/scenarios/*.mjs; each file exports `scenarios`, an
// object of async functions that start with setup() and throw on failure.

import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

import {dump} from './lib.mjs';

const dir   = new URL('./scenarios/', import.meta.url);
const files = readdirSync(dir).filter(file => file.endsWith('.mjs')).sort();

let all = [];
for (const file of files) {
	const {scenarios} = await import(new URL(file, dir).href);
	for (const [name, run] of Object.entries(scenarios)) all.push({file, name, run});
}

const arg = process.argv[2];
const single = all.filter(s => s.name == arg || `${s.file}:${s.name}` == arg);

if (single.length == 1) {
	try {
		await single[0].run();
		console.log('PASS', arg);
		process.exit(0);
	} catch (error) {
		console.log(dump());
		console.log('FAIL', arg, error);
		process.exit(1);
	}
}

if (single.length > 1) {
	console.log(`"${arg}" is ambiguous, use file:name`);
	process.exit(1);
}

// each scenario needs fresh modules, so run each one in its own process
const selected = arg ? all.filter(s => s.file == arg) : all;
if (selected.length == 0) {
	console.log(`no scenario or file "${arg}"`);
	process.exit(1);
}

let failed = 0;
for (const s of selected) {
	const result = spawnSync(process.execPath, ['--import', fileURLToPath(new URL('./register.mjs', import.meta.url)), fileURLToPath(import.meta.url), `${s.file}:${s.name}`], {encoding: 'utf8', timeout: 60000});
	const passed = result.status == 0;
	if (!passed) failed++;
	console.log(passed ? 'PASS' : 'FAIL', `${s.file}:${s.name}`);
	if (!passed) console.log(result.stdout, result.stderr);
}
console.log(`${selected.length - failed}/${selected.length} passed`);
process.exit(failed ? 1 : 0);
