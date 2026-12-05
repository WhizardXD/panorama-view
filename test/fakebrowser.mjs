// Minimal fake of the Firefox WebExtension APIs used by Panorama View's background page,
// including native tab group semantics (groups contiguous, empty groups removed).

function ev() {
	const ls = [];
	return {
		listeners: ls,
		addListener: (f) => ls.push(f),
		removeListener: (f) => { const i = ls.indexOf(f); if (i >= 0) ls.splice(i, 1); },
		hasListener: (f) => ls.includes(f),
		fire: (...a) => { for (const f of [...ls]) setTimeout(() => f(...a), 0); },
	};
}

const clone = (o) => JSON.parse(JSON.stringify(o));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// setTabValueDelay: ms before a sessions.setTabValue write becomes visible (a busy session store)
export function makeBrowser({nativeGroups = true, setTabValueDelay = 0} = {}) {
	let nextTabId = 1, nextWinId = 1, nextGroupId = 100;
	const tabs = [];          // ordered: per window by index
	const windows = new Map(); // id -> {id}
	const groups = new Map();  // native groups id -> {id, windowId, title, color, collapsed}
	const tabValues = new Map(), winValues = new Map();
	const storage = {};
	const log = [];

	const viewURL = 'moz-extension://x/panorama/view.html';

	function winTabs(w) { return tabs.filter(t => t.windowId == w); }
	function reindex() {
		for (const w of windows.keys()) winTabs(w).forEach((t, i) => t.index = i);
	}
	function pub(t) {
		const o = {id: t.id, windowId: t.windowId, index: t.index, url: t.url, title: t.title, pinned: t.pinned,
			hidden: t.hidden, active: t.active, lastAccessed: t.lastAccessed, cookieStoreId: 'firefox-default', discarded: false, highlighted: t.active};
		if (nativeGroups) o.groupId = t.groupId;
		if (t.openerTabId != undefined) o.openerTabId = t.openerTabId;
		return o;
	}
	function cleanupGroups() {
		for (const [id, g] of groups) {
			if (!tabs.some(t => t.groupId == id)) {
				groups.delete(id);
				b.tabGroups.onRemoved.fire(clone(g), {isWindowClosing: false});
			}
		}
	}
	function setGroup(t, gid) {
		if (t.groupId == gid) return;
		t.groupId = gid;
		// keep groups contiguous: move tab to the end of its group block
		if (gid != -1) {
			const i = tabs.indexOf(t); tabs.splice(i, 1);
			let last = -1;
			tabs.forEach((x, j) => { if (x.groupId == gid) last = j; });
			if (last == -1) {
				// append at end of window
				let lastW = -1; tabs.forEach((x, j) => { if (x.windowId == t.windowId) lastW = j; });
				tabs.splice(lastW + 1, 0, t);
			} else tabs.splice(last + 1, 0, t);
			reindex();
		}
		b.tabs.onUpdated.fire(t.id, {groupId: gid}, pub(t), 'groupId');
	}

	const b = {
		_log: log, _tabs: tabs, _windows: windows, _groups: groups, _tabValues: tabValues, _winValues: winValues, _storage: storage,
		runtime: {
			id: '{60e27487-c779-464c-8698-ad481b718d5f}',
			getURL: (p) => 'moz-extension://x/' + p.replace(/^\//, ''),
			onMessage: ev(),
			sendMessage: async (...a) => { log.push(['msg', a[a.length - 1]]); },
		},
		i18n: {getMessage: (k) => k == 'defaultGroupName' ? 'Unnamed' : k},
		storage: {local: {
			get: async (k) => k == undefined ? clone(storage) : (k in storage ? {[k]: clone(storage[k])} : {}),
			set: async (o) => { const changes = {}; for (const k in o) { changes[k] = {newValue: clone(o[k])}; storage[k] = clone(o[k]); } b.storage.onChanged.fire(changes, 'local'); },
			remove: async (k) => { delete storage[k]; },
		}, onChanged: ev()},
		sessions: {
			getTabValue: async (id, k) => clone((tabValues.get(id) || {})[k] ?? null) ?? undefined,
			setTabValue: async (id, k, v) => { if (setTabValueDelay) await sleep(setTabValueDelay); if (!tabs.find(t => t.id == id)) throw Error('no tab ' + id); const o = tabValues.get(id) || {}; o[k] = clone(v); tabValues.set(id, o); },
			getWindowValue: async (id, k) => clone((winValues.get(id) || {})[k] ?? null) ?? undefined,
			setWindowValue: async (id, k, v) => { const o = winValues.get(id) || {}; o[k] = clone(v); winValues.set(id, o); },
		},
		windows: {
			getAll: async (q = {}) => [...windows.values()].map(w => q.populate ? {id: w.id, tabs: winTabs(w.id).map(pub)} : {id: w.id}),
			getCurrent: async () => ({id: [...windows.keys()][0]}),
			get: async (id, q = {}) => {
				if (!windows.has(id)) throw Error('Invalid window ID: ' + id);
				const o = {id, incognito: !!windows.get(id).incognito};
				if (q.populate) o.tabs = winTabs(id).map(pub);
				return o;
			},
			create: async () => { const w = b._addWindow(); return {id: w, tabs: winTabs(w).map(pub)}; },
			onCreated: ev(), onRemoved: ev(),
		},
		tabs: {
			query: async (q = {}) => {
				let r = tabs.slice();
				if (q.windowId != undefined) r = r.filter(t => t.windowId == q.windowId);
				if (q.currentWindow) r = r.filter(t => t.windowId == [...windows.keys()][0]);
				if (q.active != undefined) r = r.filter(t => t.active == q.active);
				if (q.url) r = r.filter(t => t.url == q.url);
				return r.map(pub);
			},
			get: async (id) => { const t = tabs.find(t => t.id == id); if (!t) throw Error('no tab'); return pub(t); },
			create: async (info = {}) => {
				const w = info.windowId ?? [...windows.keys()][0];
				const t = {id: nextTabId++, windowId: w, url: info.url ? b.runtime.getURL(info.url) : 'about:blank', title: '', pinned: !!info.pinned, hidden: false, active: false, lastAccessed: Date.now(), groupId: -1};
				if (info.url && info.url.startsWith('/panorama')) t.url = viewURL;
				if (info.url && info.url.includes('://')) t.url = info.url; // absolute URL
				if (info.openerTabId != undefined) {
					if (!tabs.find(x => x.id == info.openerTabId && x.windowId == w)) throw Error('Invalid openerTabId');
					t.openerTabId = info.openerTabId;
				}
				tabs.push(t); reindex();
				if (info.active) { for (const x of winTabs(w)) x.active = false; t.active = true; }
				b.tabs.onCreated.fire(pub(t));
				return pub(t);
			},
			update: async (id, info) => {
				// no tab ID: the active tab of the current window
				if (typeof id == 'object') { info = id; id = winTabs([...windows.keys()][0]).find(t => t.active)?.id; }
				const t = tabs.find(t => t.id == id);
				if (info.active) { for (const x of winTabs(t.windowId)) x.active = false; t.active = true; t.hidden = false; t.lastAccessed = Date.now(); b.tabs.onActivated.fire({tabId: id, windowId: t.windowId}); }
				return pub(t);
			},
			remove: async (ids) => {
				ids = [].concat(ids);
				for (const id of ids) { const i = tabs.findIndex(t => t.id == id); if (i >= 0) { const [t] = tabs.splice(i, 1); b.tabs.onRemoved.fire(id, {windowId: t.windowId}); } }
				reindex(); cleanupGroups();
			},
			move: async (ids, info) => {
				ids = [].concat(ids);
				const moved = ids.map(id => tabs.find(t => t.id == id));
				for (const t of moved) tabs.splice(tabs.indexOf(t), 1);
				const w = info.windowId ?? moved[0].windowId;
				const wt = winTabs(w);
				let at = (info.index == -1 || info.index >= wt.length) ? (tabs.indexOf(wt[wt.length - 1]) + 1) : tabs.indexOf(wt[info.index]);
				tabs.splice(at, 0, ...moved);
				for (const t of moved) t.windowId = w;
				reindex();
				// Firefox: a tab dropped between two tabs of a group joins it
				for (const t of moved) {
					const prev = tabs[tabs.indexOf(t) - 1], next = tabs[tabs.indexOf(t) + 1];
					let g = -1;
					if (prev && next && prev.groupId != -1 && prev.groupId == next.groupId) g = prev.groupId;
					if (t.groupId != g) { t.groupId = g; b.tabs.onUpdated.fire(t.id, {groupId: g}, pub(t)); }
				}
				cleanupGroups();
				return moved.map(pub);
			},
			hide: async (ids) => { for (const id of [].concat(ids)) { const t = tabs.find(t => t.id == id); if (t && !t.active && !t.pinned) t.hidden = true; } },
			show: async (ids) => { for (const id of [].concat(ids)) { const t = tabs.find(t => t.id == id); if (t) t.hidden = false; } },
			captureTab: async () => '',
			onCreated: ev(), onUpdated: ev(), onRemoved: ev(), onActivated: ev(), onAttached: ev(), onDetached: ev(), onMoved: ev(),
		},
		menus: {create: () => {}, onClicked: ev(), onShown: ev(), onHidden: ev()},
		commands: {onCommand: ev()},
		browserAction: {onClicked: ev()},
	};

	if (nativeGroups) {
		b.tabs.group = async ({tabIds, groupId, createProperties}) => {
			const ts = [].concat(tabIds).map(id => tabs.find(t => t.id == id));
			for (const t of ts) if (t.pinned) t.pinned = false;
			let g;
			if (groupId == undefined) {
				g = {id: nextGroupId++, windowId: createProperties?.windowId ?? ts[0].windowId, title: '', color: 'blue', collapsed: false};
				groups.set(g.id, g);
				b.tabGroups.onCreated.fire(clone(g));
			} else {
				g = groups.get(groupId);
				if (!g) throw Error('No group with id: ' + groupId);
			}
			for (const t of ts) setGroup(t, g.id);
			cleanupGroups();
			log.push(['group', ts.map(t => t.id), g.id]);
			return g.id;
		};
		b.tabs.ungroup = async (ids) => {
			for (const id of [].concat(ids)) { const t = tabs.find(t => t.id == id); if (t) setGroup(t, -1); }
			cleanupGroups();
		};
		b.tabGroups = {
			TAB_GROUP_ID_NONE: -1,
			query: async (q = {}) => [...groups.values()].filter(g => q.windowId == undefined || g.windowId == q.windowId).map(clone),
			get: async (id) => clone(groups.get(id)),
			update: async (id, u) => {
				const g = groups.get(id); if (!g) throw Error('no group');
				Object.assign(g, u);
				log.push(['gupdate', id, u]);
				b.tabGroups.onUpdated.fire(clone(g));
				return clone(g);
			},
			move: async () => {},
			onCreated: ev(), onUpdated: ev(), onRemoved: ev(), onMoved: ev(),
		};
	}

	b._addWindow = () => {
		const id = nextWinId++;
		windows.set(id, {id});
		const t = {id: nextTabId++, windowId: id, url: 'about:home', title: 'home', pinned: false, hidden: false, active: true, lastAccessed: Date.now(), groupId: -1};
		tabs.push(t); reindex();
		b.windows.onCreated.fire({id});
		return id;
	};
	b._addTab = (windowId, props = {}) => {
		const t = Object.assign({id: nextTabId++, windowId, url: 'https://example.com/' + nextTabId, title: 't', pinned: false, hidden: false, active: false, lastAccessed: Date.now() - 1000, groupId: -1}, props);
		tabs.push(t); reindex();
		return t;
	};
	b._userGroup = (tabIds, groupId, title) => {
		// user action in tab strip (not through extension API logs)
		const ts = tabIds.map(id => tabs.find(t => t.id == id));
		let g;
		if (groupId == undefined) {
			g = {id: nextGroupId++, windowId: ts[0].windowId, title: title || '', color: 'green', collapsed: false};
			groups.set(g.id, g); b.tabGroups.onCreated.fire(clone(g));
		} else g = groups.get(groupId);
		for (const t of ts) setGroup(t, g.id);
		cleanupGroups();
		return g.id;
	};
	// user opens a link in a new tab: Firefox puts it right after the opener and,
	// if the opener is in a native group, into that group
	b._userOpenLink = (openerTabId, props = {}) => {
		const opener = tabs.find(t => t.id == openerTabId);
		const t = Object.assign({id: nextTabId++, windowId: opener.windowId, url: 'https://example.com/link' + nextTabId, title: 'link', pinned: false, hidden: false, active: false, lastAccessed: Date.now(), groupId: (nativeGroups && !opener.pinned) ? opener.groupId : -1, openerTabId}, props);
		tabs.splice(tabs.indexOf(opener) + 1, 0, t); reindex();
		if (t.active) { for (const x of winTabs(t.windowId)) if (x != t) x.active = false; }
		b.tabs.onCreated.fire(pub(t));
		if (t.active) b.tabs.onActivated.fire({tabId: t.id, windowId: t.windowId});
		return t;
	};
	b._userUpdateGroup = (id, u) => { const g = groups.get(id); Object.assign(g, u); b.tabGroups.onUpdated.fire(clone(g)); };

	// user closes a window: Firefox keeps its tabs, native groups and session
	// values in "Recently closed windows" (returned here)
	b._closeWindow = (windowId) => {
		const closed = {
			values: clone(winValues.get(windowId) || {}),
			groups: [...groups.values()].filter(g => g.windowId == windowId).map(clone),
			tabs: winTabs(windowId).map(t => ({id: t.id, url: t.url, title: t.title, pinned: t.pinned, hidden: t.hidden, active: t.active,
				lastAccessed: t.lastAccessed, groupId: t.groupId, values: clone(tabValues.get(t.id) || {})})),
		};
		for (const t of winTabs(windowId)) {
			tabs.splice(tabs.indexOf(t), 1);
			tabValues.delete(t.id);
			b.tabs.onRemoved.fire(t.id, {windowId, isWindowClosing: true});
		}
		for (const g of closed.groups) {
			groups.delete(g.id);
			b.tabGroups.onRemoved.fire(clone(g), {isWindowClosing: true});
		}
		windows.delete(windowId); winValues.delete(windowId);
		reindex();
		b.windows.onRemoved.fire(windowId);
		return closed;
	};

	// "Restore closed window": a new window with new window, tab and native
	// group IDs. The session values are readable either before the events fire
	// (valuesFirst) or only `valuesDelay` ms after them.
	// Returns the new window ID and the new tab IDs in the closed tabs' order.
	b._restoreWindow = (closed, {valuesFirst = false, valuesDelay = 50} = {}) => {
		const id = nextWinId++;
		windows.set(id, {id});
		const groupIds = new Map(); // old native ID -> new native ID
		for (const g of closed.groups) {
			const ng = Object.assign(clone(g), {id: nextGroupId++, windowId: id});
			groups.set(ng.id, ng); groupIds.set(g.id, ng.id);
		}
		const restored = closed.tabs.map(c => {
			const t = {id: nextTabId++, windowId: id, url: c.url, title: c.title, pinned: c.pinned, hidden: c.hidden, active: c.active,
				lastAccessed: c.lastAccessed, groupId: nativeGroups && c.groupId != -1 ? groupIds.get(c.groupId) : -1};
			tabs.push(t);
			return t;
		});
		reindex();
		const setValues = () => {
			winValues.set(id, clone(closed.values));
			closed.tabs.forEach((c, i) => tabValues.set(restored[i].id, clone(c.values)));
		};
		if (valuesFirst) setValues(); else setTimeout(setValues, valuesDelay);
		b.windows.onCreated.fire({id});
		for (const t of restored) b.tabs.onCreated.fire(pub(t));
		if (nativeGroups) for (const g of closed.groups) b.tabGroups.onCreated.fire(clone(groups.get(groupIds.get(g.id))));
		const active = restored.find(t => t.active);
		if (active) b.tabs.onActivated.fire({tabId: active.id, windowId: id});
		return {w: id, tabIds: restored.map(t => t.id)};
	};
	b._sleep = sleep;
	return b;
}
