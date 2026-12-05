'use strict';

import * as theme from '/common/theme.js'

// shown in place of an address Firefox doesn't let add-ons open (#121)
// everything is set with textContent, the address is never made a link

const params = new URL(window.location.href).searchParams;
const url    = params.get('url')   || '';
const title  = params.get('title') || '';

document.title = title || url;

document.getElementById('title').textContent = title || url;
document.getElementById('url').textContent   = url;
document.getElementById('explanation').textContent = browser.i18n.getMessage('placeholderExplanation');

const copy = document.getElementById('copy');
copy.textContent = browser.i18n.getMessage('placeholderCopy');
copy.addEventListener('click', async() => {
	try {
		await navigator.clipboard.writeText(url);
		copy.textContent = browser.i18n.getMessage('placeholderCopied');
	} catch (error) {
		console.error(error);
	}
});

browser.storage.local.get('themeOverride').then(storage => {
	theme.set(storage.themeOverride);
	browser.theme.onUpdated.addListener(({newTheme}) => theme.set(storage.themeOverride, newTheme));
});
