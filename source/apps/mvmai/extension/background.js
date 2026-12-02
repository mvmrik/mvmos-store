/* The worker is the only extension context that talks to mvmAI. */
const api = globalThis.browser || globalThis.chrome;
const config = globalThis.MVM_EXTENSION_CONFIG;
const jobs = new Map();
const linkedTabs = new Map();
let connection;
let activeTabId;
let focusVersion = 0;
let activation = 0;
let stateVersion = 0;

function originOf(url) {
  try {
    const parsed = new URL(url);
    return ['https:', 'http:'].includes(parsed.protocol) ? parsed.origin : '';
  } catch (_) {
    return '';
  }
}

async function settings() {
  const values = await api.storage.local.get({server_url: config.initialServer, browserDevice: null});
  const server = originOf(values.server_url);
  if (!server || (!server.startsWith('https://') && !/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(server))) {
    throw new Error('server');
  }
  return {server, device: values.browserDevice?.server === server ? values.browserDevice : null};
}

function send(conn, value) {
  if (conn === connection && conn.socket.readyState === WebSocket.OPEN) {
    conn.socket.send(JSON.stringify(value));
  }
}

function reportTabs(conn = connection) {
  if (!conn?.tabStateReady) return;
  const active = linkedTabs.get(activeTabId);
  const tabs = [...linkedTabs.values()].map(({shareId, origin, title}) => ({id: shareId, origin, title}));
  send(conn, {type: 'tabs', tabs, active_tab: active?.shareId || '', scope: conn.scope});
  send(conn, {type: 'tab', origin: active?.origin || '', scope: conn.scope});
}

async function activeBrowserTab() {
  const [tab] = await api.tabs.query({active: true, lastFocusedWindow: true});
  return tab;
}

async function refreshActiveTab() {
  const version = ++focusVersion;
  const tab = await activeBrowserTab();
  if (version !== focusVersion) return;
  activeTabId = tab?.id;
  reportTabs();
}

function saveTabs() {
  return api.storage.session.set({browserTabs: [...linkedTabs.values()]});
}

function tabBadge(tabId, shared) {
  if (shared) api.action.setBadgeBackgroundColor({tabId, color: '#137443'}).catch(() => {});
  const text = shared ? (jobs.size ? '✓!' : '✓') : null;
  api.action.setBadgeText({tabId, text}).catch(() => {});
}

function updateBadge() {
  api.action.setBadgeText({text: jobs.size ? '!' : ''}).catch(() => {});
  for (const {id} of linkedTabs.values()) tabBadge(id, !!connection?.scope);
}

async function connect(grant) {
  const {server, device} = await settings();
  if (!grant && connection?.server === server) return connection.ready;
  if (!grant && !device) return null;
  if (connection) connection.socket.close();
  const socket = new WebSocket(server.replace(/^http/, 'ws') + '/pub/mvmai/browser/connect');
  const conn = {socket, server, scope: '', name: '', ready: null};
  connection = conn;
  conn.ready = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { reject(new Error('offline')); socket.close(); }, 6000);
    const ping = setInterval(() => send(conn, {type: 'ping'}), 15000);
    socket.onopen = () => send(conn, grant ? {type: 'grant', ...grant} : {type: 'auth', token: device.token});
    socket.onmessage = async (event) => {
      if (conn !== connection) return;
      const data = JSON.parse(event.data);
      if (data.type === 'ready') {
        const scope = conn.scope = data.scope;
        conn.name = data.name;
        conn.popupProof = data.popup_proof;
        if (data.token) {
          await detach();
          await api.storage.local.set({browserDevice: {server, token: data.token, name: data.name}});
        }
        const version = stateVersion;
        const {browserTabs, browserTab} = await api.storage.session.get(['browserTabs', 'browserTab']);
        const stillReady = () => conn === connection && conn.scope === scope && version === stateVersion;
        if (!stillReady()) return;
        const saved = browserTabs ?? (browserTab ? [{...browserTab, shareId: newShareId()}] : []);
        linkedTabs.clear();
        for (const target of saved) {
          if (!stillReady()) return;
          if (target.scope !== scope || target.server !== server) {
            tabBadge(target.id, false);
            stopMonitoring(target);
            continue;
          }
          linkedTabs.set(target.id, target);
          try {
            const tab = await checkedTab(target);
            await inject(tab.id, watchConsole, [target.key], 'MAIN');
            target.title = tab.title?.slice(0, 250) || '';
          } catch (_) {
            if (linkedTabs.get(target.id) === target) linkedTabs.delete(target.id);
            tabBadge(target.id, false);
          }
        }
        if (!stillReady()) return;
        await saveTabs();
        if (!stillReady()) return;
        conn.tabStateReady = true;
        await refreshActiveTab();
        updateBadge();
        clearTimeout(timeout);
        resolve(conn);
      } else if (data.type === 'error') {
        reject(new Error(data.error));
        if (data.error === 'device') {
          await api.storage.local.remove('browserDevice');
          await detach();
        }
        socket.close();
      } else if (data.type === 'selection') {
        conn.scope = data.scope;
        jobs.clear();
        await detach();
      } else if (data.type === 'detach' && data.scope === conn.scope) {
        const target = sharedTab(data.tab_id);
        if (target) await detach(target);
        reportTabs(conn);
        send(conn, {type: 'detached', tab_id: data.tab_id, scope: data.scope});
      } else if (data.type === 'cancel') {
        jobs.delete(data.job);
        updateBadge();
      } else if (data.type === 'call' && conn.scope && data.scope === conn.scope) {
        handleCall(conn, data);
      }
    };
    socket.onclose = async (event) => {
      clearTimeout(timeout);
      clearInterval(ping);
      reject(new Error('offline'));
      if (connection !== conn) return;
      connection = null;
      jobs.clear();
      if (event.code === 4000) {
        await api.storage.local.remove('browserDevice');
        await detach();
      }
      updateBadge();
    };
  });
  return conn.ready;
}

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function beginLogin() {
  const {server} = await settings();
  const state = hex(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  await api.storage.session.set({browserLogin: {server, state, verifier, expires: Date.now() + 300_000}});
  return {state, challenge};
}

async function finishLogin(message) {
  const {browserLogin: attempt} = await api.storage.session.get('browserLogin');
  if (!attempt || message.state !== attempt.state || attempt.expires <= Date.now() ||
      typeof message.grant !== 'string' || (await settings()).server !== attempt.server) {
    throw new Error('login');
  }
  await api.storage.session.remove('browserLogin');
  await connect({grant: message.grant, verifier: attempt.verifier});
}

function newShareId() {
  return crypto.randomUUID().replaceAll('-', '');
}

function sharedTab(shareId) {
  return [...linkedTabs.values()].find(tab => tab.shareId === shareId);
}

async function checkedTab(expected) {
  if (!expected || linkedTabs.get(expected.id) !== expected) throw new Error('tab_required');
  const tab = await api.tabs.get(expected.id);
  if (!tab.url || originOf(tab.url) !== expected.origin || linkedTabs.get(expected.id) !== expected) {
    throw new Error('tab_changed');
  }
  return tab;
}

async function inject(tabId, func, args = [], world = 'ISOLATED', documentId) {
  const target = documentId ? {tabId, documentIds: [documentId]} : {tabId};
  const [entry] = await api.scripting.executeScript({target, func, args, world});
  if (!entry) throw new Error('tab_required');
  return entry;
}

function watchConsole(secret) {
  if (Object.hasOwn(window, secret)) return;
  const items = [];
  const cleanups = [];
  Object.defineProperty(window, secret, {value: {items, stop() {
    cleanups.forEach(cleanup => cleanup());
    delete window[secret];
  }}, configurable: true});
  function record(level, args) {
    const message = args.map(value => {
      if (typeof value === 'string') return value.slice(0, 1000);
      if (value instanceof Error) return String(value.stack || value.message).slice(0, 1000);
      if (value === null || typeof value !== 'object') return String(value).slice(0, 1000);
      return '[object]';
    }).join(' ').slice(0, 1200);
    items.push({level, message});
    if (items.length > 50) items.shift();
  }
  for (const level of ['debug', 'log', 'info', 'warn', 'error']) {
    const original = console[level];
    const wrapped = function (...args) {
      if (Object.hasOwn(window, secret)) {
        try { record(level, args); } catch (_) {}
      }
      return original.apply(this, args);
    };
    console[level] = wrapped;
    cleanups.push(() => { if (console[level] === wrapped) console[level] = original; });
  }
  const onError = event => record('error', [event.error || event.message]);
  const onRejection = event => record('error', [event.reason]);
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  cleanups.push(() => window.removeEventListener('error', onError));
  cleanups.push(() => window.removeEventListener('unhandledrejection', onRejection));
}

function pageSnapshot() {
  function selector(el) {
    const chain = [];
    while (el && chain.length < 20) {
      if (el.id) {
        const unique = '#' + CSS.escape(el.id);
        if (document.querySelectorAll(unique).length === 1) {
          chain.unshift(unique);
          return chain.join(' > ').slice(0, 500);
        }
      }
      const parent = el.parentElement;
      const name = el.localName;
      const index = parent ? Array.from(parent.children).filter(sibling => sibling.localName === name).indexOf(el) + 1 : 1;
      chain.unshift(name + ':nth-of-type(' + index + ')');
      el = parent;
    }
    return chain.join(' > ').slice(0, 500);
  }
  const controls = [];
  for (const el of document.querySelectorAll('button,a[href],input,textarea,select,[role=button],[contenteditable=true]')) {
    if (!el.getClientRects().length || el.matches('input[type=password],input[type=hidden]')) continue;
    const label = el.getAttribute('aria-label') || el.labels?.[0]?.innerText ||
      el.innerText || el.getAttribute('placeholder') || '';
    controls.push({tag: el.localName, label: label.trim().slice(0, 160), selector: selector(el)});
    if (controls.length === 45) break;
  }
  return {title: document.title.slice(0, 250), origin: location.origin,
    text: (document.body?.innerText || '').slice(0, 13000), controls};
}

function pageAction(action, selector, text, approved) {
  let matches;
  try { matches = document.querySelectorAll(selector); } catch (_) { return {error: 'selector'}; }
  if (matches.length !== 1) return {error: 'selector'};
  const el = matches[0];
  if (!el.getClientRects().length || el.matches(':disabled,[aria-disabled=true],input[type=password],input[type=file],input[type=hidden]')) {
    return {error: 'target'};
  }
  const filling = action === 'fill';
  const field = el.matches('textarea,input:is([type=text],[type=search],[type=email],[type=url],[type=tel],[type=number],:not([type]))');
  if (filling && ((!field && !el.isContentEditable) || el.readOnly)) return {error: 'target'};
  if (!filling && !el.matches('button,a[href],input,select,[role=button],[role=link],[tabindex]')) return {error: 'target'};
  const targetUrl = el.closest('a[href]')?.href || el.form?.action || '';
  if (targetUrl && !/^https?:/i.test(targetUrl)) return {error: 'target'};
  const label = el.getAttribute('aria-label') || el.labels?.[0]?.innerText ||
    (filling ? el.getAttribute('placeholder') : el.innerText) || el.localName;
  const reference = {label: label.trim().slice(0, 240), url: targetUrl.slice(0, 2048),
    tag: el.localName, origin: location.origin, documentStart: performance.timeOrigin};
  if (!approved) return {reference};
  if (Object.keys(reference).some(key => approved[key] !== reference[key])) return {error: 'target'};
  if (!filling) el.click();
  else {
    el.focus();
    if (field) {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
    } else el.textContent = text;
    el.dispatchEvent(new Event('input', {bubbles: true}));
    el.dispatchEvent(new Event('change', {bubbles: true}));
  }
  return {ok: true};
}

async function handleCall(conn, data) {
  const {job, call} = data;
  function result(value) { send(conn, {type: 'result', job, result: value}); }
  const version = stateVersion;
  try {
    if (call.action === 'open_tab') {
      const url = new URL(call.url);
      if (!originOf(url.href) || url.username || url.password) return result({error: 'url'});
      jobs.set(job, {conn, call, reference: {url: url.href}, expires: Date.now() + 85000});
    } else {
      const active = (call.active_only || call.tab_id === undefined) ? await activeBrowserTab() : null;
      const target = call.tab_id === undefined ? linkedTabs.get(active?.id) : sharedTab(call.tab_id);
      if (call.active_only && target?.id !== active?.id) return result({error: 'tab_changed'});
      const tab = await checkedTab(target);
      if (call.action === 'read') {
        const entry = await inject(tab.id, pageSnapshot);
        await checkedTab(target);
        return result({...entry.result, tab_id: target.shareId});
      }
      if (call.action === 'console') {
        const entry = await inject(tab.id, key => Array.from(window[key]?.items || []).slice(-50), [target.key], 'MAIN');
        await checkedTab(target);
        return result({entries: entry.result, origin: target.origin, tab_id: target.shareId});
      }
      if (call.action === 'screenshot') {
        if (!tab.active) return result({error: 'tab_not_visible'});
        const before = activation;
        const image = await api.tabs.captureVisibleTab(tab.windowId, {format: 'jpeg', quality: 65});
        if (!(await checkedTab(target)).active || activation !== before || image.length > 2_500_000) {
          return result({error: 'screenshot_unavailable'});
        }
        return result({image, origin: target.origin, tab_id: target.shareId});
      }
      const entry = await inject(tab.id, pageAction, [call.action, call.selector, call.text, null]);
      await checkedTab(target);
      if (!entry.result.reference) return result(entry.result);
      jobs.set(job, {conn, call, target, documentId: entry.documentId,
        reference: entry.result.reference, expires: Date.now() + 85000});
    }
    if (version !== stateVersion || conn !== connection || data.scope !== conn.scope) {
      jobs.delete(job);
      return result({error: 'tab_changed'});
    }
    updateBadge();
  } catch (error) {
    result({error: ['tab_required', 'tab_changed'].includes(error.message) ? error.message : 'browser_operation_failed'});
  }
}

async function review(job, approved) {
  const pending = jobs.get(job);
  if (!pending || pending.expires <= Date.now()) return;
  jobs.delete(job);
  updateBadge();
  const {conn, call, reference, target, documentId} = pending;
  let result = {error: 'declined'};
  if (approved && conn === connection && conn.socket.readyState === WebSocket.OPEN) {
    try {
      if (call.action === 'open_tab') {
        await api.tabs.create({url: reference.url});
        result = {ok: true, url: reference.url};
      } else {
        const tab = await checkedTab(target);
        const entry = await inject(tab.id, pageAction, [call.action, call.selector, call.text, reference], 'ISOLATED', documentId);
        result = entry.result;
      }
    } catch (_) {
      result = {error: 'tab_changed'};
    }
  }
  send(conn, {type: 'result', job, result});
}

async function stopMonitoring(tab) {
  if (!tab) return;
  try { await inject(tab.id, key => window[key]?.stop(), [tab.key], 'MAIN'); } catch (_) {}
}

async function detach(target) {
  if (target && linkedTabs.get(target.id) !== target) return;
  if (!target) stateVersion++;
  const removed = target ? [target] : [...linkedTabs.values()];
  for (const tab of removed) {
    linkedTabs.delete(tab.id);
    tabBadge(tab.id, false);
  }
  for (const [job, pending] of jobs) {
    if (!target || pending.target === target) {
      jobs.delete(job);
      send(pending.conn, {type: 'result', job, result: {error: 'tab_changed'}});
    }
  }
  reportTabs();
  updateBadge();
  await saveTabs();
  await Promise.all(removed.map(stopMonitoring));
}

async function handlePopup(message) {
  if (message.type === 'status') {
    await connect().catch(() => null);
  } else if (message.type === 'begin-login') {
    return beginLogin();
  } else if (message.type === 'finish-login') {
    await finishLogin(message);
  } else if (message.type === 'link') {
    const conn = await connect();
    if (!conn?.scope || conn.popupProof !== message.proof) throw new Error('login');
    const scope = conn.scope;
    const version = stateVersion;
    const tab = await activeBrowserTab();
    if (!tab?.id || !originOf(tab.url)) throw new Error('tab_required');
    const origin = originOf(tab.url);
    const existing = linkedTabs.get(tab.id);
    if (existing?.origin !== origin) {
      if (existing) await detach(existing);
      const target = {id: tab.id, origin, scope, server: conn.server,
        shareId: newShareId(), key: '__mvmai_' + newShareId(), title: ''};
      try {
        await inject(tab.id, watchConsole, [target.key], 'MAIN');
        const current = await activeBrowserTab();
        if (conn !== connection || conn.scope !== scope || version !== stateVersion ||
            current?.id !== tab.id || originOf(current.url) !== origin || linkedTabs.has(tab.id)) {
          throw new Error('tab_changed');
        }
        target.title = current.title?.slice(0, 250) || '';
        linkedTabs.set(tab.id, target);
      } catch (error) {
        await stopMonitoring(target);
        throw error;
      }
      updateBadge();
      await saveTabs();
    }
    await refreshActiveTab();
  } else if (message.type === 'detach') {
    await detach();
  } else if (message.type === 'unlink') {
    const conn = await connect().catch(() => null);
    if (conn) send(conn, {type: 'unlink'});
    await detach();
    await api.storage.local.remove('browserDevice');
    if (conn) conn.socket.close();
  } else if (message.type === 'review') {
    if (!connection?.popupProof || connection.popupProof !== message.proof) throw new Error('login');
    await review(message.job, message.approved === true);
  }
  const {device} = await settings();
  const active = await activeBrowserTab();
  const origin = originOf(active?.url);
  return {paired: !!device, proof: connection?.popupProof || '',
    current: origin ? {origin, title: active.title?.slice(0, 250) || ''} : null,
    jobs: [...jobs].filter(([, value]) => value.expires > Date.now()).map(([id, value]) => ({
      id, action: value.call.action, text: value.call.text, title: value.target?.title, ...value.reference
    }))};
}

api.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.url !== api.runtime.getURL('popup.html')) return false;
  handlePopup(message).then(reply, error => reply({error: error.message}));
  return true;
});

api.tabs.onActivated.addListener(() => {
  activation++;
  refreshActiveTab().catch(() => {});
});
api.windows.onFocusChanged.addListener(() => refreshActiveTab().catch(() => {}));
api.tabs.onRemoved.addListener(tabId => {
  const target = linkedTabs.get(tabId);
  if (target) detach(target).catch(() => {});
});
api.tabs.onUpdated.addListener(async (tabId, change) => {
  const target = linkedTabs.get(tabId);
  if (!target || !(change.url || change.status || change.title !== undefined)) return;
  try {
    if (change.url && originOf(change.url) !== target.origin) throw new Error('tab_changed');
    const tab = await checkedTab(target);
    if (change.status) await inject(tabId, watchConsole, [target.key], 'MAIN');
    if (linkedTabs.get(tabId) === target) {
      const title = tab.title?.slice(0, 250) || '';
      if (title !== target.title) {
        target.title = title;
        reportTabs();
        await saveTabs();
      }
    }
  } catch (_) {
    if (change.url || change.status === 'complete') await detach(target);
  }
});

api.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.server_url) return;
  connection?.socket.close();
  detach().catch(() => {});
});
api.alarms.onAlarm.addListener(() => { connect().catch(() => {}); });
// Firefox event pages receive an extension event ahead of their idle timeout.
api.alarms.create('mvmai-browser', {periodInMinutes: config.browser === 'firefox' ? 0.25 : 0.5});
connect().catch(() => {});
