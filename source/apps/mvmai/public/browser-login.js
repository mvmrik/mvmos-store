(async function () {
  await window.mvmOS?.i18nReady;
  const notice = document.getElementById('browser-login-notice');
  const approve = document.getElementById('browser-login-approve');
  const t = window.t;
  const fields = new URLSearchParams(location.search);
  const state = fields.get('state') || '';
  const parent = fields.get('parent') || '';
  const challenge = fields.get('challenge') || '';
  if (window.parent === window || !/^[0-9a-f]{64}$/.test(state) || !/^[0-9a-f]{64}$/.test(challenge)) {
    notice.textContent = t('mvmai_browser_error');
    return;
  }
  const redirectToLogin = () => {
    const next = new URL('/pub/apphub/', location.origin);
    next.searchParams.set('return', location.pathname + location.search);
    location.replace(next);
  };
  try {
    const token = localStorage.getItem('apphub_token');
    if (!token) { redirectToLogin(); return; }
    const headers = {'X-Pub-Token': token, 'Content-Type': 'application/json'};
    const response = await fetch('/api/pub/apphub/me', {headers});
    if (response.status === 401) { redirectToLogin(); return; }
    if (!response.ok) throw new Error('profile');
    const profile = await response.json();
    const showProfile = () => {
      notice.textContent = t('mvmai_browser_authorize', {name: profile.display_name || profile.username});
      approve.textContent = t('mvmai_browser_allow');
    };
    showProfile();
    window.mvmOS?.onLangChange?.(showProfile);
    approve.hidden = false;
    approve.onclick = async () => {
      approve.disabled = true;
      try {
        const response = await fetch('/pub/mvmai/browser/authorize', {
          method: 'POST', headers, body: JSON.stringify({challenge, parent}),
        });
        if (response.status === 401) { redirectToLogin(); return; }
        if (!response.ok) throw new Error('authorize');
        const result = await response.json();
        window.parent.postMessage({
          source: 'mvmos-public-app', appId: 'mvmai', action: 'mvmai-login-grant',
          state, grant: result.grant,
        }, parent);
      } catch (_) {
        notice.textContent = t('mvmai_browser_error');
        approve.disabled = false;
      }
    };
  } catch (_) {
    notice.textContent = t('mvmai_browser_error');
  }
})();
