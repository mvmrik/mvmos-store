# mvmOS Developer Guide

Apps for mvmOS are written in JavaScript and registered via the global `mvmOS` object. Each app consists of a `manifest.json`, a `public/` folder holding everything the browser loads (`main.js`, an optional `style.css`), a `db.json` (if it uses a database), and optionally server code (`api.py`) — see [App structure](#app-structure) below.

---

## Application documentation

Keep documentation for each Store app in `docs/apps/<app-id>.md` in this repository, with a link from `docs/README.md`. Application features, settings, workflows and integration examples belong here. Core documentation covers platform behavior and shared interfaces only; changing a Store app does not require a Core documentation update or Core version bump. These documentation files are maintained separately from the installable app archive.

## App structure

```
apps/<app-id>/
  manifest.json   — metadata
  store.json      — the long store listing for mvmos.org
  premium.json    — premium feature list (only if the app has premium)
  db.json         — database schema (optional)
  data.db         — the app's own SQLite database (optional)
  api.py          — server code (optional)
  desktop.py      — desktop routes, when api.py grows too big (optional)
  app_api.py      — functions other apps, Automations and the External API may call (optional)
  scheduler.py    — background logic run every minute (optional)
  mp_game.py      — server side of a Game Hub game (games only)
  premium/        — premium code, never in the public zip (optional)
  public/         — the only web-reachable folder
    main.js       — logic
    style.css     — styles (optional)
    i18n.js       — the app's translations, in all nine languages
```

The official Store repository keeps this same tree under `source/apps/<app-id>/` (and `source/backend/apps/<app-id>/` for the rare app with a system backend), plus one versioned zip per app in `apps/<category>/`, listed in that category's `manifest.json`. Release zips are built with `make-zip.sh`, never by hand.

An app lives entirely inside its own folder, and **that folder is all it can touch** — core mvmOS, other apps and the system are off limits, enforced at runtime (see [Folder isolation](#folder-isolation--enforced)). Whatever it needs from mvmOS it asks the [Platform API](#platform-api) for.

The one exception is an app that must genuinely reach the system — `subprocess`, system files, a local service. That code goes in `backend/apps/<app-id>/backend.py`, and installing such an app [asks the user for their password](#backendappsapp-id--the-exception).

---

## manifest.json

```json
{
  "id": "my-app",
  "name": "My App",
  "icon": "🚀",
  "category": "Utilities",
  "tags": ["notes", "planning"],
  "version": "1.0.0",
  "min_core_version": "0.5.12",
  "description": "App description.",
  "entry": "main.js",
  "css": "style.css",
  "settings": [
    { "key": "host", "label": "Host", "type": "text",     "default": "localhost" },
    { "key": "port", "label": "Port", "type": "number",   "default": 8080, "min": 1, "max": 65535 },
    { "key": "user", "label": "User", "type": "text",     "default": "" },
    { "key": "pass", "label": "Pass", "type": "password", "default": "" }
  ]
}
```

| Field | Required | Description |
|-------|----------|-------------|
| `id` | yes | Unique identifier (kebab-case) |
| `name` | yes | Display name |
| `name_i18n` | no | The name in every language, e.g. `{"en": "Calendar", "bg": "Календар", ...}`. Wins over `name` in the Start menu, App Store, Apps Hub, Settings and public pages (mvmOS 1.10.0). Fill all nine languages. |
| `icon` | yes | Emoji icon |
| `icon_image` | no | Your own picture for the icon, a file inside `public/` (`icon.svg`, `.png`, `.webp` or `.jpg`, at most 400 KB). The desktop, Start menu, window titles, taskbar, App Store, Apps Hub and Game Hub show it instead of the emoji; `icon` stays the fallback wherever only an emoji fits, so keep it. An app without `icon_image` is shown exactly as before. Requires mvmOS 1.16.0; Game Hub 1.17.0 adds pictures on its game pages. |
| `category` | yes | App Store category |
| `tags` | no | Array of 1–5 lowercase discovery tags (for example `["notes", "planning"]`). Use short, stable kebab-case terms; tags are for Store search/filters, not extra Start Menu categories. |
| `version` | yes | Semver version |
| `min_core_version` | no | Minimum mvmOS core version required |
| `system_requires` | no | Programs of the Linux system the app needs, an array of ids known to Core (`mysql-client`, `postgresql-client`, `openssh-server`, `openssh-client`, `smartmontools`, `ntfs-3g`, `imagemagick`, `git`, `ping`, `unzip`, `zip`, `tar`, `tmux`, `cron`, `curl`) or objects `{"id", "cmds", "packages": {"apt", "dnf", "pacman", "zypper"}}` of your own. Opening the app first checks them and, when something is missing, shows a window that installs it and then starts the app. A backend that finds a program missing later raises `sys.modules["backend.deps"].missing_dependency("<id>")` (HTTP 424) and the desktop installs it and repeats the request. Requires the Core release that introduced it. |
| `beta` | no | `true` while the app is not ready for people. Its source can be committed to `source/`, but `make-zip.sh` refuses to release it, so it gets no zip and no category entry and neither the App Store nor mvmos.org shows it. An app already released keeps its last released version. Remove the field to release it. |
| `entry` | no | JS file (default: `main.js`) |
| `css` | no | CSS file |
| `settings` | no | Settings shown in App Store (⚙ button) |
| `trayable` | no | `true` if the app supports System Tray |
| `scheduler` | no | Python file for background scheduled logic (e.g. `"scheduler.py"`) |
| `public_url` | no | `"/pub/<app-id>/"` — shows a "Public page" link in the window footer, see [Window footer](#window-footer) |
| `public_chrome` | no | `false` switches off the shared header, footer and theme injection on the public page, see [Theming & text size on public pages](#theming--text-size-on-public-pages) |
| `replaces_widget` | no | A core widget slot the app takes over; `"calendar"` makes the taskbar clock open this app instead of its own calendar popup |
| `credit_features` | no | Apps Hub credit prices the app charges for, `[{id, name, description, unit}]` (credits are a core Premium feature). See [What Apps Hub owns](#what-apps-hub-owns) |
| `multiplayer`, `max_players`, `themed` | no | Game settings, see [Writing a game](#writing-a-game) |
| `gamehub` | no | Game Hub category, translated description, score and metric declarations, and solo ranking rule; see [Statistics](#statistics-say-what-you-measure-game-hub-draws-it). |
| `public_directory` | no | `false` to hide from the Apps Hub public directory card grid even though the app has a public `router` — see [Listing in the public directory](#listing-in-the-public-directory). Default `true`. |
| `public_profile_access` | no | Requires mvmOS 1.17.0. `true` requires the app’s `_can_access_public(user_id)` hook to permit each Apps Hub profile before it can discover or add the app. Missing/failed hooks deny access. Route authorization remains the app’s responsibility; see [Profile-specific visibility](#profile-specific-visibility). |
| `services` | no | Requires mvmOS 1.21.0. Outside services the app uses (`["google_maps"]`); the keys come from Apps Hub, not from the app's settings. See [Service keys](#service-keys). |
| `public_api_only` | no | `true` when the public router is only an endpoint another page calls with the visitor's token (for example a game's statistics fetched from inside Game Hub), not a page of its own. Apps Hub then does not offer the app as a public page to switch on. Needs mvmOS 1.5.0; older cores ignore it. |

### Official Store categories

Use one broad primary category. The official Store currently uses: `Productivity`, `Finance`, `Communication`, `Media`, `Creative`, `Business`, `AI`, `Developer Tools`, `System & Administration`, `Security & Privacy`, `Health & Fitness`, `Utilities`, and `Games`.

Do not create a narrow category for one app. Put the app in the closest broad category and use `tags` for specific capabilities, topics, or audiences.

---

## store.json — the listing on mvmos.org

`manifest.json`'s `description` is the one-paragraph blurb the desktop App Store shows on a card. `store.json` is the long form, and it is what [mvmos.org](https://mvmos.org/store) renders on the app's own page. Core 1.29.0 also reads the localized short and full descriptions and capabilities from this file in the desktop App Store, and localized Premium details from `premium.json`. These texts are fetched from the selected store repository and cached for one hour.

The site reads it straight from this repository (`source/apps/<app-id>/store.json`) — there is no upload step and no admin form. Commit the file and the site picks it up on its next sync. Write the base listing in English and put the other eight languages in the optional `i18n` object. Use the same paragraph breaks and match translated capability, requirement and integration entries to the English entries by position.

```json
{
  "tagline": "One short line under the app name.",
  "description": "Two or three paragraphs, separated by blank lines.\n\nWhat the app is, who it is for, and how it is actually used.",
  "capabilities": [
    "One general capability per line — what the app can do, not every detail.",
    "8–14 lines suits a full app; 3–5 is right for a small one."
  ],
  "requirements": [
    "Anything external the app needs to work — an API key, a service on the machine."
  ],
  "integrations": [
    {
      "app": "budget",
      "name": "Budget",
      "kind": "app_api",
      "direction": "consumes",
      "summary": "Completing a task with a reward writes the amount into a Budget category.",
      "requires": "Budget installed, and its App API enabled in Apps Hub → Settings → App APIs. The switch is off by default."
    }
  ]
}
```

| Field | Required | Description |
|-------|----------|-------------|
| `tagline` | yes | One line, shown under the app name |
| `description` | yes | The long description. `\n\n` separates paragraphs |
| `capabilities` | yes | Array of short capability lines |
| `requirements` | no | External prerequisites. Omit the key when there are none |
| `integrations` | no | Array of integration objects. Omit the key when the app has none |
| `i18n` | no | Localized listing objects keyed by language |

### Writing integrations

The two directions are written differently on purpose:

- **`"direction": "provides"`** — the app does not know who will call it, so keep it generic: *"Lets other apps add amounts to your categories and read the category list."*
- **`"direction": "consumes"`** — name the other app and describe the exact behaviour: *"A shopping list item marked bought is deducted from the Budget category you picked."*

`kind` tells the reader which door the integration goes through, because they are not gated the same way:

| `kind` | What it is | Gated by |
|--------|------------|----------|
| `app_api` | The Apps Hub app-to-app API — `call_app_api()` from server code, or `POST /api/platform/apps/<id>/call` from the frontend. Both end up at the same gate | **Apps Hub → Settings → App APIs, off by default** |
| `gamehub` | Game Hub profiles, sessions, leaderboards and multiplayer rooms | Game Hub installed |
| `http` | A plain HTTP call to another app's desktop API | the other app installed and configured |

Anything with `"kind": "app_api"` **must** say in `requires` that the toggle is off by default and where to switch it on. Otherwise the feature reads as broken on a fresh install.

Use `"app": ""` with `"name": "Any app"` for a `provides` integration that is open to everything, rather than listing every current consumer.

---

## premium.json — apps with a subscription

Only for apps that ship a `premium/` folder. It is a separate file, not a section of `store.json`, because the premium page on mvmos.org pulls just these — per app, without parsing anything else.

```json
{
  "summary": "One line: what a subscription adds to this app.",
  "features": [
    {
      "title": "App widgets in your pages",
      "short": "Embed another app's widget in a site page",
      "description": "Two or three sentences for the app page: what the feature does, and what happens without it."
    }
  ]
}
```

Long Store and Premium descriptions must remain readable: begin with one or two introductory sentences, separate topics with `\n\n`, and use short section titles and `• ` lists when needed. Use plain text, not HTML or Markdown. Verify the rendered desktop and phone pages, because source newlines must survive the template.

`short` is what the premium comparison list shows; `title` and `description` are what the app's own page shows. Both forms are required for every feature — the premium page must never have to shorten a description itself.

Describe what happens **without** a subscription too. The base app always stays whole: the control is present and inert, never missing, and nothing breaks. Saying so in the description is what stops the listing reading as a paywall on a broken app.

### Neither file ships to an install

`make-zip.sh` deletes `store.json` and `premium.json` from the archive it builds. They are listing metadata for the website, not app code — and `_install_from_zip()` routes anything it does not recognise into `apps/<id>/public/`, the one folder that *is* served over HTTP.

The desktop App Store marks Premium apps with 💎 on their card and lists these features on the app's page. It learns that from `"premium": true` on the app's entry in its category manifest and reads the feature list straight from `premium.json` in the store repo — never from mvmos.org. You do not write the flag: `make-zip.sh` sets or removes it from whether `premium.json` exists.

Note also that `.gitignore` excludes `source/apps/*/premium/` **with a trailing slash**: that matches the premium *directory* (subscriber-only code, never in this repo). `premium.json` is a normal committed file and must stay one.

---

## db.json

Defines the SQLite database schema. On install and update the system automatically creates tables and adds new columns. Existing data is never deleted.

```json
{
  "tables": [
    {
      "name": "cfg",
      "columns": [
        { "name": "key",        "type": "TEXT",    "primary": true },
        { "name": "value",      "type": "TEXT" },
        { "name": "updated_at", "type": "TEXT",    "default": null }
      ]
    }
  ]
}
```

| Field | Description |
|-------|-------------|
| `name` | Table name |
| `columns[].name` | Column name |
| `columns[].type` | SQLite type: `TEXT`, `INTEGER`, `REAL`, `BLOB` |
| `columns[].primary` | `true` for PRIMARY KEY |
| `columns[].default` | Default value (optional) |

---

## main.js — registration

```js
mvmOS.registerApp({
  id: 'my-app',
  name: 'My App',
  icon: '🚀',
  category: 'Utilities',
  trayable: true,           // optional — System Tray support
  requires_apphub: true,    // optional — see Apps Hub integration
  file_types: ['myext'],    // optional — extensions (no dot) this app opens
  openFile(path) { ... },   // required with file_types — File Manager hands the file here
  settings: [               // must match manifest.json
    { key: 'host', label: 'Host', type: 'text', default: 'localhost' },
  ],
  launch() {
    mvmOS.createWindow({
      id: 'my-app',
      title: 'My App',
      icon: '🚀',
      width: 800,
      height: 600,
      onMount(body) {
        // body is the DOM element inside the window
        body.innerHTML = '<p>Hello!</p>';
      },
    });
  },
});
```

`file_types` + `openFile(path)` register the app as the default for those extensions when no built-in handler claims them (mvmOS 1.8.0). Double-clicking such a file in File Manager or on the desktop calls `openFile`, the app appears in **Open with** for them, and the user can change the default in **Settings → Default apps**. When the app is uninstalled its types fall back to their default. From Core 1.22.0, an extension with competing handlers including an installed Store app opens the chooser until the person saves a default.

Inside `registerApp` the definition also gets `this.storage` — a per-app wrapper over the browser's `localStorage` (`get`, `set`, `remove`), namespaced by the app id. It is per browser, not per server; use the database for anything that must follow the user.

---

## mvmOS API

### mvmOS.createWindow(opts)

Opens a window.

```js
mvmOS.createWindow({
  id: 'my-app',           // app id
  title: 'My App',        // title
  icon: '🚀',             // emoji for tray icon
  width: 800,             // initial width (px)
  height: 600,            // initial height (px)
  onMount(body) { ... },  // called on open — body is the DOM element
  appSettings: true,      // show gear button in titlebar
  onAppSettings() { ... } // called when gear button is clicked
});
```

From Core 1.22.0, desktop windows of apps registered with `requires_apphub: true` show the profile avatar and a menu for the account, app settings and logout. Their settings move into this menu; other windows keep the gear. Mobile controls retain their previous behavior.

**`appSettings: true` without `onAppSettings`** opens the App Store settings panel for this app directly (same as clicking ⚙ in the App Store listing). This is the standard pattern — define your fields in `manifest.json` and use `appSettings: true` alone.

**`appSettings: true` with `onAppSettings`** calls your custom callback instead. Use this only when you need UI that can't be expressed as manifest settings fields (e.g. dynamic lists). In that case, render the custom UI inside the app window.

---

### mvmOS.iconHTML(app, fallback?)

From mvmOS 1.16.0, returns escaped HTML for an app's picture icon or its emoji.
Pass an app definition with `icon` and `iconImage` (or API metadata with
`icon_image`). The backend resolves a manifest's relative file into a local,
versioned `/apps/<id>/...` URL; do not pass the raw manifest filename here.
Store entries for apps not yet installed keep the emoji. Game Hub 1.17.0
also shows the picture in its library, history and statistics.

---

### mvmOS.dateTimePicker

From mvmOS 1.17.0, Core loads this shared regional date, time and datetime control on the desktop and public app pages. Await `ready()`, then use `create(host, options)` with `type`, canonical `value`, optional `min`/`max`, `label`, `required` and `onChange`. The handle provides `value`, `setValue`, `validate`, `open` and `destroy`. `format`, `fromEpoch` and `toEpoch` use mvmOS regional preferences; nonexistent DST minutes are rejected and repeated minutes select the first occurrence. See the Core README for the complete example and conversion limits. Set `min_core_version` accordingly when using it.

Use the shared `createRange(host, options)` for inclusive date periods in one calendar. `value` is `{from: 'YYYY-MM-DD', to: 'YYYY-MM-DD'}`. `annual: true` uses recurring `MM-DD` endpoints, hides the year, permits February 29 and supports a period crossing New Year. The hidden form input contains JSON, or an empty string when cleared. `formatRange(value, options)` and `formatAnnual('MM-DD', options)` follow the configured day/month order. Await `ready()`, validate before saving and destroy range handles with their view. The range API requires the Core update that introduces it; update `min_core_version` for apps adopting it when preparing that release. See the Core README for the full contract. Do not create app-specific calendars or separate day/month dropdowns.


---

### mvmOS.filePicker and mvmOS.uploader

Core 1.21.0 loads a shared file and folder picker and a shared uploader on the desktop and on public app pages. Use them instead of a hand-made folder browser or a native file input when an app takes files from the server, from a folder shared by another mvmOS, or from the device.

`mvmOS.filePicker.open({mode, sources, accept, server: {roots, start}, shared: {ids, permission}})` asks where the files are, shows only the sources you allow, and returns the chosen files or folder, or `null`. `mode` is `file`, `files`, `folder` or `directory` (a place to save to). Server roots limit where a person can go, always inside what their Linux account may read; a start folder that is gone opens the root. A shared-folder file is not copied: play or read it from the sharing server so the traffic is spent there.

`mvmOS.uploader.choose({mode, accept, destination})` asks what to upload and where, and `mvmOS.uploader.upload({files, destination, extract})` sends files already at hand. `destination` is `{type: 'server', path}` or `{type: 'shared', folderId, path}`. Uploads are split under Cloudflare's limit, queued and shown in one panel where each can be stopped or retried. The options only narrow the window: your `api.py` must check every path again with `sys.modules["backend.filepicker"]` (`resolve_server_path`, `copy_server_file`, `shared_file_url`). Set `min_core_version` to 1.21.0. See the Core README for the full contract.

---

Core 1.22.0 adds `createFolder` to picker options (default enabled for folder and directory modes). The New folder control is available on the server and on shared folders with upload permission; `createFolder: false` hides it. In directory mode the newly created folder is returned immediately.

For in-place libraries, use the Core 1.22.0 server helpers: `folder_files(user, root, extensions, limit)`, `open_server_file(user, root, rel) -> (handle, size)`, `write_beside(user, root, rel, bytes)`, `shared_folder_files(owner, folder_id, base, extensions)`, `shared_read_head(owner, folder_id, path, max_bytes)`, `shared_can_write(owner, folder_id, path)` and `shared_write_beside(owner, folder_id, path, bytes)`. Resolve and authorize a server root first, save its Linux owner, and close each opened handle. Shared files play directly through `shared_file_url`; source permissions are checked again on use. Core 1.23.0 adds `shared_mkdir(owner, folder_id, path)`, `shared_delete(owner, folder_id, path)` (a file or an empty folder) and `shared_upload_file(owner, folder_id, path, local_path)`, which streams a local file in parts; each needs the matching permission on the shared folder. The first two return whether they succeeded; the upload raises when it fails and leaves no partial file behind. From Core 1.23.0, files and folders written into a shared folder are created with modes 644 and 755.

### Direct browser uploads to connected folders

Core 1.26.0 provides `backend.filepicker.shared_upload_ticket(owner, folder_id, path, size, ttl=14400)`. It validates the connected folder’s Linux owner and a relative file path and returns `{base, ticket, path}`. The profile’s browser sends `POST base + '/uploads'` with `{path, size}`, then `PUT base + '/uploads/<id>'` chunks with `X-Upload-Offset`, and can `DELETE` that upload to cancel. Use `X-Upload-Ticket` on every request and omit credentials. The folder secret stays on the server.

The source rechecks upload permission, expiry, recipient origin, exact path and maximum size, including when continuing an existing upload. A ticket cannot list or read other files. Both sides need Core 1.26.0. A guarded optional integration can retain an earlier `min_core_version` when it supplies a working normal-upload fallback for a missing helper or an older sharing server.

### mvmOS.db(appId)

Returns an object for accessing the app's SQLite database.

```js
const db = mvmOS.db('my-app');

// Read
const rows = await db.query('SELECT value FROM cfg WHERE key = ?', ['theme']);

// Write
await db.run('INSERT OR REPLACE INTO cfg (key, value) VALUES (?, ?)', ['theme', 'dark']);
```

| Method | Description |
|--------|-------------|
| `db.query(sql, params)` | Executes SELECT, returns array of rows |
| `db.run(sql, params)` | Executes INSERT/UPDATE/DELETE, returns number of affected rows |

**Apps with their own `api.py`:** every desktop script shares one session, so this door would hand the app's data to any other app's script. If an app has an `api.py` and none of its `public/*.js` files call `mvmOS.db(`, the door is limited to the `cfg` settings table (the one App Store settings use) and everything else is denied. Such an app reads and writes its data through its own routes. Browser SQL for apps and widgets cannot attach another database or use `VACUUM INTO` to create files outside its own database.

---

### mvmOS.notify(title, body, action?, actionLabel?)

Shows a notification in the notification center, for the current user, from the frontend.

```js
mvmOS.notify('Done', 'File saved.');

// With action button
mvmOS.notify('New version', 'v1.2.0 is available.', () => openUpdate(), 'Install');
```

The `action` callback only fires within the browser session that created the notification (it isn't persisted) — it won't run if the user reloads the page and clicks the notification later. If you need the action to survive a reload, notify from the backend instead (see below) and pass `action_app`.

To notify a **different** user (e.g. "someone sent you a message"), or to have the notification survive a page reload, create it from your `backend.py` instead — see [Notifications from your backend](#notifications-from-your-backend) below.

### mvmOS.markNotifsRead(source, ref)

Clears your app's own unread notifications for the current user, matched by `source` + `ref` — the same two values your backend passed to `create_notification()` when it created them. Call this when the user views the underlying content directly, so the notification disappears without them having to open it from the bell icon.

```js
// user opened the conversation with peerId — any pending
// "new message" notification from that specific sender is now stale
mvmOS.markNotifsRead('chat', peerId);
```

This only marks read; it doesn't delete or need to know the notification's id — one call clears every unread notification matching that `source`/`ref` for the current user, which also covers the case where several arrived before the user looked.

---

### mvmOS.openSettings(tab?)

Opens system settings.

```js
mvmOS.openSettings();              // home page with the topic groups
mvmOS.openSettings('defaultapps'); // Default apps
mvmOS.openSettings('about');       // About
```

Tab ids: `display`, `wallpaper`, `screensaver`, `startmenu`, `filemanager`, `defaultapps`, `users`, `sshaccess`, `extapi`, `automations`, `regional`, `system`, `updates`, `backup`, `subscription`, `about`. A category id — `personalization`, `apps`, `accounts`, `connections`, `mvmos` — opens that category's first tab (`system` is both, and opens the System tab).

---

### Dialogs and messages

Use these instead of `alert()`/`confirm()`/`prompt()` — they follow the theme and the language.

```js
await mvmOS.confirm('Delete this item?', { ok: 'Delete', cancel: 'Cancel', danger: true }); // true | false
await mvmOS.prompt('Name', 'placeholder', 'default value');   // string | null
mvmOS.toast('Saved', 'Optional body');                        // short message, not kept in the notification center
await mvmOS.confirmPassword('Confirm', 'Enter your password'); // the typed password | null (checked by the server)
await mvmOS.requireRoot('Title', 'Why it is needed');         // true once the user's sudo password is accepted
```

`requireRoot` gives the window an administrator key that the server checks on every system action; a user who may not use sudo gets an explanation instead of a password field.

### Premium in the desktop window

```js
mvmOS.premiumStatus             // 'premium' | 'free'
mvmOS.premiumGate(el, text)     // keep el visible but locked; a click shows text and opens the Premium dialog
window.addEventListener('premium-changed', () => { /* re-read premiumStatus */ });
```

In the desktop a premium control is always visible and, without a licence, opens the Premium dialog through `premiumGate`. On a public page it simply does not exist. See [Premium features](#premium-features).

### Names and language

```js
mvmOS.lang                      // 'en', 'bg', 'de', 'es', 'fr', 'ja', 'pt-BR', 'ru' or 'zh-CN'
mvmOS.i18nReady                 // Promise, resolves after the first language table loads
mvmOS.onLangChange(fn)          // fn(lang) on every language change
mvmOS.appName(def)              // an app's name in the current language (uses name_i18n)
mvmOS.categoryName('Finance')   // a Store category in the current language
```

---

### mvmOS.initMobileSidebar(body)

Automatically adds a ☰ button in the titlebar on mobile, if `body` contains an element with class `.as-sidebar`. No effect on desktop.

```js
onMount(body) {
  body.innerHTML = `
    <div class="as-sidebar">...</div>
    <div class="main-content">...</div>
  `;
  mvmOS.initMobileSidebar(body);
}
```

---

### mvmOS.system

System information and operations.

#### mvmOS.system.resources()

Returns CPU, memory, disk and hardware info.

```js
const data = await mvmOS.system.resources();
// {
//   cpu_pct: 12.5,          // CPU usage %
//   mem_used: 4294967296,   // used memory (bytes)
//   mem_total: 8589934592,  // total memory (bytes)
//   disk_used: 107374182400,
//   disk_total: 536870912000,
//   cpu_model: 'Intel Core i7-...',
//   cpu_cores: 8,
//   cpu_freq_mhz: 3600,
//   hostname: 'mypc',
//   uptime: 86400,          // seconds
// }
```

#### mvmOS.system.processes()

Returns a list of running processes.

```js
const procs = await mvmOS.system.processes();
// [{ pid: 1234, user: 'martin', cpu: 1.5, mem: 0.8, rss: '120 MB',
//    stat: 'S', command: 'firefox' }, ...]
```

#### mvmOS.system.kill(pid, signal?, sudo_password?)

Sends a signal to a process.

```js
await mvmOS.system.kill(1234);                        // SIGTERM
await mvmOS.system.kill(1234, 'SIGKILL');             // SIGKILL
await mvmOS.system.kill(1234, 'SIGTERM', 'mypasswd'); // with sudo
// → { ok: true } or { error: 'permission_denied' }
```

| Parameter | Default | Description |
|-----------|---------|-------------|
| `pid` | — | Process PID |
| `signal` | `'SIGTERM'` | `'SIGTERM'` or `'SIGKILL'` |
| `sudo_password` | `''` | Sudo password (if required) |

#### mvmOS.system.services()

Returns a list of registered systemd services.

```js
const services = await mvmOS.system.services();
// [{ name: 'nginx', status: 'active', enabled: true, description: '...' }, ...]
```

#### mvmOS.system.serviceAction(name, action, sudo_password?)

Controls a systemd service.

```js
await mvmOS.system.serviceAction('nginx', 'restart');
await mvmOS.system.serviceAction('nginx', 'stop', 'mypasswd');
// → { ok: true, status: 'inactive' } or { error: 'permission_denied' }
```

| `action` | Description |
|----------|-------------|
| `'start'` | Start |
| `'stop'` | Stop |
| `'restart'` | Restart |
| `'enable'` | Enable on boot |
| `'disable'` | Disable on boot |

---

### mvmOS.fs

File system.

#### mvmOS.fs.list(path)

Lists the contents of a directory.

```js
const entries = await mvmOS.fs.list('/home/user/Documents');
// [{ name: 'file.txt', type: 'file', size: 1024, modified: '...' },
//  { name: 'Photos',   type: 'dir',  size: 0,    modified: '...' }, ...]
```

#### mvmOS.fs.read(path)

Reads a text file.

```js
const { content } = await mvmOS.fs.read('/home/user/notes.txt');
```

#### mvmOS.fs.write(path, content)

Writes a text file.

```js
await mvmOS.fs.write('/home/user/notes.txt', 'Hello!');
// → { ok: true }
```

#### mvmOS.fs.delete(path)

Deletes a file or directory.

```js
await mvmOS.fs.delete('/home/user/old-file.txt');
// → { ok: true }
```

#### mvmOS.fs.mkdir(path)

Creates a directory (including parent directories).

```js
await mvmOS.fs.mkdir('/home/user/new-folder');
// → { ok: true }
```

#### mvmOS.fs.rename(from, to)

Renames or moves a file/directory.

```js
await mvmOS.fs.rename('/home/user/old.txt', '/home/user/new.txt');
// → { ok: true }
```

---

## Widgets

Widgets are registered with `mvmOS.registerWidget()` and come in two types:

| type | Where it appears |
|---|---|
| `'desktop'` | Draggable overlay on the desktop, S/M/L sizes |
| `'taskbar'` | Inline in the taskbar; on mobile shown in the clock/calendar popup |

### Desktop widget

```js
mvmOS.registerWidget({
  id:          'my-widget',
  name:        'My Widget',
  icon:        '📊',
  type:        'desktop',
  defaultX:    20,
  defaultY:    80,
  defaultSize: 'm',
  sizes:       ['s', 'm', 'l'],

  init(container, size) {
    // Called once on mount AND again on size change.
    // Always set cssText = (not +=) to avoid style bleed between sizes.
    const w = { s: 180, m: 240, l: 320 }[size] || 240;
    container.style.cssText = `width:${w}px;background:var(--surface);border-radius:10px;color:var(--text)`;
    container.innerHTML = `<div style="padding:12px">Hello at size ${size}</div>`;
  },
});
```

### Taskbar widget

```js
mvmOS.registerWidget({
  id:   'my-taskbar-widget',
  name: 'My Widget',
  icon: '📊',
  type: 'taskbar',

  init(wrap) {
    // wrap is a flex div, height:100%, already in the taskbar.
    wrap.innerHTML = `<span style="padding:0 8px;font-size:.75rem;color:var(--text)">Hello</span>`;
    // Click to open an app:
    wrap.addEventListener('click', () => mvmOS.openApp('my-app'));
  },
});
```

On mobile, taskbar widgets are hidden from the bar and appear in the clock/calendar popup when the user taps the clock.

### One file, two widgets

An app can ship both a desktop and a taskbar widget in a single `widget.js`. Use a guard so the file is safe to reload (re-install, hot-reload):

```js
// apps/my-app/widget.js
(function () {
  if (window._myWidgetRegistered) return;
  window._myWidgetRegistered = true;

  let _lastData = null;   // shared cache — instant display on size change

  async function refresh(container, size) {
    const r = await fetch('/api/apps/my-app/data');
    _lastData = await r.json();
    render(container, _lastData, size);
  }

  mvmOS.registerWidget({
    id: 'my-app-widget', type: 'desktop', sizes: ['s','m','l'], defaultSize: 'm',
    init(container, size) {
      container._built = false;                    // reset on size change
      container.style.cssText = `width:${({s:180,m:240,l:320})[size]}px;...`;
      if (_lastData) render(container, _lastData, size);  // instant — no flash
      refresh(container, size);
      if (container._timer) clearInterval(container._timer);
      container._timer = setInterval(() => refresh(container, size), 60000);
    },
  });

  mvmOS.registerWidget({
    id: 'my-app-taskbar', type: 'taskbar',
    init(wrap) {
      wrap.innerHTML = `...`;
      wrap.addEventListener('click', () => mvmOS.openApp('my-app'));
      setInterval(async () => {
        const r = await fetch('/api/apps/my-app/data');
        _lastData = await r.json();
        renderTaskbar(wrap, _lastData);
      }, 60000);
    },
  });
})();
```

### No-flicker pattern (desktop widgets)

Split DOM building from value updates so refreshes don't recreate the DOM:

```js
function buildSkeleton(container, size) {
  if (container._built) return;
  container._built = true;
  container.innerHTML = `<div id="my-val">—</div>`;
}

function updateValues(container, data) {
  const el = container.querySelector('#my-val');
  if (el) el.textContent = data.value;
}

// In init():
buildSkeleton(container, size);
if (_lastData) updateValues(container, _lastData);
refresh(container, size);
```

Reset `container._built = false` at the top of `init()` — `init` is called again on size change with the same container.

### Widget, live wallpaper and screensaver from an installed app

An installed app can offer a desktop widget, a live wallpaper and a screensaver without any separate widget package. The app's `main.js` registers them; mvmOS lists them by itself (App Store → mvmOS Widgets → Apps, and Settings → Wallpaper → Live theme, Settings → Screensaver → Screensaver from an app) and nothing is downloaded. Requires a core that has `mvmOS.registerSurface` (set `min_core_version` accordingly).

```js
mvmOS.registerSurface('my-app', {
  widget: {            // optional
    sizes: ['s', 'm', 'l'], defaultSize: 'm', aspect: 1.1,   // height = width / aspect
    mount(container, { mode: 'widget', size }) { /* draw into container */ return { destroy() {} }; },
  },
  wallpaper: {         // optional
    mount(container, { mode: 'wallpaper', reducedMotion }) { return { destroy() {}, pause() {}, resume() {} }; },
  },
  screensaver: {       // optional, full screen, destroyed when the screensaver ends
    mount(container, { mode: 'screensaver', reducedMotion }) { return { destroy() {} }; },
  },
});
```

- `mount` may be `async` and must return a handle with `destroy()`; `pause()`/`resume()` are optional (called when the browser tab is hidden).
- The container fills the widget, or the whole desktop behind icons and windows. A wallpaper and a screensaver never receive the mouse or keyboard (any input wakes the desktop); the widget header carries the app's name, and clicking the name (or the context-menu item “Open app”) opens the app, so the surface itself needs no click handling. If an element inside the widget should open the app, call `mvmOS.openApp('my-app')` from it.
- The surface draws the same data as the app for the current Apps Hub profile (`AppHub.getToken()`); redraw on `apphub_login` / `apphub_logout`, and draw nothing useful for a signed-out profile.
- Never ask for permissions (such as location) from a surface: it is mounted at every desktop start.
- Colours follow the theme tokens; where the surface paints its own scene, define its text colours explicitly and check contrast.
- Adding a widget to the desktop is stored like any desktop widget (position and size included); a widget is placed with `mvmOS.addAppWidget(appId)` and removed with `mvmOS.removeAppWidget(appId)`.

### Installing a widget from inside an app

Add a button in the app UI that calls `/api/widgets/install`:

```js
await fetch('/api/widgets/install', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    id:          'my-app-widget',
    name:        'My Widget',
    icon:        '📊',
    category:    'System',
    version:     '1.0.0',
    description: '...',
    widget_type: 'desktop',   // or 'taskbar'
    js_url:      location.origin + '/apps/my-app/widget.js',
  }),
});
```

The backend fetches `js_url`, saves it to `/widgets/<id>/main.js` and registers it in the DB. On next page load the system loads it automatically.

Hot-load immediately after install (no page reload):

```js
window._myWidgetRegistered = false;
const s = document.createElement('script');
s.src = window.asset('/apps/my-app/widget.js');
document.head.appendChild(s);
```

### mvmOS.openApp(id)

Opens an installed app by plugin ID. Safe to call from any widget:

```js
mvmOS.openApp('server-monitor');
```

### window._vosSettings — user preferences

Read-only object with the current user's regional settings. Available in all apps and widgets.

```js
window._vosSettings?.timezone      // IANA timezone, e.g. "Europe/Sofia"
window._vosSettings?.time_format   // "24" or "12"
window._vosSettings?.date_format   // "DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"
window._vosSettings?.week_starts   // "monday" or "sunday"
window._vosSettings?.language      // one of the nine language codes, e.g. "en", "bg", "pt-BR"
```

Updates live when the user changes settings:
```js
window.addEventListener('settings-changed', e => {
  const s = e.detail; // same shape as _vosSettings
});
```

Time formatting pattern (respects user's 12/24h preference):
```js
date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: (window._vosSettings?.time_format === '12') })
```

### mvmOS.onResources(fn)

Subscribes to system resources (CPU, memory, disk) — updated every 3 seconds. Use in widgets instead of making separate requests.

```js
mvmOS.onResources(data => {
  el.textContent = data.cpu_pct + '%';
});
```

### mvmOS.widgetSetting(id, key, default?)

Reads a widget setting from localStorage.

```js
const unit = mvmOS.widgetSetting('my-widget', 'unit', 'c');
```

### mvmOS.widgetDb(widgetId)

Returns a DB object for a widget — same interface as `mvmOS.db()`.

```js
const db = mvmOS.widgetDb('my-widget');
await db.run('CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT)');
```

---

## Server code — api.py

An app's server code lives in **`apps/<app-id>/api.py`**, alongside the rest of the app. It is loaded in-process and may declare either or both of these routers:

| Object | Mounted at | Who can reach it |
|---|---|---|
| `router` | `/pub/<app-id>` | Public page — Apps Hub token (`X-Pub-Token`) |
| `desktop_router` | `/api/apps/<app-id>` | Desktop window — behind the mvmOS session |

```python
import os
import sqlite3
import sys
from fastapi import APIRouter, Depends

current_session = sys.modules["backend.auth"].get_current_session

router = APIRouter()           # optional — only if the app has a public page
desktop_router = APIRouter()   # optional — only if the app has a desktop window

_DB_PATH = os.path.join(os.path.dirname(__file__), "data.db")


def _conn():
    conn = sqlite3.connect(_DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


@desktop_router.get("/items")
async def items(session=Depends(current_session)):
    with _conn() as c:
        rows = c.execute("SELECT * FROM items WHERE user=?",
                         (session["effective_user"],)).fetchall()
    return [dict(r) for r in rows]
```

If the desktop half grows large, put it in its own **`apps/<app-id>/desktop.py`** instead; its `router` is mounted at `/api/apps/<app-id>` exactly as `desktop_router` would be.

### Folder isolation — enforced

**An app can only touch its own folder.** While `api.py` is loading and while its routes are running, `open()` and `sqlite3.connect()` are confined to `apps/<app-id>/`. This is not a guideline — it raises `AppIsolationError`, and an app that does it at module level does not load at all.

```python
# Allowed — inside the app's own folder:
sqlite3.connect(os.path.join(os.path.dirname(__file__), "data.db"))
open(os.path.join(os.path.dirname(__file__), "public", "config.json"))

# AppIsolationError:
sqlite3.connect("../../data.db")        # core mvmOS database
sqlite3.connect("../budget/data.db")    # another app's database
open("/etc/passwd")                     # system files
```

Anything the app needs from mvmOS itself — the install's currency, who is logged in, credits, another app — goes through the **[Platform API](#platform-api)**. If something has no endpoint yet, it gets one; that is the whole point of it being a documented, shared contract rather than private access.

---

## Platform API

The documented way an app gets anything from outside its own folder. Every endpoint is the same for every app and every third-party developer — nothing is handed to an app privately.

Inside `api.py` these are plain function calls (same process — do **not** make an HTTP request to your own server):

```python
import sys

cfg = sys.modules["backend.platform_api"].get_settings()
currency    = cfg["currency"]     # "EUR"
date_format = cfg["date_format"]  # "DD/MM/YYYY"
```

From a public page or any frontend, the same data over HTTP:

| Endpoint | Returns |
|---|---|
| `GET /api/platform/settings` | `{currency, locale, date_format}` — install-wide settings |
| `GET /api/platform/whoami` | `{user, pub_user_id, pub_user_name}` — who is calling |
| `GET /api/platform/apps` | `{apps: [...]}` — installed app ids, for feature detection |
| `POST /api/platform/apps/{id}/call` | Call another app's `app_api.py` (its API must be enabled in Apps Hub) |
| `GET /api/platform/credits` | `{balance}` — Apps Hub credits for the caller |
| `POST /api/platform/credits/spend` | Spend credits; `402` when short. Always send `idempotency_key` |
| `POST /api/platform/notify` | Raise an mvmOS notification for the logged-in desktop user |
| `GET /api/platform/premium` | `{premium, build}` — is this install licensed, does `?app_id=` have its build |

```js
const cfg = await fetch('/api/platform/settings').then(r => r.json());

const who = await fetch('/api/platform/whoami', {
  headers: { 'X-Pub-Token': token }   // only needed on a public page
}).then(r => r.json());
```

Never send a user id from the client — `POST /apps/{id}/call` fills `user_id` in from the account actually making the request, so no app can act on behalf of someone else.

---

## Premium features

A premium module is **ordinary app code**. It lives in `apps/<app-id>/premium/` and is loaded confined to the app's own folder, exactly like `api.py`. Needing premium is **not** a reason for an app to have a backend.

### What actually protects it

Not a check — **delivery**. `premium.zip` is hosted on mvmos.org and never travels in the public store zip (`make-zip.sh` skips any `premium/` directory). `sync_premium()` wipes `premium/` and re-fetches it **only** if the installation holds a valid licence. It runs in exactly three cases: when the app is installed or updated, when a licence is activated, and when the owner presses the recheck button in **Settings → Premium**. An installation that already has the app therefore never sees a new premium build until the app's version changes. The licence key never leaves the server and is never sent to the frontend.

**Premium that runs in the browser.** The test is who does the work, not whether it is backend or UI. A control, its visibility and the click that opens the Premium dialog may live in `public/`. But if the feature itself runs entirely in the browser, with no server part that could refuse it, its code goes in `premium/public/` and is served by a route in `api.py` that answers only when the premium build is present (`Cache-Control: no-store`), then loaded on demand. Anything in `public/` ships in the public zip and works without a licence. Image Optimizer and mvmPasswords are the reference.

So an unlicensed install does not have the premium code at all. There is no local decision to bypass, no flag to flip, no function to patch — the file is absent.

```
licensed install:    apps/my-app/premium/backend.py   ← fetched from mvmos.org
unlicensed install:  (nothing)                        ← load_premium_backend() → None
```

### The base app stays whole

Schema, settings, checkboxes — all of it stays in the app regardless of licence. What is premium is only **whether the control does anything**. An app with no premium build, or a lapsed licence, just leaves the control inert. It never disappears and the app never breaks.

**Base app** (`api.py`) — always degrade gracefully:

```python
import sys


def _feature_enforced(x):
    mod = sys.modules["backend.premium"].load_premium_backend("my-app")
    if mod is None or not hasattr(mod, "is_enforced"):
        return False   # no premium build: the stored value stays inert
    return mod.is_enforced(x)
```

**Premium half** (`apps/my-app/premium/backend.py`) — always re-check `is_premium()`:

```python
import sys


def is_enforced(x):
    # This file being here proves you were licensed when it was fetched, not
    # that you still are: a licence that lapses after install leaves it behind.
    # Check every time — the heartbeat keeps the answer at most 10 min stale.
    if not sys.modules["backend.premium"].is_premium():
        return False
    base = sys.modules["app_public_my-app"]
    ...
```

That runtime check exists **only** for expiry. Everything else is handled at install/update time by not delivering the code.

### GET /api/platform/premium

For deciding what the UI **offers** — a badge, an upsell, a disabled control — never for protecting a feature:

```js
const p = await fetch('/api/platform/premium?app_id=my-app').then(r => r.json());
p.premium  // this installation holds a valid licence
p.build    // this app's premium/ code is actually on disk
```

Do not gate anything real on this. Anything the frontend can read, a user can lie about — that is fine, because lying only unlocks code they were never sent.

### Publishing

**A change to `premium/` always bumps the app's version**, even when nothing else in the app changed — installations only fetch premium again on install/update, licence activation or a manual recheck, so without a new version they keep the old build. Release the new version with `make-zip.sh`, which also publishes `premium.zip` whenever the app has a `premium/` folder.

```bash
/var/www/mvmos-store/make-premium-zip.sh <app-id>
```

Packages `source/apps/<id>/premium/` flat into `premium.zip` on mvmos.org. Run it by hand only to republish the same version again, for example after a failed upload. Never run it with an empty or missing `premium/` folder.

---

## backend/apps/&lt;app-id&gt;/ — the exception

Work that **structurally cannot** go through an endpoint — running `subprocess`, reading system files, driving another service on the machine — goes in `backend/apps/<app-id>/backend.py`. Code there is not confined.

That is exactly why **installing such an app asks the user for their password**. The bar is high, and most apps never clear it:

- ✅ `yoursql` connecting to a real database server, `git-manager` running `git`, `server-monitor` reading `/proc`
- ❌ the app's own SQLite database, a public page, an API for its own frontend — all of these belong in `api.py`

If an app needs something it cannot do and no endpoint covers, the answer is a new Platform API endpoint, not a backend. A backend is the last resort.

**WebSockets** belong in `backend/apps/<app-id>/` — an app using one cannot run isolated from `apps/<app-id>/`, so a backend is what it takes, same as `subprocess` or system files. A WS route in `api.py` is not supported.

```python
import sys
from fastapi import APIRouter, Depends

get_current_session = sys.modules["backend.auth"].get_current_session
router = APIRouter(prefix="/api/my-app", tags=["my-app"])

@router.get("/data")
async def get_data(session=Depends(get_current_session)):
    return {"hello": "world"}
```

**Rules:**
- The file must define a `router` object at module level
- All private endpoints must require `session=Depends(get_current_session)` for authentication. An approved backend may explicitly mark a deliberately public endpoint with `endpoint.no_session_auth = True` when a remote service must reach it without a desktop session, such as a public-key verification URL. The endpoint must return only intentionally public data and validate its own host/request constraints; this flag never authorizes private app data.
- The prefix must be unique — recommended `/api/<app-id>`

---

## Notifications from your backend

`mvmOS.notify()` (above) only posts for the current session's user. To notify a **different** user — e.g. "someone sent you a message" — or to make a notification survive a page reload (via a real action app instead of an in-memory callback), create it from `backend.py` using the shared `backend.notifications` module, the same `sys.modules` pattern used for Apps Hub:

```python
import sys

def _notify(username, title, body, ref=None):
    notif = sys.modules.get("backend.notifications")
    if not notif:
        return
    notif.create_notification(
        username, title, body,
        kind="push",            # "push" = toast + auto-hides; "persistent" = stays until dismissed
        source="my-app",        # your app id — namespaces `ref` so it can't collide with other apps
        action_app="my-app",    # optional: clicking the notification launches this app
        ref=None,               # optional: an id for the exact thing this is about (see below)
    )
```

If your app only knows a recipient's user `id` (not their `username`), resolve it first via Apps Hub's [`get_users_by_ids`](#looking-up-other-users):

```python
hub = sys.modules.get("backend.apphub")
users = hub.get_users_by_ids([recipient_id])
if users and users[0].get("username"):
    _notify(users[0]["username"], "New message", body, ref=sender_id)
```

### Listening to every notification

A module that wants every stored notification — Telegram Hub forwards them to a person's bot — registers a listener once, with a name of its own so that a reloaded module replaces its listener instead of adding a second one:

```python
notif = sys.modules.get("backend.notifications")
notif.register_listener("my-app", lambda row: handle(row))   # row: the stored notification as a dict
# notif.unregister_listener("my-app") when your module stops
```

It runs right after the notification is stored, in the thread that created it, so it must return quickly and hand slow work elsewhere. An error in it never reaches the app that created the notification. This needs Core 1.20.0 or later; set `min_core_version` accordingly.

### The `ref` field — precise "mark read on view"

`ref` is an opaque string you choose — it means whatever you want it to mean (a conversation partner's user id, a document id, an order id...). It exists so your app's frontend can clear *exactly* the notifications about one specific thing, the moment the user looks at that thing directly, instead of making them dig through the bell icon:

1. Backend creates the notification with `source="my-app"` and e.g. `ref=sender_id`.
2. Later, when the user opens that specific conversation/document/order in your app, your frontend calls `mvmOS.markNotifsRead('my-app', sender_id)`.
3. Only notifications matching *both* `source` and `ref` for the current user flip to read — notifications about other conversations stay unread, so the user still sees they have something new elsewhere.

### Clearing notifications from the backend

When the event is settled somewhere your frontend never sees — a dose recorded from a Community card, an order handled by another person — clear the bell from `api.py`:

```python
notif = sys.modules.get("backend.notifications")
if notif:
    notif.resolve("my-app", [event_key])   # marks every unread notification with this source and ref read, for all recipients
```

`resolve(app_id, refs)` never raises. Community cards do this automatically: when a card published with `community_cards.publish(app_id, key, ...)` is settled by `finish()` or by a button, the notifications your app created with `ref=key` are read too, so use the same key for both. This needs Core 1.38.0 or later; set `min_core_version` accordingly.

If you don't need this precision, just omit `ref` (or leave it `None`) — the notification then only clears via the bell icon / Notifications app, same as a plain `mvmOS.notify()` call. Chat uses this exact pattern: `ref` is the sender's user id, and opening that sender's thread clears just their pending notification.

---

## Community cards (Core 1.37.0)

An app backend can send a private card with buttons to one Apps Hub profile through `backend.community_cards.publish(...)` and close it with `finish(...)`. The buttons are handled by `_community_action(...)`. The contract is in the [Apps Hub documentation](https://mvmos.org/docs/core-apps/apps-hub). Look the module up in `sys.modules` and skip it when it is missing, so the app keeps working on older cores.

---

## Startup Manager

If your app has a **background loop** that must run continuously (e.g. periodic metric collection, a WebSocket server, a polling task), define an `on_startup()` async function in `backend.py`:

```python
async def on_startup():
    _ensure_loop()   # or any async init logic
```

When defined, the app appears in the system **Startup Manager** (Start → Applications → System → 🚀 Startup). The user can enable it with a toggle — if enabled, `on_startup()` is called automatically every time the mvmOS backend starts, even after a manual restart from the terminal.

**When you need it:**
- Your backend has a loop that runs every N seconds (monitoring, data collection)
- You start background asyncio tasks that must always be running

**When you don't need it:**
- Your app only responds to HTTP requests — those work automatically without `on_startup()`
- Scheduled tasks via `scheduler.py` — those are handled by the scheduler system

**Pattern:**

```python
import asyncio

_loop_task = None

def _ensure_loop():
    global _loop_task
    if _loop_task is None or _loop_task.done():
        try:
            _loop_task = asyncio.get_event_loop().create_task(_my_loop())
        except RuntimeError:
            pass

async def _my_loop():
    while True:
        await _do_work()
        await asyncio.sleep(60)

async def on_startup():
    _ensure_loop()
```

---

## Cleaning up on uninstall

Uninstalling an app removes `apps/<app-id>/` and `backend/apps/<app-id>/`. If your backend also changed the system outside those folders — a systemd service, a system user, a file in `/etc` or `/usr/local/bin` — define a plain (not async) `on_uninstall()` in `backend.py` to undo it:

```python
def on_uninstall():
    subprocess.run(["systemctl", "disable", "--now", "my-app"], timeout=60)
    os.remove("/etc/systemd/system/my-app.service")
```

It runs just before the files are removed (requires mvmOS 1.6.0). An exception is logged and the app is removed anyway, so guard steps that may fail, or the ones after them are skipped. Reinstalling or updating an app does not call it.

---

## i18n

Every text an app shows is translated, never hard-coded. An app's strings live in **`apps/<app-id>/public/i18n.js`** and cover all nine languages mvmOS ships: `en`, `bg`, `de`, `es`, `fr`, `ja`, `pt-BR`, `ru` and `zh-CN`. The file merges its table into `window._i18n`, so the global `t(key, vars)` finds the keys, and re-applies itself on every language change:

```js
(function () {
  if (window.MY_APP_I18N) return;
  var STRINGS = {
    en: { ma_title: 'My App', ma_items: '{n} items' },
    bg: { ma_title: 'Моето приложение', ma_items: '{n} елемента' },
    // de, es, fr, ja, pt-BR, ru, zh-CN — every key in every language
  };
  function apply(lang) {
    var table = STRINGS[lang] || {};
    window._i18n = window._i18n || {};
    for (var key in STRINGS.en) window._i18n[key] = key in table ? table[key] : STRINGS.en[key];
  }
  apply((window.mvmOS && window.mvmOS.lang) || 'en');
  if (window.mvmOS && window.mvmOS.onLangChange) window.mvmOS.onLangChange(apply);
  window.MY_APP_I18N = true;
})();
```

Prefix the keys with the app's own short prefix so they never collide with core or another app. Never add an app's keys to core's `frontend/i18n/*.js`: those files do not travel in the store zip, and the text would be missing on every other installation. Give the app's name in every language through `name_i18n` in `manifest.json`.

---

## System Tray

To support minimizing to tray:

```js
mvmOS.registerApp({
  id: 'my-app',
  trayable: true,   // ← this is all that's needed
  ...
});

mvmOS.createWindow({
  id: 'my-app',
  icon: '🚀',       // ← used as the tray icon
  ...
});
```

The system automatically adds a "Close to Tray" setting in App Store. No additional logic needed.

---

## Version requirements

If the app requires functionality from a specific version of mvmOS core:

```json
"min_core_version": "0.5.12"
```

When installing on an incompatible system the user receives an error message.

**Rule:** add `min_core_version` whenever you rely on new core functionality.

---

## mvmOS App Scheduler

Allows apps to execute background logic on a schedule — without the browser being open.

### How it works

1. The owner opens **Cron Manager** (built into mvmOS) and presses **Enable Scheduler**, which adds a root cron line `* * * * * curl -s http://127.0.0.1:<port>/api/scheduler/tick`
2. Every minute that line calls `/api/scheduler/tick`. The route answers only to `127.0.0.1` from the machine itself; a request through nginx, a domain or any other address gets `403`
3. Core reads the manifests of all installed apps
4. If an app has a `"scheduler"` field → runs the specified Python file

### Step 1 — add to manifest.json

```json
{
  "id": "my-app",
  "scheduler": "scheduler.py"
}
```

### Step 2 — create apps/\<app-id\>/scheduler.py

```python
def run(now, db_path, config):
    """
    now       — datetime object with the current time
    db_path   — full path to the app's SQLite DB (may not exist yet)
    config    — dict of app settings from the cfg table
    """
    # Example: runs every day at 09:00
    if now.hour == 9 and now.minute == 0:
        do_something()

    # Example: runs on the 1st of every month at 09:00
    if now.day == 1 and now.hour == 9 and now.minute == 0:
        send_monthly_emails(db_path, config)
```

### Accessing the app's DB

```python
import sqlite3

def run(now, db_path, config):
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    users = conn.execute("SELECT * FROM users").fetchall()
    conn.close()
```

### Notes

- `scheduler.py` goes in `apps/<app-id>/scheduler.py`, beside `api.py` — it is loaded the same confined way, and does **not** need a `backend/apps/<app-id>/` of its own. `backend/apps/<app-id>/scheduler.py` is the older location, still honoured for apps that already have an approved backend for other reasons.
- If the app only needs scheduled logic → only `scheduler.py`, nothing in `backend/apps/<app-id>/`
- If the file is missing, core skips it silently
- Runs every minute — the file itself decides when to act using `if now.hour == X`
- Errors are logged in the `/api/scheduler/tick` response and do not stop other apps

---

## What Apps Hub owns

Apps Hub owns profiles, the shared header and credit prices. The reference for an app with an AI assistant and credits is `apps/mvmoffice`; copy its pattern.

• **Profile, avatar, logout:** `requires_apphub: true` on the desktop, and the header injected automatically on `/pub/<app-id>/`. Do not draw your own profile area, account menu or logout button.
• **Settings:** `appSettings: true` with `onAppSettings` opening `AppStore.openWindow({section: 'my-apps', appId})`. Extra administrator fields go in `renderSettingsExtra` / `saveSettingsExtra`.
• **AI switches:** kept in the app's own database. Apps built like mvmOffice or mvmDesign have exactly three, `assistant`, `images` and `public`; health and diary apps (Nutrition, Fitness, Medications) have one AI switch which covers text and photo, in the window and on the public page, with a short hint under it. Without the premium module the switches are locked and open the premium prompt. Do not add limits, quotas or other fields unless the owner asks.
• **AI credits** come from the app's `credit_features` (such as `ai_message` and `ai_image`). The administrator sets prices in Apps Hub → Paid Apps. mvmAI applies the effective price for the requesting profile and operation. Return effective prices and the balance from the status and call responses. Hide the balance badge when every offered operation is free.

### Shared mvmAI charging

Use the authenticated Apps Hub profile ID from the app session in every AI and payment call. Enable mvmAI's App API on the installation. Pass the server-owned app ID, manifest feature ID and unique operation key to the internal APIs.

- `hub.call_app_api("mvmai", "credit_quote", uid, app_id, feature, image=True, units=1)` returns `price` per unit, `total` and `balance`. Pass `image=True` for image generation and leave it off for text. For a batch, set `units` to the server-calculated count.
- Call `credit_charge(uid, app_id, feature, reason, key, image=..., units=...)` before invoking AI. It returns the amount debited, or zero when covered by a free rule. Allow a structured HTTP 402 to reach the browser with no application side effects. For a queued job, use `credit_check(uid, app_id, feature, reason, image=..., units=...)` before allocating the job, and charge before the provider runs.
- Send the request with `window.mvmAICredits.fetch(url, options, localizedAction)`. It opens the common confirmation or insufficient-balance dialog and resubmits the request after approval with `X-AI-Credits`. Never populate that header before acceptance. A free operation proceeds in the initial request. For WebSockets, use `window.mvmAICredits.confirm(quote, localizedAction)` and pass the accepted total explicitly to `credit_charge(..., confirmed=total)`.
- Use `credit_refund(uid, app_id, amount, reason, key)` with the original operation key if execution fails after payment. Pass the amount actually debited. Non-AI Apps Hub credit services continue using the Apps Hub credit API.
- Keep calling `ask` or `image` through the same App API and with the same profile. mvmAI selects the assigned connection, or the default connection if the profile has no assignment. The low-level generation methods do not charge a separate chat fee.

Deploy Core 1.32.1 and mvmAI 1.1.0 or later before updating paid integrations.

If something seems missing, ask the owner instead of building a private version.

## Apps Hub integration

Apps Hub is the central public identity system for mvmOS. It provides user accounts that work both inside the OS and on public-facing pages of apps.

### Requiring login before the app opens

Add `requires_apphub: true` to `registerApp`. The OS will open Apps Hub automatically if the user is not logged in, and only open your app's window after a successful login. No additional code needed.

```js
mvmOS.registerApp({
  id: 'my-app',
  requires_apphub: true,   // ← one line — everything else is automatic
  launch() {
    mvmOS.createWindow({ ... });
  },
});
```

Flow:
- User not logged in → Apps Hub opens → user logs in → your app opens
- User already logged in → your app opens immediately

### Reading the current user in your app

After the window opens, the user is guaranteed to be logged in. Read the token and profile:

```js
const token = AppHub.getToken();   // string or null

const me = await fetch('/api/pub/apphub/me', {
  headers: { 'X-Pub-Token': token }
}).then(r => r.ok ? r.json() : null);
// me: { id, username, display_name, avatar_color, avatar_svg }
```

Pass the token to your backend via the `X-Pub-Token` header on every request.

### Backend: identifying the caller

```python
import sys

def _pub_user(token):
    hub = sys.modules.get("backend.apphub")
    if not hub or not token:
        return None
    return hub.get_pub_session(token)

@router.get("/my-data")
async def get_data(session=Depends(get_current_session), x_pub_token: str = Header(default=None)):
    u = _pub_user(x_pub_token)
    if not u:
        return JSONResponse({"error": "login_required"}, status_code=401)
    # u["id"] is the user's stable public ID
    return {"user": u["id"], ...}
```

`get_pub_session` validates the token and returns `{ id, username, display_name, avatar_color }`, or `None` if invalid/expired.

### Looking up other users

Your app will often store just a user's `id` (e.g. as the sender of a message, or a favourited contact) without holding their session token. Apps Hub exposes shared helpers so every app renders the same display name/avatar instead of re-implementing lookups:

**Bulk profile lookup**, in-process from your backend:

```python
import sys

def _hub():
    return sys.modules.get("backend.apphub")

hub = _hub()
users = hub.get_users_by_ids(["uid1", "uid2", "uid3"])
# -> [{ id, username, display_name, avatar_color, avatar_svg, language }, ...]
# unknown/missing ids are silently skipped, order is not guaranteed
```

**Search by username/display name**, either in-process or over REST:

```python
results = hub.search_users("joh", exclude_id=me["id"], limit=20)
# -> [{ id, username, display_name, avatar_color, avatar_svg }, ...]
# Unicode case-insensitive substring match; min 2 chars or returns []
```

```http
GET /api/pub/apphub/search?q=joh
```

### Favourites

Apps Hub keeps one shared favourites list per user — so "starred contacts" is the same list in Chat, Game Hub, or any other app, instead of every app tracking its own.

```python
hub.get_favourites(user_id)                 # -> list of full profile dicts, ordered by display_name
hub.add_favourite(user_id, favourite_id)    # raises ValueError("Cannot favourite yourself" / "User not found")
hub.remove_favourite(user_id, favourite_id)
```

REST equivalents (all require `X-Pub-Token`):

```http
GET    /api/pub/apphub/favourites
POST   /api/pub/apphub/favourites/{fav_id}
DELETE /api/pub/apphub/favourites/{fav_id}
```

### Syncing your own users into Apps Hub

If your app keeps its own user/player accounts (its own signup, its own login) rather than requiring Apps Hub login, you can still make those users searchable, favouritable and lookup-able by other apps by syncing them in:

```python
hub.sync_user_from_backend({
    "id": pid,                    # your own stable user id — reused as the Apps Hub id
    "username": uname,
    "display_name": dname,
    "avatar_color": "#89b4fa",    # optional
    "password_hash": phash,       # optional — only if you want it copied, e.g. during a migration
    "avatar_data": None,          # optional
    "avatar_svg": None,           # optional
    "created_at": now,            # optional — defaults to now
})
```

Safe to call repeatedly (insert-or-update): call it once when the user is created, and again any time `display_name`/`avatar_color`/etc. change. Omitted optional fields are left untouched on updates. Game Hub uses this so players created before Apps Hub existed — and any created since through Game Hub's own signup — still show up in search/favourites everywhere else.

### Public page (optional)

If your app also has a page accessible without logging into mvmOS, declare a `router` in your `apps/<app-id>/api.py` — the same file described in [Server code — api.py](#server-code--apipy). Apps Hub admin auto-detects any app whose `api.py` exposes a `router` and shows an enable/disable toggle. `backend/apps/<app-id>/public.py` is the older location, still honoured for apps that already have an approved backend.

**Minimum template:**

```python
"""
Pattern:
1. Declare `router` in api.py → Apps Hub detects it and shows an admin toggle.
2. Call hub.is_app_public(APP_ID) to guard all routes — this is not automatic,
   core mounts the router unconditionally at startup.
3. HTML page handles auth client-side (redirect to /pub/apphub/?next=...).
4. API endpoints validate X-Pub-Token via hub.get_pub_session().
"""

import os, sys
from fastapi import APIRouter, Header
from fastapi.responses import FileResponse, JSONResponse, HTMLResponse
from typing import Optional

router = APIRouter(tags=["my-app-public"])
APP_ID = "my-app"   # ← only thing to change

_DIR = os.path.join(os.path.dirname(__file__), "public")

def _hub():
    return sys.modules.get("backend.apphub")

def _pub_user(token):
    hub = _hub()
    return hub.get_pub_session(token) if hub and token else None

def _private():
    return HTMLResponse("<html><body>This app is private.</body></html>")

@router.get("/")
async def index():
    hub = _hub()
    if hub and not hub.is_app_public(APP_ID):
        return _private()
    return FileResponse(os.path.join(_DIR, "index.html"))

@router.get("/data")
async def get_data(x_pub_token: Optional[str] = Header(default=None)):
    hub = _hub()
    if hub and not hub.is_app_public(APP_ID):
        return JSONResponse({"error": "private"}, status_code=403)
    u = _pub_user(x_pub_token)
    if not u:
        return JSONResponse({"error": "login_required"}, status_code=401)
    return {"user_id": u["id"], "data": [...]}
```

The public page is served at `/pub/<app-id>/` once the admin enables it in Apps Hub. `_DIR` here is `apps/<app-id>/public/` — the same folder `main.js`/`index.html` already live in — not a separate location.

### Public page PWA (automatic)

Public apps do not implement their own PWA files. Once an app has a public `router`, exposes `/pub/<app-id>/`, and an Apps Hub administrator enables its public page, mvmOS core automatically supplies:

- a web app manifest scoped to `/pub/<app-id>/`;
- PNG icons generated from the app's `icon` in `manifest.json`;
- a service worker and the browser's normal install flow.

There is no `manifest.webmanifest`, service-worker file, or install button for the app author to create. The install prompt is controlled by the browser and only appears when that browser allows it. `public_directory: false` only hides the app from the Apps Hub directory; it does not disable its PWA.

To redirect unauthenticated visitors to login:

```js
// In your public/index.html
const token = localStorage.getItem('apphub_token');
if (!token) {
  location.href = `/pub/apphub/?next=${encodeURIComponent(location.href)}`;
}
```

**Important:** `is_app_public(APP_ID)` must be checked at the top of **every** route of your public `router`, not just `/`. The router is mounted unconditionally at startup — nothing enforces the private/public toggle for you except this check. Forgetting it on even one route means that route stays reachable while the app is set to Private in Apps Hub.

### Theming & text size on public pages

Every `/pub/<app-id>/` page automatically gets a shared header/footer (app switcher, avatar menu, credits, logout) injected server-side — you never add this yourself. That same injected script also applies the user's **Apps Hub appearance settings** (dark/light theme + text size) to your page, but only if your CSS is written to react to it. Two things to know:

**1. Theme — use CSS custom properties, never hardcoded colors.**

The injected script overrides a fixed set of CSS variables on `:root` when the user picks the light theme (dark is the default baked into your own CSS, so it does nothing). There are two naming sets — pick the one that matches how your page is structured:

- `--bg`, `--fg`, `--fg2`, `--surface1`, `--surface2`, `--border`, `--accent`, `--green`, `--red`, `--yellow` — unprefixed, for a **standalone public page** with its own `:root` (a generic landing page, a leaderboard, etc.)
- `--pub-bg`, `--pub-fg`, `--pub-fg2`, `--pub-surface1`, `--pub-surface2`, `--pub-border`, `--pub-dim`, `--pub-crust`, `--pub-accent`, `--pub-accent-hover`, `--pub-green`, `--pub-red`, `--pub-yellow`, `--pub-warning` — prefixed, for a **shared widget** that can also be mounted inside a desktop window (like Budget/Chat/Calendar's public widgets do) — the prefix keeps the public-theme override from ever leaking into the desktop shell's own unprefixed `--bg`/`--accent`/etc.

Write every color in your public page's/widget's CSS as `var(--pub-fg, #cdd6f4)` (prefixed set) or `var(--fg, #cdd6f4)` (unprefixed set) — never a bare hex value — with your normal dark-theme color as the fallback. If you skip this, your page will simply ignore the user's light-theme choice; nothing errors, it just won't catch.

**2. Text size — build layout with `rem`/flex-wrap, not fixed `px` assumptions.**

The user can pick one of six text sizes (`sm` 90% → `xxxl` 155%), applied as `html{font-size:X%}`. Everything sized in `rem`/`em` scales with it automatically — that part is free. What's *not* free: any container width you set in fixed `px` (grid card `minmax(240px, 1fr)`, a fixed-width sidebar, etc.) stays the same physical size while the text inside it grows, so cramped layouts (icon-button rows next to a title, badges next to text) can start wrapping mid-word or overlapping at the larger sizes. When laying out anything with text next to controls:

- Prefer stacking (title on its own row, actions below) over a tight `justify-content:space-between` row once more than 2-3 short items are involved.
- Add `flex-wrap: wrap` on rows that mix text and buttons, so at large sizes the row wraps as a whole instead of squeezing.
- Give text elements `white-space: nowrap` if they're short labels/badges that should never break mid-word — let the *layout* wrap, not the word.
- Test your public page at the `xxxl` setting (Apps Hub → avatar menu → Settings → Text size) before shipping, the same way you'd test a narrow mobile width.

**Opting out:** if your public page fully owns its own theming (e.g. it's meant to look identical regardless of the viewer's Apps Hub preferences) and doesn't use the shared chrome at all, set `"public_chrome": false` in `manifest.json` — this suppresses the header/footer/theme injection entirely (also hides the footer's "Public page" link). Most apps should *not* set this; it means your page won't follow the user's chosen theme/text size at all.

### App-to-app API (optional)

If your app's backend wants to let *other* apps call into it — e.g. a Tasks app crediting a reward into a Budget category — don't reach into another app's database or import its code directly. Expose a Python API instead, the same opt-in-file-plus-admin-toggle pattern as a public page:

Create `apps/<app-id>/app_api.py` — a separate file from `api.py`, since `api.py` already holds the app's own routes. Apps Hub auto-detects it and shows an admin enable/disable toggle (**Apps Hub → Settings → App APIs**, off by default). No HTTP framework needed; calls happen in-process. `backend/apps/<app-id>/api.py` is the older location, still honoured for apps that already have an approved backend.

**Minimum template:**

```python
"""
Pattern:
1. Create this file → Apps Hub detects it and shows an admin toggle.
2. Export plain functions — whatever you're willing to let other apps call.
3. Never touch another app's DB directly, and never let another app import
   this file directly — everything goes through hub.call_app_api().
"""

def list_categories(user_id):
    # reuse your own api.py helpers here
    ...
    return [...]

def add_to_category(user_id, category_id, amount, reason="", idempotency_key=None):
    # validate, dedupe on idempotency_key, insert, return the new balance
    ...
    return {"balance": ...}
```

**Calling another app's API from your own backend:**

```python
import sys

def _hub():
    return sys.modules.get("backend.apphub")

hub = _hub()
try:
    result = hub.call_app_api("budget", "add_to_category", user_id, category_id, 500, reason="task reward", idempotency_key=my_uuid)
except hub.AppApiError:
    # target app not installed, its API is disabled, or it doesn't expose this method —
    # a normal, expected outcome, not a bug. Degrade gracefully.
    pass
```

`call_app_api(target_app_id, method, *args, **kwargs)` is the *only* sanctioned way to reach another app — it checks the admin toggle, loads `app_api.py` on first use (cached after), and calls `method` with whatever args/kwargs you pass. It raises `AppApiError` if the target app has no `app_api.py`, its API is disabled, or it doesn't expose that method; always catch this and degrade gracefully rather than letting it bubble up, since "the other app isn't installed" is routine, not exceptional.

**Never import another app's `app_api.py` directly** — always go through `hub.call_app_api()`, even though nothing currently stops a direct import. Apps are expected to become fully sandboxed from each other over time; `call_app_api()` is designed to be the one channel that keeps working after that happens, but only if it's actually used consistently everywhere, starting now.

If your API method changes money, credits, or anything else where a retried call must not double-apply, accept an `idempotency_key` argument and dedupe on it (mirrors the pattern `hub.spend_credits()`/`hub.grant_credits()` already use) — a caller may legitimately retry after a timeout without knowing whether the first attempt succeeded.

### The same functions in Automations and the External API

The functions in `app_api.py` are also what **Automations** and the **External API** see, with no extra code:

- A function is offered there when its name does not start with `_` and its first parameter is `user_id`. The caller never passes `user_id`; it is the Apps Hub profile that owns the rule or the token.
- Names starting with `list_`, `get_`, `find_`, `search_`, `download_` or `count_` count as reads, everything else as writes. A write function is an Automations action and, together with the app's write routes under `/pub/<app-id>/`, an event other rules can react to.
- The first paragraph of the docstring is the summary shown to the user; parameter type hints and defaults become the form fields. A parameter such as `category_id` gets a choice list from a read function named `list_categories`.
- A parameter annotated `UploadFile` receives an uploaded file, and returning `ApiFile(path, name)` from `backend.extapi` answers with a file.
- Parameters named `source_app` and `source_app_name` are filled by the caller (for example `"api"` / `"External API"`) and never come from a request.
- The same functions are served as **MCP tools** (core 1.41.0 and later) at `/pub/api/v1/mcp` for AI clients such as Claude Code. A tool is named `<app-id>__<function>`, its description is the docstring summary, and reads (by the name rule above) carry a read-only hint while other functions carry a destructive hint. Write clear docstrings and typed parameters: they are all the outside AI sees. Since core 1.42.0 an AI client can also connect with an OAuth invitation instead of a copied token; the app needs nothing for it.

**Keeping a function in-process only.** A function that makes sense only to another app calling it in-process — for example one that returns ciphertext only a browser holding the password can open — is named in `INTERNAL_ONLY`. Automations, the External API and mvmAI then never offer it, while `hub.call_app_api()` still reaches it:

```python
INTERNAL_ONLY = {"get_code", "get_vault"}
```

**Showing what is going on right now.** An app can offer `get_live_activity(user_id)` in `app_api.py` to offer live activity on Apps Hub public pages (core 1.13.0 and later). From Core 1.26.0, this appears in the activity button’s panel together with recent actions, and in the desktop taskbar activity panel. It returns a list of items for what is running for that profile at this moment, each a dict with `title` (required), `id`, `state` (`"running"` or `"paused"`), `elapsed_seconds` for a clock that keeps counting while running, `due_at` for something that falls due later, and up to three `actions`. An action is `{"type": "pause" | "resume" | "stop" | "done", "function": "<name of a function of the same app>", "args": {...}}`; the strip draws the button and can only run an action the app offered a moment before. The strip shows only apps the profile keeps on its shelf, and name the function in `INTERNAL_ONLY` so scripts and Automations do not list it:

```python
INTERNAL_ONLY = ("get_live_activity",)

def get_live_activity(user_id: str):
    return [{"id": "t1", "title": "Write report", "state": "running", "elapsed_seconds": 754,
             "actions": [{"type": "pause", "function": "pause_timer", "args": {"task_id": "t1"}}]}]
```

**A live icon on the Apps Hub shelf.** An app can offer `get_live_icon(user_id)` in `app_api.py` (core 1.40.0 and later; set `min_core_version` accordingly) so its tile on the Apps Hub page shows a small live value instead of the static icon, for example today's weather or the number of events still ahead. Apps Hub only asks the function and draws the answer; what to show, where the data comes from and when it is out of date are the app's decisions. Core calls only apps that offer the function, are on the profile's shelf, are public with access for that profile, and only when a signed-in profile has Apps Hub open. The rest of the app is not loaded for this. Name the function in `INTERNAL_ONLY` so Automations, the External API and mvmAI do not list it as an action.

It returns `None` for the ordinary icon, or a dict:

- `symbol` (required): a short text or emoji of up to 8 characters, drawn instead of the tile icon. An image or SVG is not accepted.
- `text`: an optional small line of up to 8 characters under it.
- `quantity`: an optional measured value `{"kind": "temperature" | "speed" | "pressure", "value": <number>}` in the base unit (°C, m/s, hPa). Apps Hub shows it in the unit the profile chose (see `mvmOS.units` below), so send the number and leave `text` empty for it.
- `stale`: `True` while the value is still being brought up to date. The tile is dimmed with a small spinner and the page asks again every 2 seconds (at most 15 times; the usual 30 second refresh continues). An app with nothing to show yet may return only `{"stale": True}`.

The function may be plain or `async def`; an async one runs on the server's event loop, so it can start a refresh and return at once with `stale`, or wait a moment for fresh data. All icons share a budget of about 2 seconds per request, and a slow app keeps its static icon, so read stored data and never do slow work in the function. The red badge on a tile is separate and comes from notifications. The page asks only for the icons at `/live/icons`, which does not compute the activity strip.

```python
INTERNAL_ONLY = {"get_live_icon"}

def get_live_icon(user_id: str):
    ahead = count_events_still_ahead_today(user_id)
    return {"symbol": "📅", "text": str(min(ahead, 99))} if ahead else None
```

### Shared units (`mvmOS.units`)

Measured values are kept in one base unit and shown through `mvmOS.units`, so the unit chosen in the Units section of Settings (or by the signed-in Apps Hub profile, which takes priority on its own pages) applies everywhere. Available from core 1.40.0, in the desktop and on public pages; set `min_core_version`.

Kinds and base units: `temperature` (°C; shown as °C or °F), `speed` (m/s; km/h, m/s, mph or knots) and `pressure` (hPa; hPa, mmHg or inHg).

```js
await mvmOS.units.ready();                                  // loads the system and profile choice once
mvmOS.units.format('temperature', 7.2);                     // "7 °C" or "45 °F"
mvmOS.units.format('temperature', 7.2, {short: true});      // "7°"
mvmOS.units.format('speed', 5);                             // "18 km/h", "5 m/s", "11 mph" ...
mvmOS.units.format('pressure', 1013);                       // "1,013 hPa" or "760 mmHg"
mvmOS.units.convert('temperature', 10, {delta: true});      // a difference has no offset
mvmOS.units.symbol('speed'); mvmOS.units.choices('speed');  // unit symbol and the list for a selector
```

`format(kind, value, {unit, lang, digits, short, delta})` returns `—` for a missing number. Never store or send the converted number; keep the canonical value and convert only for display. The helper listens to `settings-changed`, so redraw when the setting changes. A page that edits the signed-in profile passes the result to `mvmOS.units.adopt(me)`.

### Window footer

Every window (desktop, not mobile-fullscreen) gets a shared footer, rendered centrally by `Desktop.createWindow`. You don't add anything for the "mvmOS" branding on the left — that's automatic — but you can put your own content in it.

**Your own content:**

`createWindow` returns the window element with a `.footer` handle:

```js
const win = await mvmOS.createWindow({ id: 'my-app', title: 'My App', onMount(body) { ... } });
win.footer.setContent('3 items · last synced 2m ago');
// win.footer.clear() to remove it again
```

`setContent(html)` replaces only your slot in the footer — it's safe to call repeatedly (e.g. on every status update), the same way File Manager updates its own status bar, except this one is shared chrome instead of app-owned space. It accepts HTML, so links/icons work too; escape any user-controlled text yourself.

**Public page link:**

The right side also shows a "🔗 Public page" link, but only if your `manifest.json` declares `public_url`:

```json
{
  "id": "my-app",
  "public_url": "/pub/my-app/"
}
```

This only makes sense if your app has a public `router` (see above) with a real generic landing page at `/pub/<app-id>/` — the footer link doesn't check `is_app_public`/enable state itself, it just links there. If you don't have a public page, omit the field and the link simply doesn't appear.

### Listing in the public directory

Any app with a public `router` is auto-detected and, once enabled (toggled Public) in Apps Hub admin, is eligible for the public catalogue at `/pub/apphub/`, linking to `/pub/<app-id>/`. `public_directory` and the optional profile-specific check below determine which visitors actually see its card.

This only makes sense for apps whose `/pub/<app-id>/` route is a real landing page its intended visitors can open (e.g. a reading list, a leaderboard or a profile-restricted shared app). If your public `router` only serves **per-resource share links** with no generic index — e.g. `/pub/<app-id>/{token}` for a single shared document, and a bare `/pub/<app-id>/` would 404 or makes no sense to browse — opt out of the directory by adding to your `manifest.json`:

```json
{
  "id": "my-app",
  "public_directory": false
}
```

The app's toggle still works as usual (`is_app_public` still gates whether its share links resolve) — this flag only hides it from the generic browsable directory card grid. Default is `true` (listed) when the field is omitted.


### Service keys

An app that needs a key for an outside service, `google_maps` or `simkl`, must not add a key field to its `settings`. Name the service in `manifest.json`:

```json
"services": ["google_maps"],
"min_core_version": "1.21.0"
```

and ask Apps Hub from the app's own server code, passing the app's own id:

```python
hub = sys.modules.get("backend.apphub")
res = hub.resolve_service_key(user["id"], "google_maps", "<app-id>")
# {"key": "...", "source": "own" | "shared" | ""}
```

The profile's own keys win (Apps Hub → Settings → Service keys: a person may keep several, each for all apps or only for ticked apps; one limited to this app comes first, then a general one). Otherwise the first administrator key that is valid for this app and covers this profile is returned (set in Apps Hub → Service keys, per key: apps, and per app all or selected people). An empty `key` means the person has no key: show a message that points to Apps Hub, never a field to type one. Return the key from a route that needs the signed-in profile, and never put it in room or broadcast messages, because other people may not be allowed to use it. The administrator cannot read profiles' own keys.

Simkl requires Core 1.22.0. Its client ID is administrator managed: Apps Hub does not offer personal Simkl keys and ignores any such stored key during resolution. The administrator form supplies the installation origin as the return address to register. Each app manages its own per-profile account connection separately from the shared client ID. Google Maps keeps the personal-key precedence described above.

### Profile-specific visibility

Use this generic Apps Hub mechanism when an app should be discoverable only by its owner, members or explicitly invited profiles. Do not add app IDs, role tables or app-specific conditions to Core.

```json
{
  "public_directory": true,
  "public_profile_access": true
}
```

In the app’s own `apps/<app-id>/app_api.py`, provide a **synchronous private** function. The example assumes the app maintains an `app_members` table in its own database and a local `_db()` helper; adapt these to the app’s data model:

```python
def _can_access_public(user_id):
    if not user_id:
        return False
    with _db() as conn:
        member = conn.execute(
            "SELECT 1 FROM app_members WHERE user_id=? AND role IN ('owner','view','admin')",
            (user_id,),
        ).fetchone()
    return member is not None
```

Core supplies the authenticated Apps Hub profile ID. Only the literal boolean `True` permits visibility. For restricted apps, no authenticated profile, a missing module/function, an exception or any other return value denies access. The function runs within the app’s filesystem confinement. Keep it read-only, fast and local: read current owner/membership/grant records from your own database, do not call remote APIs, and do not cache permissions in a way that survives revocation. Prefixing the hook with `_` keeps it out of the normal app action list. This internal check works even when the administrator’s App API switch is off; it does not grant other apps permission to call the app API.

Apps Hub applies the check to:

- Public app discovery in the catalogue, home screen and shared app switcher.
- Requests to add the app to a profile’s shelf or record an app open.
- Live activity for that profile. An existing shelf entry cannot bypass a revoked grant.

Without `public_profile_access: true`, existing catalogue behaviour is unchanged. `public_directory: false` still hides the app from the directory for everyone; `public_api_only: true` means the app has no independently browsable public page. These are different declarations. Public visibility also remains subject to the administrator enabling the app. The administrator’s installed Store app list is separate from a public profile’s catalogue.

**This does not authorize your routes.** Validate the caller’s Apps Hub session, resolve the actual owner/shared resource, check access to every requested record and enforce write permissions on the server for every route. A viewer must not gain writes, manual remote refresh, credential access or permission to invite others merely because the card is visible. Role names and what an admin may do are app decisions; Core only consumes a yes/no visibility answer. Handle direct page visits, tokenless callbacks and public machine endpoints explicitly; a catalogue filter does not automatically protect them. Recheck access in an already open app so revocation/downgrades remove stale controls and displayed private data.

Test the owner, a shared viewer, a shared admin, an unrelated signed-in profile and an anonymous visitor. Verify catalogue results, an already-installed shelf entry, direct read/write requests, role changes, revocation and hook failure. Before publishing, set `min_core_version` to a release that includes this Core mechanism; an older Core may ignore the manifest flag. Do not treat a working test on Dev as proof that an older installation supports it.

---

## Writing a game

A game is not a normal app, and it is the one app type with a fixed shape. **The game itself runs on its public Game Hub page, not in a desktop window.**

The reason is accounts. An mvmOS desktop has exactly one session — the Linux user looking at it. Apps Hub accounts, which is what players are, only exist on public pages. A game played inside a window can therefore only ever be played by one person, who is scored against nobody; the same game played on its public page can be opened by anyone with an Apps Hub account, in any browser, and every run lands in the same leaderboard. A public page also opens in its own tab and gets the whole screen, which is what a game wants on a phone.

So the split is:

| Where | What lives there |
|---|---|
| `public/main.js` — the desktop window | A launcher. No game logic at all. Plus anything belonging to the *owner of the server* rather than to a player: settings, premium switches. |
| `public/mp.js` — the public play page | The whole game, client side. |
| `mp_game.py` — the server | The rules that must not be trusted to a browser: the wave plan, the shared seed, the scores it reports. |

This holds for a solo game too. Single player is not a separate code path — it is a room with one player in it, so a game written this way becomes multiplayer by raising `max_players`, not by being rewritten.

### The window: `public/main.js`

Core ships `GameLauncher` (`frontend/gamelauncher.js`, mvmOS ≥ 0.37.0). A game's `main.js` is essentially this and nothing more:

```js
mvmOS.registerApp({
  id: 'towerdefense',
  name: 'Tower Defense',
  icon: '🏰',
  category: 'Games',
  launch() {
    window.GameLauncher.open({
      id: 'towerdefense',
      name: 'Tower Defense',
      icon: '🏰',
      tagline: () => t('td_tagline'),          // string or function
      appSettings: true,                       // show a gear that opens this app's
                                               // App Store settings (core ≥ 1.15.0)
      sections: [                              // optional, owner-side only
        { title: t('td_settings'), render(el) { /* … */ } },
      ],
    });
  },
});
```

What the launcher does:

- Checks whether Game Hub is installed (live, via `/api/plugins` — not a cached list).
- If it is: a **Play** button that opens `/pub/gamehub/?game=<your-id>` in a new tab. That deep link skips the game grid and lands the player on your game's page.
- If it is not: a card explaining that Game Hub is required, with an **Install** button that installs it in place (including the backend-confirmation prompt Game Hub needs) and re-renders itself.
- Loads your `public/i18n.js` before rendering, so `t('…')` works in the window as well as on the play page.
- Renders your `sections` underneath. This is the only place owner-side UI belongs — it never reaches the public page, and public players simply get whatever the owner configured.
- When `appSettings: true`, adds a gear that opens this app's settings in **App Store → Installed**. The app can supply `renderSettingsExtra` and `saveSettingsExtra` through `mvmOS.registerApp()` for owner settings that need custom controls; the gear is available from the game window as well as the App Store. This option was added in core 1.15.0.

Any text field (`name`, `tagline`) may be a function, so it can be a `t('…')` call that only resolves after the string table is merged.

Guard for older cores, which have no `GameLauncher`:

```js
if (!window.GameLauncher) { mvmOS.notify(name, 'This game needs a newer mvmOS core.'); return; }
```

**Game Hub is a hard requirement for new games.** There is no manifest dependency mechanism, so the launcher is what enforces it — never show a Play button that leads to a page that does not exist.

### manifest.json

```json
{
  "id": "towerdefense",
  "category": "Games",
  "min_core_version": "0.37.0",
  "multiplayer": false,
  "max_players": 1,
  "themed": true,
  "public_directory": false
}
```

| Field | Meaning |
|---|---|
| `multiplayer` | `false` = solo only. Game Hub then shows a single **Play** button instead of Solo / New game, labels the card "Single player", and hides the open-lobbies list. **Omitting it means multiplayer** — games written before this flag keep working unchanged. |
| `max_players` | Room size cap (default `8`). `1` also hides the game's rooms from the open-lobbies list. |
| `themed` | The play page follows the visitor's Apps Hub theme (light or dark) instead of being permanently dark. Only set it if your `mp.js` takes every colour from the page's CSS variables — a game with dark colours baked into its markup will look broken on a light page. Default is off, so older games stay dark exactly as they were. |
| `min_core_version` | `0.37.0` or newer — that is when `GameLauncher` landed. |
| `public_directory` | `false` — the game is reached through Game Hub, not through the generic public app directory. |

### The server: `mp_game.py`

Sits at `apps/<id>/mp_game.py` (next to `manifest.json`, **not** inside `public/`). Its presence is what makes the game playable in Game Hub at all — Game Hub finds it by convention. Expose a class named `Game`:

```python
class Game:
    def __init__(self, ctx):
        self.ctx = ctx

    async def on_start(self, settings):        # host pressed Start
    async def on_join(self, player):           # someone joined, or reconnected
    async def on_leave(self, player):
    async def on_message(self, player, msg):   # a client sent something
```

`ctx` gives you:

```python
ctx.settings          # what renderSetup collected
ctx.room_id, ctx.host_id
ctx.players()         # currently connected
ctx.all_players()     # including the disconnected
await ctx.broadcast(msg, exclude=None)
await ctx.send(player_id, msg)
ctx.schedule(delay, coro_factory)             # timers
await ctx.finish(records, duration=None, metadata={}, stats=None)
```

`records` is `[{player_id, score, rank, is_winner, stats?}]`. Game Hub writes the session itself, and calls it **singleplayer** when there is one record — that is how a solo run reaches the player's history and stats. Do not mark a solo player `is_winner`: the leaderboard counts wins, and a win over nobody makes it meaningless.

#### Final standings and stage records

Place an empty `<section data-gh-results></section>` in the final result panel before its action buttons. The shared widget fills it after `ctx.finish()` commits the session: all-time top 10, highlighted personal position, and a separate personal row outside the top 10. Solo follows the manifest's `gamehub.ranking`; when that is a numeric metric the table is ordered by each player's average of it (the best result is shown on every row), and a short summary above it says how the game moved the player's average and whether the personal record was beaten. Multiplayer follows the rating. Keep intermediate round panels unmarked. The framework's final `game_over` message includes `records`, `recorded`, `session_id` and `mode` (`single` or `multi`); `joined.result` carries the same persistence information when reopening a finished room. Game-specific opponent-end notifications without `records` do not finish the shared lifecycle. Standalone browser recorders can call `GameHub.showStandings(host, {gameId, mode, playerId, recorded})` after their recording request completes.

After the server validates a completed level or puzzle, call `await ctx.record_stage(player_id, stage, score)`. Use a stable, versioned stage key such as `v1:level:3` or `v1:difficulty:easy`; change the version if the scoring system changes. Scores must be finite numbers, include penalties, and are compared with higher being better. The player must belong to the room. Repeated completion of the same stage by the same player in one room is ignored. The return value is `{stage, personal, overall}` or `None` on failure. This write is independent of the final session and must never be driven by a client-supplied score or by merely saving an unfinished puzzle.

`GET /api/pub/gamehub/stage-records/{game_id}?stage=...` returns these bests, with `X-GH-Token` selecting the personal record. Anonymous visitors receive only the overall record. `null` means no completed record. The route respects Game Hub's public access gate and is never cached. On the client, `mp.stageRecords(host, stage, currentScore, {difficulty, hideScore, refresh, records})` renders the shared record strip. Show it only on a stage-complete or final panel, never as a permanent element of the play field. Use `refresh: true` after completion and optionally pass the server's `records` response. Old per-stage records must not be guessed from session totals.

#### Statistics: say what you measure, Game Hub draws it

Score and win are all Game Hub can know about a game by itself. To get real statistics — boards per number, charts, a rating, records, a place among the other players and a place in the overall ranking — the game does two things and nothing else. Game Hub never contains code for a particular game.

1. **Report numbers.** Each record may carry `"stats": {key: number}` about that player, and `ctx.finish(..., stats={key: number})` carries numbers about the whole session (they apply to every player in it). Keys are short snake_case (`^[a-z][a-z0-9_]{0,31}$`), values finite numbers, at most 40 keys.

```python
records.append({"player_id": pid, "score": 4264, "rank": 1, "is_winner": False,
                "stats": {"waves": 13, "kills": 222, "survived": 1480}})
await ctx.finish(records)
```

A solo browser game that records through `GameHub.recordSession` puts the same `stats` object on its player entry.

2. **Declare them in `manifest.json`**, under `"gamehub"`, so Game Hub knows what the keys are called and which way is better:

```json
"gamehub": {
  "score":   {"label": {"en": "Points", "bg": "Точки"}},
  "ranking": "score",
  "metrics": {
    "waves":    {"label": {"en": "Waves"},         "type": "number"},
    "survived": {"label": {"en": "Survival time"}, "type": "duration"},
    "closest":  {"label": {"en": "Closest guess (km)"}, "type": "decimal", "better": "low", "total": false}
  }
}
```

- `label` is a table over all nine languages (a plain string means English only). Metric names live here, not in Game Hub's own i18n, so they travel with the game.
- `type` is `number`, `decimal`, `duration` (seconds) or `percent` (0–100). `better` is `high` (default) or `low`. `total` says whether a sum over many sessions means anything (default true, false for percent).
- `ranking` is the key that orders the solo ladder: `score` (default), any metric, or `win_rate` / `wins` / `played` for a game whose scores cannot be compared between sessions. Prefer `win_rate` there: it is smoothed toward 50% so one lucky game cannot lead, and it cannot be won by playing more. `"score": false` hides the session score from the boards for such a game.
- `category` and `description` put the game in Game Hub's Store, where each player chooses which games appear on their own page. `category` is one of `strategy`, `cards`, `puzzle`, `simulation`, `quiz`, `sports`, `adventure`, `board`, `arcade` or `other` (the default); the names are translated by Game Hub. `description` is one short sentence, a table over all nine languages like `label`. Game Hub shows `name_i18n` from the top level of the manifest as the game's name.
- A number the game already kept in `metadata` can be declared too: for solo sessions the old values are picked up automatically.

Game Hub then offers, per game and separately for solo and multiplayer: a board for every declared number (best / average / total), a place and "better than N% of players", the distribution of all players with the viewer highlighted, the viewer's results over time against the field's average, records, head-to-head, a comparison with any other player, and — for multiplayer — an Elo rating replayed from every finished session (start 1000, every pair in a session counts). All of it can be filtered by period and by everyone / favourites / people played with. The **Ranking** tab adds the overall ranking: each mode of each game is a ladder on which a player earns up to 100 points for how many others they are ahead of, scaled down until 5 sessions have been played and until 3 players share the ladder, summed over all ladders.

**Put anything that decides what the run looks like on this side.** The pattern that makes a solo game multiplayer-ready for free is to send a *seed*, not content: the server draws one seed per room, every client grows the same waves/board/sequence out of it with the same arithmetic, and a second player is then playing the identical run without a byte of per-entity traffic. Reconnects are free too — resend the same start message in `on_join`.

### The game: `public/mp.js`

Loaded by Game Hub's play page, together with your `public/i18n.js` and `public/style.css`. Register once, at load time:

```js
const mp = window.GameHub.mp;

mp.registerGame({
  id: 'towerdefense',
  name: t('td_title'),
  renderSetup(box, settings) {      // host-only, shown in the lobby
    box.innerHTML = '<select id="diff">…</select>';
    return () => ({ difficulty: box.querySelector('#diff').value });   // becomes ctx.settings
  },
  renderGame(root, { reconnect }) { /* draw the game into root */ },
});

mp.on('td_start', msg => { /* server said go */ });
mp.send({ type: 'td_over', score, wave });
```

Also available: `mp.settings()`, `mp.players()`, `mp.me()`, `mp.isHost()`, `mp.renderAvatar(player, size)`, and `window.GameHub.getToken()`.

Two things to get right:

- **Register your `mp.on(...)` handlers at load time, not inside `renderGame`.** The server's first message follows `game_started` immediately, and a handler attached later misses it. If the message can arrive before the canvas exists, stash it and replay it when `renderGame` runs.
- **A room is one run.** When the game ends it is finished, and "Play again" means asking for a new room, not resetting state:

```js
const r = await fetch('/api/pub/gamehub/mp/rooms', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-GH-Token': window.GameHub.getToken() },
  body: JSON.stringify({ game_id: 'towerdefense', max_players: 1, settings: mp.settings() }),
});
location.href = (await r.json()).play_url;
```

### Surviving a reload

The room outlives the socket — five minutes after everyone disconnects in a lobby, one hour during play, two hours in total — and the framework reconnects a returning player to the same slot by their Game Hub token, then calls `on_join` again. That is the framework's whole contribution: it gets the player back into the room. **Whether the player gets their *run* back is the game's job**, because only the game knows what a run is, and in most games the browser is the thing running it.

The cheap pattern, and the one `towerdefense` uses:

1. The client reports a snapshot on a timer (and at every natural checkpoint) — score, level, lives, whatever the run consists of.
2. The server keeps the last snapshot per player. It does not interpret it.
3. `on_join` sends the start message with that snapshot attached, and the client picks up from it.

```python
async def on_join(self, player):
    if self.started:
        await self.ctx.send(player["id"], self._start_msg(player["id"]))   # carries "resume"
```

Two details worth copying. If the run is generated from a seed, wind the generator forward through the parts already played before resuming, or the rest of the run will not be the run the player left. And handle the player who reconnects *after* finishing — in multiplayer their room stays open while the others play on, so they must come back to their result, not to a fresh game.

What you cannot restore is fine to drop. `towerdefense` resumes at the start of the wave the player was in and does not put the enemies back: the score, kills and tower are the run, the enemies in flight are not. Decide that per game.

Note that a room that has already **finished** is over for good — `start` answers 409 — and the framework shows a "this game is over" panel with a link back to Game Hub. "Play again" means creating a new room.

**Getting back in from the hub.** Resuming only helps if the player can find the room again, and a player who closes the tab comes back to Game Hub, not to the play URL. So the hub asks the server: `GET /api/pub/gamehub/mp/rooms/mine` (header `X-GH-Token`) returns the caller's own live rooms — every room they are in that has not finished, solo ones included. The hub turns that into a banner on the games grid and a **Continue** button on the game's own page, ahead of the buttons that start a new run. This is generic; a game gets it for free and needs to write nothing. (`GET /rooms` is a different list — open lobbies for *other* people, which deliberately skips solo rooms and rooms already playing, i.e. exactly the ones a returning player wants.)

The window is the room's, not the browser's. A room that never got past the lobby is collected five minutes after the last player leaves; a room that is **playing** waits an hour, because that one is a run someone means to come back to. Two hours after it was created any room is gone regardless, and a backend restart takes every room with it — rooms are memory, not storage. Nothing is stored client-side, so the same run is offered in another browser, or on the phone, to the same Apps Hub account.

For a solo game there is at most one such run at a time: `POST /rooms` refuses a second one, in **every** game — the rule is the framework's, not the game's. A player who does not want the run back throws it away with `DELETE /api/pub/gamehub/mp/rooms/{room_id}` (header `X-GH-Token`, solo rooms you are in only); the hub puts that on a 🗑 next to Continue. A player who wants to stop for longer than that window saves instead — see the next section.

### Saving a game

Resuming above is about *not losing* a run: the socket dropped, the tab
reloaded, the player wandered off for twenty minutes. Saving is the other
thing — the player deciding to stop, and expecting the run to be there tomorrow
or next week. A room cannot do that: it lives in memory, so a backend restart
ends it whatever the timeouts say. So a save goes to the database.

**All of it is the framework's, and it is the same in every game.** The button,
the question, the storage, the closing of the room, and the "new game or
continue?" prompt back in the hub are written once, in Game Hub. It applies to
**solo runs only**: a multiplayer room is other people's evening, and no single
player gets to freeze it. The framework simply refuses `__save` there.

What a game contributes is the one thing only it knows — what belongs in the
save. A save has two halves, because in some games the run lives in the browser
and in others on the server:

```js
// client — apps/<id>/public/mp.js
mp.registerGame({
  id, name, renderSetup, renderGame,
  snapshot: () => ({ board: _grid, score: _score }),  // the browser's half, or null
  pause:  () => { _paused = true; },                  // optional: while the prompt is up
  resume: () => { _paused = false; },
  exitButton: false,   // optional: the game already has its own exit control
  saveable:   false,   // optional: this game cannot be saved at all
});

mp.savedState()   // the browser's half of the save this run resumed from, or null
mp.isResume()     // true in the lobby of a room that continues a saved game (Game Hub 1.18.0 and later),
                  // so the setup screen need not ask for what the save already holds, such as a difficulty
mp.exitPrompt()   // show the stop-for-now question (the built-in button calls this)
mp.saveAndExit()  // save straight away, no question
```

```python
# server — apps/<id>/mp_game.py
def snapshot(self):
    return {"round": self.current_round, "totals": self.totals}   # or None

ctx.saved_state    # the server half this run was started from, or None (read in on_start)
```

Unless `exitButton: false`, Game Hub puts its own **⏸ Save & exit** control on
every solo play page. Clicking it pauses the game, asks, and on confirm sends
`__save` with `snapshot()`; the hub writes both halves as one row, answers
`__saved`, closes the room and sends the player back to Game Hub. Nothing
reaches the leaderboard — the run has not *ended*, it has been put down.

Reading the save back is where the two halves differ, and both are one line:

* **Server-side state** — `on_start` checks `ctx.saved_state` and rebuilds from
  it. `findyourself` restores the round, the standings and the already-resolved
  locations and opens straight at that round; `towerdefense` restores the wave,
  score and tower and hands them to the same start message a reconnect gets.
* **Browser-side state** — the game calls `mp.savedState()` at the point in its
  own startup where the board is ready for it. `sudofall` does it right after
  the server's `game_start` has laid out a fresh board, and replaces it with
  the saved one.

A game with no server state does not write `snapshot()` in Python; a game with
no browser state does not write it in JS. Neither has to care which kind the
other games are.

The rest is enforced by the server in `POST /rooms`, not the UI:

| The player has | `POST /rooms` (solo) does |
|---|---|
| nothing | creates the room |
| a run in progress | **409** `run_in_progress` + the room to go back to |
| a saved game, no `resume` in the body | **409** `saved_game` — ask the player |
| a saved game, `resume: true` | creates a room that starts from the save |
| a saved game, `resume: false` | deletes the save, starts fresh |

Starting a run **consumes** the save, so there is never both a save and a run
of the same game. Game Hub reads `GET /saves` to know which of those it is
looking at (and `DELETE /saves/{game_id}` to drop one), and shows the question
when it has to.

Two things worth deciding per game. A resumed save is a **new run**: new room,
new seed, new session — it just does not begin at the beginning. And a save is
one-shot, not a checkpoint: it disappears the moment it is used, which is what
stops a player from farming the same good position over and over. Pick a
natural place to cut, too — `findyourself` saves at a round boundary and drops
the guess in progress, because the standings are the run and half a guess is
not.

If the raw protocol matters to you: the client sends
`{"type": "__save", "state": {...}|null}` and gets back
`{"type": "__saved", "ok": true|false}`, then `room_closed`. The browser half
comes back in the `game_started` (and `joined`) frame as `saved_state`.

### Persistent progress across games

Sessions, scores and leaderboards belong to Game Hub. Anything else a player accumulates — upgrades, unlocks, currency, a save file — is the **game's own data**, and belongs in the game's own database (`db.json` + `api.py`), keyed by the Apps Hub player id you already have from `GameHub.getToken()`. Do not try to hang it off Game Hub; it has no concept of it.

One rule if the game also reports to a leaderboard: **apply the progress on the server**, in `mp_game.py`, by loading the player's row in `on_start`/`on_join` and folding it into the tuning it sends out. A browser that is told "you have +40% damage" is a browser that can tell itself the same thing. The seed pattern above has the same shape — the server decides, the client draws.

### Translations

Both halves read the same table from `apps/<id>/public/i18n.js` — the launcher window injects it, and the play page loads it. It follows the [i18n](#i18n) rules: all nine languages, every key in each. Never put game strings in core's `frontend/i18n/*.js`: those do not travel in the store zip, and the text would be missing on every other installation.

```js
(function () {
  if (window.MYGAME_I18N) return;
  var STRINGS = { en: { mg_title: 'My Game' }, bg: { mg_title: 'Моята игра' } /* …all nine languages */ };
  function apply(lang) {
    var table = STRINGS[lang] || {};
    window._i18n = window._i18n || {};
    for (var k in STRINGS.en) window._i18n[k] = k in table ? table[k] : STRINGS.en[k];
  }
  apply((window.mvmOS && window.mvmOS.lang) || 'en');
  if (window.mvmOS && window.mvmOS.onLangChange) window.mvmOS.onLangChange(apply);
  window.MYGAME_I18N = true;
})();
```

### Full layout

```
apps/towerdefense/
  manifest.json      — multiplayer / max_players / themed / min_core_version
  store.json         — the mvmos.org listing
  mp_game.py         — server: rules, seed, scoring
  public/
    main.js          — the launcher window (no game logic)
    mp.js            — the game
    i18n.js          — strings for both halves
    style.css        — optional, loaded by the play page
```

`apps/towerdefense` is the reference implementation of every point above.

### Games written before this

The pattern is additive: `multiplayer` and `themed` default to the old behaviour, so a game that plays inside its window and knows nothing about `GameLauncher` keeps working exactly as it did. Migrating one is a deliberate, per-game job — it removes its in-window single player and makes Game Hub mandatory — so do it as its own release, not as a side effect of something else.

---

## Game Hub integration

Game Hub is the central player identity and stats system for multiplayer games. If your game supports multiplayer, integrate with Game Hub so players can use their profile, avatar, and track stats across all games.

### Loading Game Hub

Load `widget.js` for the profile, session and multiplayer APIs; its `renderAvatar` helper is built in:

```js
function _loadGameHub(cb) {
  if (window.GameHub) { window.GameHub.init().then(cb); return; }
  const s = document.createElement('script');
  s.src = window.asset('/apps/gamehub/widget.js');
  s.onload = () => window.GameHub?.init().then(cb) || cb();
  s.onerror = cb;  // Game Hub not installed — continue without it
  document.head.appendChild(s);
}
```

For legacy non-game consumers Game Hub can be optional; handle an undefined `window.GameHub`. New Game Hub games require it as described in Writing a game.

### Login widget

Show the login/register/guest form inside any container:

```js
window.GameHub.renderWidget(container, {
  guestText: 'Play as Guest',
  onReady(player) {
    // player.is_guest === true → guest (no stats)
    // otherwise → logged-in player
  }
});
```

### Current player and avatar

```js
const player = window.GameHub.currentPlayer();
// player: { id, display_name, avatar_color, avatar_svg }

// Render avatar at any size:
const html = window.GameHub.renderAvatar(player, 32);
```

`renderAvatar` falls back gracefully: uses `avatar_svg` if present, otherwise generates a colored circle with the player's initial.

Game Hub also ships `avatar.js`, exposing `window.GHAvatar` for its standalone renderer and avatar builder. Loading `widget.js` alone does not load that module; use `GameHub.renderAvatar` when you need only an avatar beside a player.

### Recording a session (stats)

```js
window.GameHub.recordSession({
  game_id: 'my-game',
  mode: 'singleplayer',  // or 'multiplayer'
  players: [
    { player_id: player.id, score: 150, is_winner: false, stats: { waves: 9 } }
    // for guests: { guest_name: 'Name', score: 0, is_winner: false }
  ],
  duration_seconds: 120,
  metadata: {},  // any extra data
});
```

### Auth token (for multiplayer API calls)

```js
const token = window.GameHub.getToken();
// Use in fetch headers: { 'X-GH-Token': token }
// Required for: /api/pub/gamehub/favourites, /api/pub/gamehub/invite, etc.
```

### Avatars in multiplayer (WebSocket)

When players connect, exchange `avatar_svg` in the first WebSocket message so all clients can render each other's avatars without extra API calls:

```js
// Joining player sends:
ws.send(JSON.stringify({
  type: 'hello',
  name: player.display_name,
  gh_player_id: player.id,
  avatar_svg: player.avatar_svg || null,
}));

// Store it in your roster:
roster[msg.from] = { name: msg.name, avatar_svg: msg.avatar_svg || null };

// Render anywhere:
const html = window.GameHub.renderAvatar(
  { avatar_svg: roster[idx].avatar_svg, display_name: roster[idx].name },
  28
);
```

---

## Publishing a site (mvmOS Studio Code)

Projects created in mvmOS Studio Code (the built-in Sites app) can be published as public websites on a custom domain or subpath — no separate web server required.

### How it works

mvmOS listens on the port chosen at install time — `2026` unless you picked another; the examples below use `2026`. When a domain or subpath is registered for a project, the built-in middleware identifies incoming requests by the `Host` header (domain mode) or URL prefix (path mode) and serves the project's public files without requiring login.

### Path mode

The project is accessible as a subpath of your mvmOS URL:

```
https://your-mvmos.com/myproject/
```

No additional configuration needed. Works out of the box.

### Domain mode — without nginx/Apache

If no web server is installed, use the built-in **Web Server** (in the Sites panel) to listen on port 80:

1. Create your project and register the domain in mvmOS Studio Code
2. Start the Web Server on port 80 (Sites → Web Server button)
3. Point your domain's DNS A record to your server's IP

```
DNS:  mysite.com  →  A  →  your.server.ip
      ↓
mvmOS public server :80
      ↓
serves your project
```

The public server only exposes project content — the admin panel, terminal, and all internal routes are blocked.

### Domain mode — with nginx

If nginx is already running on port 80, add a server block for your domain and proxy to mvmOS:

```nginx
server {
    listen 80;
    server_name mysite.com;

    location / {
        proxy_pass http://127.0.0.1:2026;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

Then reload nginx:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

`proxy_set_header Host $host` is required — mvmOS uses the Host header to identify which project to serve.

**With SSL (certbot):**

```bash
sudo certbot --nginx -d mysite.com
```

Certbot automatically adds the HTTPS block. mvmOS itself does not need any SSL configuration.

### Domain mode — with Apache

```apache
<VirtualHost *:80>
    ServerName mysite.com

    ProxyPreserveHost On
    ProxyPass / http://127.0.0.1:2026/
    ProxyPassReverse / http://127.0.0.1:2026/
</VirtualHost>
```

Enable required modules and reload:

```bash
sudo a2enmod proxy proxy_http
sudo systemctl reload apache2
```

`ProxyPreserveHost On` is required for the same reason as `proxy_set_header Host` in nginx.

**With SSL (certbot):**

```bash
sudo certbot --apache -d mysite.com
```

### Domain mode — with Cloudflare

Cloudflare terminates SSL itself and talks to your origin over HTTP. Your server only needs to handle plain HTTP.

**Without nginx/Apache (built-in server):**

1. Start the Web Server on port 80 in mvmOS Studio Code
2. In Cloudflare DNS, add an A record pointing to your server IP (orange cloud = proxied)
3. Cloudflare handles HTTPS — your origin stays on HTTP port 80

**With nginx/Apache:**

Configure nginx/Apache as above (HTTP only, port 80). Cloudflare proxies HTTPS → your origin HTTP. Set SSL/TLS mode to **Full** in Cloudflare dashboard (not Full Strict, unless you add a certificate on origin too).

Cloudflare supported HTTP origin ports: `80, 8080, 8880, 2052, 2082, 2086, 2095`

## Desktop theme aliases in Core 1.26.0

Core maps desktop `--pub-bg`, `--pub-surface1`, `--pub-surface2`, `--pub-border`, `--pub-fg`, `--pub-fg2`, `--pub-dim`, `--pub-accent`, `--pub-accent-hover`, `--pub-on-accent` and `--pub-red` to their desktop equivalents. Shared app widgets therefore follow the desktop theme. Keep fallbacks for earlier Core versions; public pages continue to follow Apps Hub appearance settings.
