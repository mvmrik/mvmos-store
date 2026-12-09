(function () {
  const withSettings = () => AppStore.openWindow({ section: 'my-apps', appId: 'medications' });
  let loaded;
  function load() {
    if (!loaded) {
      const add = file => new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = window.asset('/apps/medications/' + file);
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      });
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = window.asset('/apps/medications/medications.css');
      if (!document.querySelector('link[href="' + css.href.replace(location.origin, '') + '"]')) document.head.append(css);
      loaded = add('i18n.js').then(() => add('widget.js')).catch(error => {
        loaded = null;
        throw error;
      });
    }
    return loaded;
  }

  mvmOS.registerApp({
    id: 'medications',
    name: 'Medications',
    icon: '💊',
    category: 'Health & Fitness',
    requires_apphub: true,
    appSettings: true,
    onAppSettings: withSettings,
    async renderSettingsExtra(container) {
      await load();
      await window.MedicationsWidget.renderSettings(container);
    },
    async saveSettingsExtra(container) {
      await load();
      await window.MedicationsWidget.saveSettings(container);
    },
    async launch() {
      await load();
      mvmOS.createWindow({
        id: 'medications',
        title: window.MedicationsWidget.t('title'),
        width: 1040,
        height: 760,
        appSettings: true,
        onAppSettings: withSettings,
        onMount(body) {
          body.style.padding = '0';
          const mount = window.MedicationsWidget.mount(body);
          const observer = new MutationObserver(() => {
            if (body.isConnected) return;
            observer.disconnect();
            mount.destroy();
          });
          observer.observe(document.body, { childList: true, subtree: true });
        },
      });
    },
  });
})();
