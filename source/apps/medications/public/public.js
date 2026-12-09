(async () => {
  await window.mvmOS?.i18nReady;
  const root = document.getElementById('medications-root');
  const login = () => location.replace('/pub/apphub/?return=' + encodeURIComponent(location.href));
  if (!localStorage.getItem('apphub_token')) return login();
  document.title = MedicationsWidget.t('title');
  MedicationsWidget.mount(root, { publicView: true, onNeedLogin: login,
    eventId: new URLSearchParams(location.search).get('event') });
})();
