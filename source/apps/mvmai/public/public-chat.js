(async function () {
  const root = document.getElementById('mvmai-root');
  const needLogin = () => {
    const next = location.pathname + location.search + location.hash;
    location.replace('/pub/apphub/?return=' + encodeURIComponent(next));
  };
  const token = localStorage.getItem('apphub_token');
  if (!token) { needLogin(); return; }

  const extension = window.parent !== window && new URLSearchParams(location.search).get('ext') === '1'
    ? {proof: '', link: null} : null;
  if (extension) {
    let verification = 0;
    window.addEventListener('message', async event => {
      if (event.source !== window.parent ||
          !/^(?:chrome-extension:\/\/[a-p]{32}|moz-extension:\/\/[0-9a-f-]{36})$/.test(event.origin)) return;
      const message = event.data;
      if (message?.source !== 'mvmos-extension' || message.appId !== 'mvmai') return;
      const reply = (action, data) => window.parent.postMessage(
        {source: 'mvmos-public-app', appId: 'mvmai', action, ...data}, event.origin);
      if (message.type === 'mvmai-browser-proof') {
        const check = ++verification;
        extension.proof = '';
        extension.link = null;
        extension.current = undefined;
        if (!message.proof) {
          root.dispatchEvent(new Event('mvmai-browser-change'));
          return;
        }
        try {
          const response = await fetch('/pub/mvmai/browser/status', {
            headers: {'X-Pub-Token': token, 'X-MvmAI-Browser': message.proof},
          });
          if (check !== verification) return;
          if (response.status === 401) { needLogin(); return; }
          if (response.status === 403) {
            reply('mvmai-session-mismatch', {proof: message.proof});
          } else if (response.ok) {
            extension.proof = message.proof;
            extension.link = () => reply('mvmai-link-tab', {proof: message.proof});
            root.dispatchEvent(new Event('mvmai-browser-change'));
            reply('mvmai-session-ready', {proof: message.proof});
          }
        } catch (_) {
          reply('mvmai-retry-proof', {proof: message.proof});
        }
      } else if (message.type === 'mvmai-browser-current' && extension.proof && message.proof === extension.proof) {
        extension.current = message.tab;
        root.dispatchEvent(new Event('mvmai-browser-change'));
      } else if (message.type === 'mvmai-browser-challenge') {
        try {
          const response = await fetch('/pub/mvmai/browser/authorize', {
            method: 'POST',
            headers: {'X-Pub-Token': token, 'Content-Type': 'application/json'},
            body: JSON.stringify({challenge: message.challenge, parent: event.origin}),
          });
          if (response.status === 401) { needLogin(); return; }
          if (!response.ok) return;
          const {grant} = await response.json();
          reply('mvmai-login-grant', {state: message.state, grant});
        } catch (_) {}
      } else if (message.type === 'mvmai-browser-error') {
        root.dispatchEvent(new Event('mvmai-browser-error'));
      }
    });
    window.parent.postMessage({source: 'mvmos-public-app', appId: 'mvmai', action: 'ready'}, '*');
  }
  await window.mvmOS?.i18nReady;
  MvmaiWidget.mount(root, {onNeedLogin: needLogin, browserExtension: extension});
})();
