(() => {
  let loadApp;
  async function ready() {
    loadApp ||= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = window.asset('/apps/weather/weather.js');
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    }).catch(error => {
      loadApp = null;
      throw error;
    });
    await loadApp;
    await WeatherApp.load();
  }

  // The same scene as the app, drawn by the desktop as a widget or a live wallpaper. It follows the
  // Apps Hub profile: signing in or out redraws it, and without a profile there is nothing to show.
  function surface(kind) {
    return {
      async mount(container) {
        await ready();
        let view;
        const events = new AbortController();
        const draw = () => {
          view?.destroy();
          view = null;
          container.replaceChildren();
          if (!AppHub.getToken()) {
            if (kind === 'widget') {
              const hint = document.createElement('div');
              hint.style.cssText = 'display:grid;place-items:center;height:100%;font-size:2rem';
              hint.textContent = '🌦️';
              container.append(hint);
            }
            return;
          }
          view = WeatherApp.mount(container, {surface: kind});
        };
        draw();
        const changed = () => draw();
        window.addEventListener('apphub_login', changed, {signal: events.signal});
        window.addEventListener('apphub_logout', changed, {signal: events.signal});
        return {destroy() { events.abort(); view?.destroy(); container.replaceChildren(); }};
      }
    };
  }
  mvmOS.registerSurface('weather', {
    widget: {sizes: ['s', 'm', 'l'], defaultSize: 'm', aspect: 1.1, mount: (container, options) => surface('widget').mount(container, options)},
    wallpaper: surface('wallpaper'),
    screensaver: surface('screensaver')
  });
  mvmOS.registerApp({
    id: 'weather',
    name: 'Weather',
    icon: '🌦️',
    category: 'Utilities',
    requires_apphub: true,
    appSettings: true,
    onAppSettings() { AppStore.openWindow({section: 'my-apps', appId: 'weather'}); },
    async launch() {
      const token = AppHub.getToken();
      try {
        await ready();
      } catch (error) {
        console.error('Weather', error);
        return;
      }
      if (AppHub.getToken() !== token) return;
      let view;
      const events = new AbortController();
      const accountChanged = () => {
        if (AppHub.getToken() !== token) Desktop.closeWindow('weather');
      };
      mvmOS.createWindow({
        id: 'weather',
        title: WeatherApp.title(),
        icon: '🌦️',
        width: 1050,
        height: 760,
        appSettings: true,
        onAppSettings() { AppStore.openWindow({section: 'my-apps', appId: 'weather'}); },
        onMount(body) {
          body.style.padding = '0';
          window.addEventListener('apphub_logout', accountChanged, {signal: events.signal});
          window.addEventListener('apphub_login', accountChanged, {signal: events.signal});
          window.addEventListener('storage', event => {
            if (event.key === 'apphub_token') accountChanged();
          }, {signal: events.signal});
          view = WeatherApp.mount(body);
        },
        onClose() {
          events.abort();
          view?.destroy();
        }
      });
    }
  });
})();
