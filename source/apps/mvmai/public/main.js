// mvmOS App: mvmAI v0.1.0 — AI chat with shell access
const _MVMAI_MODELS = {
  gemini: [], openai: [], groq: [], deepseek: [], qwen: [], mistral: [],
  openrouter: [], ollama: [], custom: [],
};
const _mvmai18n = {
  en: {
    title: 'mvmAI', new_chat: '+ New chat', no_sessions: 'No conversations yet',
    placeholder: 'Message mvmAI…', send: 'Send', stop: 'Stop',
    thinking: 'Thinking…', running: 'Running command…',
    welcome_title: 'mvmAI', welcome_sub: 'Ask anything.',
    no_provider: 'No provider configured. Open ⚙ Settings, pick a provider and enter your API key.',
    open_settings: '⚙ Settings', settings_btn: '⚙', rename: 'Rename', delete: 'Delete',
    del_confirm: 'Delete this conversation?', cmd_label: 'Command', reason_label: 'Reason',
    run_q: 'Run this command?', run_yes: 'Run', run_no: 'Skip', output: 'Output', exit_code: 'exit',
    blocked: '⛔ Blocked', cancelled: 'Skipped by user', dangerous: '⚠ dangerous',
    err: 'Error',
    provider: 'Provider', api_key: 'API key', model: 'Model (leave empty for default)',
    base_url: 'Custom base URL (only for Custom provider)',
    segment_desktop: 'Desktop', segment_public: 'Public page',
    pub_provider_label: 'Public page AI', pub_provider_same: '(same as desktop)',
    segment_images: "Pictures", image_backend_label: "Image generator", image_backend_hint: "Used by every model that has no picture generator of its own (API providers, Claude and Gemini CLI, and administrators without full access), for public users and for connected apps. Codex with full access draws with its own tool.", image_backend_auto: "Automatic (first one that is ready)", image_backend_off: "Off", image_backend_ready: "ready", image_backend_wait: "not ready (no key or not signed in)", pub_images_label: "Let public users make pictures", pub_images_hint: "Off by default. A picture takes a minute or more and uses the generator’s account; set a price per picture in Apps Hub (Credit services) and a daily limit below.", pub_images_daily_label: "Pictures per public user per day (empty = no limit)",
    pub_bridge_label: 'Let public users use the app-data API integration',
    pub_bridge_hint: "Off by default. When on, mvmAI can read or change a user's own data in their other installed apps.",
    segment_compaction: 'History', compact_keep_label: 'Recent messages kept in full',
    compact_keep_hint: 'Older messages beyond this are folded into a running summary. Free plan is fixed at 20.',
    cli_cache_label: 'Minutes before a chat starts a new session',
    cli_cache_hint: "After this many minutes without a message, a chat starts a new AI session from its summary and recent messages instead of continuing the old one, whose cache has expired. Default and free plan: 60.",
    segment_premium: 'Premium', segment_terminal: "Terminal",
    terminal_label: "Show a terminal next to the chat",
    terminal_hint: "Opens an interactive terminal next to the desktop chat, starting in the active project folder or your home folder. Dock it on the right or bottom, or pin it to a chat. Hiding it keeps the shell running; closing it ends the terminal session. Not available on the public page.",
    premium_hint: "These settings require Premium.",
    sett_hint: 'Everything stays inside mvmOS — the API key is stored on the server and never leaves it.',
    exec_toggle: 'Server commands', exec_off: 'Read-only', exec_confirm: 'Confirm', exec_auto_short: 'Auto',
    exec_enable_label: 'Let mvmAI run commands on this server', exec_mode_label: 'When it wants to run one',
    exec_mode_confirm: 'Ask me to confirm each command', exec_mode_auto: 'Run automatically, no confirmation',
    model_tool_default: '(tool default)', models_found: '{count} models found — the tool default is used initially.',
    cli_users_title: 'Linux account', cli_user_hint: 'The Linux account this CLI runs as, for desktop and public-page chats alike. It does not depend on who is logged in. Root can edit server files; other accounts have only their own rights.', cli_user_auto: 'Not chosen (the account you are logged in with)',
    models_failed: "The model list couldn't be loaded — the tool default will be used.",
    models_unavailable: "This CLI doesn't expose a model list — its default model will be used.",
    projects_title: 'Projects', project_new: '+ New project', no_projects: 'No projects yet',
    project_name_label: 'Name', project_path_label: 'Folder', project_browse: 'Browse…', project_create: 'Create',
    project_name_required: 'Project name is required', project_path_required: 'Choose a folder',
    project_del_confirm: 'Delete this project? The folder itself is not touched.', project_creating: 'Creating…',
    browse_title: 'Choose a folder', browse_select: 'Select this folder', browse_up: '.. (up)',
    active_project: 'Project: {name}', loading: 'Loading…', git_not_repo: 'Not a git repository', git_clean: 'No changes', cancel: 'Cancel',
  },
  bg: {
    title: 'mvmAI', new_chat: '+ Нов чат', no_sessions: 'Все още няма разговори',
    placeholder: 'Съобщение до mvmAI…', send: 'Изпрати', stop: 'Спри',
    thinking: 'Мисля…', running: 'Изпълнявам команда…',
    welcome_title: 'mvmAI', welcome_sub: 'Питай каквото поискаш.',
    no_provider: 'Няма конфигуриран провайдър. Отвори ⚙ Настройки, избери провайдър и въведи API ключ.',
    open_settings: '⚙ Настройки', settings_btn: '⚙', rename: 'Преименувай', delete: 'Изтрий',
    del_confirm: 'Изтриване на този разговор?', cmd_label: 'Команда', reason_label: 'Причина',
    run_q: 'Да изпълня ли тази команда?', run_yes: 'Изпълни', run_no: 'Пропусни', output: 'Резултат', exit_code: 'изход',
    blocked: '⛔ Блокирана', cancelled: 'Пропусната от потребителя', dangerous: '⚠ опасна',
    err: 'Грешка',
    provider: 'Провайдър', api_key: 'API ключ', model: 'Модел (празно = по подразбиране)',
    base_url: 'Custom base URL (само за Custom провайдър)',
    segment_desktop: 'Работен плот', segment_public: 'Публична страница',
    pub_provider_label: 'AI за публичната страница', pub_provider_same: '(същия като вътрешния)',
    segment_images: "Картинки", image_backend_label: "Генератор на картинки", image_backend_hint: "Ползва се от всички модели, които нямат собствен генератор на картинки (API доставчици, Claude и Gemini CLI и администратори без пълен достъп), за публичните потребители и за свързаните приложения. Codex с пълен достъп рисува със собствения си инструмент.", image_backend_auto: "Автоматично (първият готов)", image_backend_off: "Изключен", image_backend_ready: "готов", image_backend_wait: "не е готов (няма ключ или не е влязъл)", pub_images_label: "Публичните потребители да могат да правят картини", pub_images_hint: "Изключено по подразбиране. Всяка картина отнема минута или повече и харчи акаунта на генератора; цена за картина се задава в Apps Hub (Кредитни услуги), а дневен лимит — по-долу.", pub_images_daily_label: "Картини на публичен потребител на ден (празно = без лимит)",
    pub_bridge_label: 'Позволи на публичните потребители да ползват API интеграцията с приложенията',
    pub_bridge_hint: 'По подразбиране е изключено. Когато е включено, mvmAI може да чете или променя собствените данни на потребителя в другите му инсталирани приложения.',
    segment_compaction: 'История', compact_keep_label: 'Скорошни съобщения, пазени изцяло',
    compact_keep_hint: 'По-старите съобщения след това се сгъват в текущо резюме. Безплатният план е фиксиран на 20.',
    cli_cache_label: 'Минути, след които чатът започва нова сесия',
    cli_cache_hint: "След толкова минути без съобщение чатът започва нова AI сесия от резюмето и последните съобщения, вместо да продължи старата, чийто кеш е изтекъл. По подразбиране и в безплатния план: 60.",
    segment_premium: 'Premium', segment_terminal: "Терминал",
    terminal_label: "Показвай терминал до чата",
    terminal_hint: "Отваря интерактивен терминал до чата в десктопа, в папката на активния проект или в домашната ти папка. Може да го закачиш вдясно или долу, или да го фиксираш за чат. Скриването запазва работещата обвивка, а затварянето прекратява терминалната сесия. Няма го на публичната страница.",
    premium_hint: "Тези настройки изискват Premium.",
    sett_hint: 'Всичко остава вътре в mvmOS — API ключът се пази на сървъра и никога не го напуска.',
    exec_toggle: 'Команди на сървъра', exec_off: 'Само преглед', exec_confirm: 'С потвърждение', exec_auto_short: 'Автоматично',
    exec_enable_label: 'Позволи на mvmAI да изпълнява команди на този сървър', exec_mode_label: 'Когато иска да изпълни команда',
    exec_mode_confirm: 'Да ме пита за потвърждение за всяка команда', exec_mode_auto: 'Да изпълнява автоматично, без потвърждение',
    model_tool_default: '(по подразбиране на инструмента)', models_found: '{count} открити модела — първоначално се използва моделът по подразбиране на инструмента.',
    cli_users_title: 'Linux профил', cli_user_hint: 'Linux профилът, с който работи този CLI, както за десктопа, така и за публичната страница. Не зависи от това кой е логнат. Root може да променя сървърни файлове; другите профили имат само собствените си права.', cli_user_auto: 'Не е избран (профилът, с който си логнат)',
    models_failed: 'Списъкът с модели не може да бъде зареден — ще се използва моделът по подразбиране на инструмента.',
    models_unavailable: 'Този CLI не предоставя списък с модели — ще се използва неговият модел по подразбиране.',
    projects_title: 'Проекти', project_new: '+ Нов проект', no_projects: 'Все още няма проекти',
    project_name_label: 'Име', project_path_label: 'Папка', project_browse: 'Разгледай…', project_create: 'Създай',
    project_name_required: 'Името на проекта е задължително', project_path_required: 'Избери папка',
    project_del_confirm: 'Изтриване на този проект? Самата папка не се пипа.', project_creating: 'Създаване…',
    browse_title: 'Избери папка', browse_select: 'Избери тази папка', browse_up: '.. (нагоре)',
    active_project: 'Проект: {name}', loading: 'Зареждане…', git_not_repo: 'Не е git repository', git_clean: 'Няма промени', cancel: 'Отказ',
  },
  de: {
    title: 'mvmAI', new_chat: '+ Neuer Chat', no_sessions: 'Noch keine Unterhaltungen',
    placeholder: 'Nachricht an mvmAI…', send: 'Senden', stop: 'Stopp',
    thinking: 'Denke nach…', running: 'Befehl wird ausgeführt…',
    welcome_title: 'mvmAI', welcome_sub: 'Frag mich alles.',
    no_provider: 'Kein Anbieter konfiguriert. Öffne ⚙ Einstellungen, wähle einen Anbieter und gib deinen API-Schlüssel ein.',
    open_settings: '⚙ Einstellungen', settings_btn: '⚙', rename: 'Umbenennen', delete: 'Löschen',
    del_confirm: 'Diese Unterhaltung löschen?', cmd_label: 'Befehl', reason_label: 'Grund',
    run_q: 'Diesen Befehl ausführen?', run_yes: 'Ausführen', run_no: 'Überspringen', output: 'Ausgabe', exit_code: 'exit',
    blocked: '⛔ Blockiert', cancelled: 'Vom Benutzer übersprungen', dangerous: '⚠ gefährlich',
    err: 'Fehler',
    provider: 'Anbieter', api_key: 'API-Schlüssel', model: 'Modell (leer = Standard)',
    base_url: 'Eigene Basis-URL (nur für Custom-Anbieter)',
    segment_desktop: 'Desktop', segment_public: 'Öffentliche Seite',
    pub_provider_label: 'KI für die öffentliche Seite', pub_provider_same: '(wie im Desktop)',
    segment_images: "Bilder", image_backend_label: "Bildgenerator", image_backend_hint: "Wird von allen Modellen genutzt, die keinen eigenen Bildgenerator haben (API-Anbieter, Claude und Gemini CLI sowie Administratoren ohne Vollzugriff), für öffentliche Nutzer und für verbundene Apps. Codex mit Vollzugriff zeichnet mit seinem eigenen Werkzeug.", image_backend_auto: "Automatisch (der erste bereite)", image_backend_off: "Aus", image_backend_ready: "bereit", image_backend_wait: "nicht bereit (kein Schlüssel oder nicht angemeldet)", pub_images_label: "Öffentlichen Nutzern erlauben, Bilder zu erstellen", pub_images_hint: "Standardmäßig aus. Ein Bild dauert eine Minute oder länger und nutzt das Konto des Generators; einen Preis pro Bild stellen Sie im Apps Hub (Credit-Dienste) ein, ein Tageslimit unten.", pub_images_daily_label: "Bilder pro öffentlichem Nutzer und Tag (leer = kein Limit)",
    pub_bridge_label: 'Öffentlichen Nutzern die App-Daten-API-Integration erlauben',
    pub_bridge_hint: 'Standardmäßig deaktiviert. Wenn aktiviert, kann mvmAI die eigenen Daten des Nutzers in dessen anderen installierten Apps lesen oder ändern.',
    segment_compaction: 'Verlauf', compact_keep_label: 'Vollständig behaltene, aktuelle Nachrichten',
    compact_keep_hint: 'Ältere Nachrichten werden darüber hinaus zu einer laufenden Zusammenfassung zusammengefasst. Der kostenlose Plan ist fest auf 20 eingestellt.',
    cli_cache_label: 'Minuten, nach denen ein Chat eine neue Sitzung beginnt',
    cli_cache_hint: "Nach so vielen Minuten ohne Nachricht beginnt ein Chat eine neue KI-Sitzung aus Zusammenfassung und letzten Nachrichten, statt die alte fortzusetzen, deren Cache abgelaufen ist. Standard und kostenloser Plan: 60.",
    segment_premium: 'Premium', segment_terminal: "Terminal",
    terminal_label: "Ein Terminal neben dem Chat anzeigen",
    terminal_hint: "Öffnet ein interaktives Terminal neben dem Desktop-Chat im Ordner des aktiven Projekts oder in Ihrem persönlichen Ordner. Rechts oder unten andocken oder an einen Chat anheften. Ausblenden lässt die Shell weiterlaufen; Schließen beendet die Terminalsitzung. Nicht auf der öffentlichen Seite verfügbar.",
    premium_hint: "Diese Einstellungen erfordern Premium.",
    sett_hint: 'Alles bleibt innerhalb von mvmOS — der API-Schlüssel wird auf dem Server gespeichert und verlässt ihn nie.',
    exec_toggle: 'Serverbefehle', exec_off: 'Nur Lesen', exec_confirm: 'Bestätigen', exec_auto_short: 'Automatisch',
    exec_enable_label: 'mvmAI erlauben, Befehle auf diesem Server auszuführen', exec_mode_label: 'Wenn ein Befehl ausgeführt werden soll',
    exec_mode_confirm: 'Vor jedem Befehl um Bestätigung bitten', exec_mode_auto: 'Automatisch ausführen, ohne Bestätigung',
    model_tool_default: '(Standardeinstellung des Tools)', models_found: '{count} Modelle gefunden — zunächst wird die Standardeinstellung des Tools verwendet.',
    cli_users_title: 'Linux-Konto', cli_user_hint: 'Das Linux-Konto, unter dem dieses CLI läuft, für Desktop und öffentliche Seite gleichermaßen. Es hängt nicht davon ab, wer angemeldet ist. Root darf Serverdateien ändern; andere Konten haben nur ihre eigenen Rechte.', cli_user_auto: 'Nicht gewählt (das Konto, mit dem du angemeldet bist)',
    models_failed: 'Die Modellliste konnte nicht geladen werden — die Standardeinstellung des Tools wird verwendet.',
    models_unavailable: 'Dieses CLI stellt keine Modellliste bereit — sein Standardmodell wird verwendet.',
    projects_title: 'Projekte', project_new: '+ Neues Projekt', no_projects: 'Noch keine Projekte',
    project_name_label: 'Name', project_path_label: 'Ordner', project_browse: 'Durchsuchen…', project_create: 'Erstellen',
    project_name_required: 'Der Projektname ist erforderlich', project_path_required: 'Wähle einen Ordner',
    project_del_confirm: 'Dieses Projekt löschen? Der Ordner selbst bleibt unberührt.', project_creating: 'Wird erstellt…',
    browse_title: 'Ordner wählen', browse_select: 'Diesen Ordner auswählen', browse_up: '.. (nach oben)',
    active_project: 'Projekt: {name}', loading: 'Wird geladen…', git_not_repo: 'Kein Git-Repository', git_clean: 'Keine Änderungen', cancel: 'Abbrechen',
  },
  es: {
    title: 'mvmAI', new_chat: '+ Nuevo chat', no_sessions: 'Aún no hay conversaciones',
    placeholder: 'Mensaje para mvmAI…', send: 'Enviar', stop: 'Detener',
    thinking: 'Pensando…', running: 'Ejecutando comando…',
    welcome_title: 'mvmAI', welcome_sub: 'Pregunta lo que quieras.',
    no_provider: 'No hay proveedor configurado. Abre ⚙ Ajustes, elige un proveedor e introduce tu clave API.',
    open_settings: '⚙ Ajustes', settings_btn: '⚙', rename: 'Renombrar', delete: 'Eliminar',
    del_confirm: '¿Eliminar esta conversación?', cmd_label: 'Comando', reason_label: 'Motivo',
    run_q: '¿Ejecutar este comando?', run_yes: 'Ejecutar', run_no: 'Omitir', output: 'Salida', exit_code: 'salida',
    blocked: '⛔ Bloqueado', cancelled: 'Omitido por el usuario', dangerous: '⚠ peligroso',
    err: 'Error',
    provider: 'Proveedor', api_key: 'Clave API', model: 'Modelo (vacío = predeterminado)',
    base_url: 'URL base personalizada (solo para proveedor Custom)',
    segment_desktop: 'Escritorio', segment_public: 'Página pública',
    pub_provider_label: 'IA de la página pública', pub_provider_same: '(igual que en el escritorio)',
    segment_images: "Imágenes", image_backend_label: "Generador de imágenes", image_backend_hint: "Lo usan todos los modelos que no tienen un generador de imágenes propio (proveedores de API, Claude y Gemini CLI y administradores sin acceso completo), para los usuarios públicos y las aplicaciones conectadas. Codex con acceso completo dibuja con su propia herramienta.", image_backend_auto: "Automático (el primero listo)", image_backend_off: "Desactivado", image_backend_ready: "listo", image_backend_wait: "no listo (sin clave o sin sesión)", pub_images_label: "Permitir que los usuarios públicos creen imágenes", pub_images_hint: "Desactivado por defecto. Una imagen tarda un minuto o más y usa la cuenta del generador; el precio por imagen se fija en Apps Hub (Servicios de créditos) y el límite diario abajo.", pub_images_daily_label: "Imágenes por usuario público al día (vacío = sin límite)",
    pub_bridge_label: 'Permitir a los usuarios públicos usar la integración de API con las apps',
    pub_bridge_hint: 'Desactivado por defecto. Cuando está activado, mvmAI puede leer o modificar los propios datos del usuario en sus otras apps instaladas.',
    segment_compaction: 'Historial', compact_keep_label: 'Mensajes recientes conservados por completo',
    compact_keep_hint: 'Los mensajes más antiguos más allá de este número se pliegan en un resumen continuo. El plan gratuito está fijado en 20.',
    cli_cache_label: 'Minutos tras los cuales un chat inicia una sesión nueva',
    cli_cache_hint: "Tras estos minutos sin mensajes, un chat inicia una sesión de IA nueva a partir de su resumen y los mensajes recientes, en vez de continuar la anterior, cuya caché ha caducado. Valor por defecto y plan gratuito: 60.",
    segment_premium: 'Premium', segment_terminal: "Terminal",
    terminal_label: "Mostrar un terminal junto al chat",
    terminal_hint: "Abre un terminal interactivo junto al chat del escritorio, en la carpeta del proyecto activo o en tu carpeta personal. Acóplalo a la derecha o abajo, o fíjalo a un chat. Al ocultarlo, la shell sigue ejecutándose; al cerrarlo, termina la sesión. No está disponible en la página pública.",
    premium_hint: "Estos ajustes requieren Premium.",
    sett_hint: 'Todo permanece dentro de mvmOS — la clave API se guarda en el servidor y nunca sale de él.',
    exec_toggle: 'Comandos del servidor', exec_off: 'Solo lectura', exec_confirm: 'Confirmar', exec_auto_short: 'Automático',
    exec_enable_label: 'Permitir que mvmAI ejecute comandos en este servidor', exec_mode_label: 'Cuando quiera ejecutar uno',
    exec_mode_confirm: 'Pedirme confirmación para cada comando', exec_mode_auto: 'Ejecutar automáticamente, sin confirmación',
    model_tool_default: '(predeterminado de la herramienta)', models_found: '{count} modelos encontrados — inicialmente se usa el predeterminado de la herramienta.',
    cli_users_title: 'Cuenta de Linux', cli_user_hint: 'La cuenta de Linux con la que se ejecuta este CLI, tanto en el escritorio como en la página pública. No depende de quién haya iniciado sesión. Root puede editar archivos del servidor; otras cuentas solo tienen sus propios permisos.', cli_user_auto: 'Sin elegir (la cuenta con la que has iniciado sesión)',
    models_failed: 'No se pudo cargar la lista de modelos — se usará el predeterminado de la herramienta.',
    models_unavailable: 'Este CLI no ofrece una lista de modelos — se usará su modelo predeterminado.',
    projects_title: 'Proyectos', project_new: '+ Nuevo proyecto', no_projects: 'Aún no hay proyectos',
    project_name_label: 'Nombre', project_path_label: 'Carpeta', project_browse: 'Explorar…', project_create: 'Crear',
    project_name_required: 'El nombre del proyecto es obligatorio', project_path_required: 'Elige una carpeta',
    project_del_confirm: '¿Eliminar este proyecto? La carpeta en sí no se modifica.', project_creating: 'Creando…',
    browse_title: 'Elegir una carpeta', browse_select: 'Seleccionar esta carpeta', browse_up: '.. (subir)',
    active_project: 'Proyecto: {name}', loading: 'Cargando…', git_not_repo: 'No es un repositorio git', git_clean: 'Sin cambios', cancel: 'Cancelar',
  },
  fr: {
    title: 'mvmAI', new_chat: '+ Nouvelle discussion', no_sessions: 'Aucune conversation pour le moment',
    placeholder: 'Message à mvmAI…', send: 'Envoyer', stop: 'Arrêter',
    thinking: 'Réflexion…', running: 'Exécution de la commande…',
    welcome_title: 'mvmAI', welcome_sub: 'Demande-moi ce que tu veux.',
    no_provider: 'Aucun fournisseur configuré. Ouvre ⚙ Paramètres, choisis un fournisseur et saisis ta clé API.',
    open_settings: '⚙ Paramètres', settings_btn: '⚙', rename: 'Renommer', delete: 'Supprimer',
    del_confirm: 'Supprimer cette conversation ?', cmd_label: 'Commande', reason_label: 'Raison',
    run_q: 'Exécuter cette commande ?', run_yes: 'Exécuter', run_no: 'Ignorer', output: 'Résultat', exit_code: 'sortie',
    blocked: '⛔ Bloquée', cancelled: "Ignorée par l'utilisateur", dangerous: '⚠ dangereuse',
    err: 'Erreur',
    provider: 'Fournisseur', api_key: 'Clé API', model: 'Modèle (vide = par défaut)',
    base_url: 'URL de base personnalisée (uniquement pour le fournisseur Custom)',
    segment_desktop: 'Bureau', segment_public: 'Page publique',
    pub_provider_label: 'IA de la page publique', pub_provider_same: '(identique au bureau)',
    segment_images: "Images", image_backend_label: "Générateur d’images", image_backend_hint: "Utilisé par tous les modèles qui n’ont pas de générateur d’images propre (fournisseurs d’API, Claude et Gemini CLI, et administrateurs sans accès complet), pour les utilisateurs publics et les applications connectées. Codex avec accès complet dessine avec son propre outil.", image_backend_auto: "Automatique (le premier prêt)", image_backend_off: "Désactivé", image_backend_ready: "prêt", image_backend_wait: "non prêt (pas de clé ou non connecté)", pub_images_label: "Autoriser les utilisateurs publics à créer des images", pub_images_hint: "Désactivé par défaut. Une image prend une minute ou plus et utilise le compte du générateur ; fixez un prix par image dans Apps Hub (Services de crédits) et une limite quotidienne ci-dessous.", pub_images_daily_label: "Images par utilisateur public et par jour (vide = sans limite)",
    pub_bridge_label: "Autoriser les utilisateurs publics à utiliser l'intégration API avec les applications",
    pub_bridge_hint: "Désactivé par défaut. Une fois activé, mvmAI peut lire ou modifier les propres données de l'utilisateur dans ses autres applications installées.",
    segment_compaction: 'Historique', compact_keep_label: 'Messages récents conservés en entier',
    compact_keep_hint: "Les messages plus anciens au-delà de ce nombre sont repliés dans un résumé continu. Le plan gratuit est fixé à 20.",
    cli_cache_label: "Minutes avant qu'un chat démarre une nouvelle session",
    cli_cache_hint: "Après ce nombre de minutes sans message, un chat démarre une nouvelle session d'IA à partir de son résumé et des messages récents, au lieu de poursuivre l'ancienne dont le cache a expiré. Valeur par défaut et plan gratuit : 60.",
    segment_premium: 'Premium', segment_terminal: "Terminal",
    terminal_label: "Afficher un terminal à côté du chat",
    terminal_hint: "Ouvre un terminal interactif à côté du chat du bureau, dans le dossier du projet actif ou votre dossier personnel. Ancrez-le à droite ou en bas, ou épinglez-le à une conversation. Le masquer laisse le shell actif ; le fermer termine la session. Indisponible sur la page publique.",
    premium_hint: "Ces réglages nécessitent Premium.",
    sett_hint: "Tout reste à l'intérieur de mvmOS — la clé API est stockée sur le serveur et ne le quitte jamais.",
    exec_toggle: 'Commandes serveur', exec_off: 'Lecture seule', exec_confirm: 'Confirmation', exec_auto_short: 'Automatique',
    exec_enable_label: 'Autoriser mvmAI à exécuter des commandes sur ce serveur', exec_mode_label: "Quand il veut en exécuter une",
    exec_mode_confirm: 'Me demander de confirmer chaque commande', exec_mode_auto: 'Exécuter automatiquement, sans confirmation',
    model_tool_default: '(valeur par défaut de l’outil)', models_found: '{count} modèles trouvés — la valeur par défaut de l’outil est utilisée initialement.',
    cli_users_title: 'Compte Linux', cli_user_hint: 'Le compte Linux sous lequel ce CLI s’exécute, pour le bureau comme pour la page publique. Il ne dépend pas de la personne connectée. Root peut modifier les fichiers du serveur ; les autres comptes n’ont que leurs propres droits.', cli_user_auto: 'Non choisi (le compte avec lequel vous êtes connecté)',
    models_failed: 'La liste des modèles n’a pas pu être chargée — la valeur par défaut de l’outil sera utilisée.',
    models_unavailable: 'Ce CLI ne fournit pas de liste de modèles — son modèle par défaut sera utilisé.',
    projects_title: 'Projets', project_new: '+ Nouveau projet', no_projects: 'Aucun projet pour le moment',
    project_name_label: 'Nom', project_path_label: 'Dossier', project_browse: 'Parcourir…', project_create: 'Créer',
    project_name_required: 'Le nom du projet est requis', project_path_required: 'Choisissez un dossier',
    project_del_confirm: "Supprimer ce projet ? Le dossier lui-même n'est pas touché.", project_creating: 'Création…',
    browse_title: 'Choisir un dossier', browse_select: 'Sélectionner ce dossier', browse_up: '.. (remonter)',
    active_project: 'Projet : {name}', loading: 'Chargement…', git_not_repo: "Ce n'est pas un dépôt git", git_clean: 'Aucun changement', cancel: 'Annuler',
  },
  ja: {
    title: 'mvmAI', new_chat: '+ 新しいチャット', no_sessions: 'まだ会話がありません',
    placeholder: 'mvmAIへのメッセージ…', send: '送信', stop: '停止',
    thinking: '考え中…', running: 'コマンドを実行中…',
    welcome_title: 'mvmAI', welcome_sub: '何でも聞いてください。',
    no_provider: 'プロバイダーが設定されていません。⚙ 設定を開き、プロバイダーを選んでAPIキーを入力してください。',
    open_settings: '⚙ 設定', settings_btn: '⚙', rename: '名前を変更', delete: '削除',
    del_confirm: 'この会話を削除しますか?', cmd_label: 'コマンド', reason_label: '理由',
    run_q: 'このコマンドを実行しますか?', run_yes: '実行', run_no: 'スキップ', output: '出力', exit_code: '終了コード',
    blocked: '⛔ ブロック済み', cancelled: 'ユーザーによりスキップ', dangerous: '⚠ 危険',
    err: 'エラー',
    provider: 'プロバイダー', api_key: 'APIキー', model: 'モデル (空欄でデフォルト)',
    base_url: 'カスタムベースURL (Customプロバイダーのみ)',
    segment_desktop: 'デスクトップ', segment_public: '公開ページ',
    pub_provider_label: '公開ページのAI', pub_provider_same: '(デスクトップと同じ)',
    segment_images: "画像", image_backend_label: "画像生成", image_backend_hint: "独自の画像生成機能を持たないすべてのモデル（API プロバイダー、Claude と Gemini CLI、フルアクセスのない管理者）が、公開ユーザーや接続されたアプリのために使います。フルアクセスの Codex は自身のツールで描画します。", image_backend_auto: "自動（最初に利用可能なもの）", image_backend_off: "オフ", image_backend_ready: "利用可能", image_backend_wait: "未準備（キーなし、またはサインインしていません）", pub_images_label: "公開ページのユーザーに画像作成を許可", pub_images_hint: "デフォルトはオフです。画像は1分以上かかり、生成元のアカウントを使います。画像ごとの価格は Apps Hub（クレジットサービス）で、1日の上限は下で設定します。", pub_images_daily_label: "公開ユーザー1人あたり1日の画像数（空欄＝無制限）",
    pub_bridge_label: '公開ユーザーにアプリデータAPI連携の利用を許可する',
    pub_bridge_hint: '初期設定ではオフです。オンにすると、mvmAIはユーザー自身の他のインストール済みアプリのデータを読み書きできます。',
    segment_compaction: '履歴', compact_keep_label: '完全な形で保持する直近メッセージ数',
    compact_keep_hint: 'これを超える古いメッセージは、継続的な要約にまとめられます。無料プランは20件に固定されています。',
    cli_cache_label: 'チャットが新しいセッションを始めるまでの分数',
    cli_cache_hint: "この分数だけメッセージがないと、チャットはキャッシュが切れた古いセッションを続けず、要約と最近のメッセージから新しいAIセッションを始めます。既定値と無料プランは60分です。",
    segment_premium: 'Premium', segment_terminal: "ターミナル",
    terminal_label: "チャットの横にターミナルを表示する",
    terminal_hint: "デスクトップのチャットの横に対話型ターミナルを開きます。作業ディレクトリはアクティブなプロジェクトのフォルダー、またはホームフォルダーです。右側や下部に配置したり、チャットに固定できます。非表示にしてもシェルは動作を続け、閉じるとセッションが終了します。公開ページでは利用できません。",
    premium_hint: "これらの設定には Premium が必要です。",
    sett_hint: 'すべてmvmOS内に留まります — APIキーはサーバーに保存され、外部に出ることはありません。',
    exec_toggle: 'サーバーコマンド', exec_off: '読み取り専用', exec_confirm: '確認あり', exec_auto_short: '自動',
    exec_enable_label: 'mvmAIがこのサーバーでコマンドを実行できるようにする', exec_mode_label: 'コマンドを実行したいとき',
    exec_mode_confirm: 'コマンドごとに確認を求める', exec_mode_auto: '確認なしで自動実行する',
    model_tool_default: '（ツールのデフォルト）', models_found: '{count}個のモデルが見つかりました — 初期状態ではツールのデフォルトを使用します。',
    cli_users_title: 'Linux アカウント', cli_user_hint: 'この CLI を実行する Linux アカウントです。デスクトップでも公開ページでも同じで、ログインしているユーザーには依存しません。root はサーバーのファイルを編集できますが、他のアカウントは自身の権限だけを持ちます。', cli_user_auto: '未選択（ログイン中のアカウント）',
    models_failed: 'モデル一覧を読み込めませんでした — ツールのデフォルトを使用します。',
    models_unavailable: 'このCLIはモデル一覧を提供していません — デフォルトモデルを使用します。',
    projects_title: 'プロジェクト', project_new: '+ 新規プロジェクト', no_projects: 'まだプロジェクトがありません',
    project_name_label: '名前', project_path_label: 'フォルダ', project_browse: '参照…', project_create: '作成',
    project_name_required: 'プロジェクト名は必須です', project_path_required: 'フォルダを選択してください',
    project_del_confirm: 'このプロジェクトを削除しますか？フォルダ自体は削除されません。', project_creating: '作成中…',
    browse_title: 'フォルダを選択', browse_select: 'このフォルダを選択', browse_up: '..（上へ）',
    active_project: 'プロジェクト: {name}', loading: '読み込み中…', git_not_repo: 'gitリポジトリではありません', git_clean: '変更なし', cancel: 'キャンセル',
  },
  'pt-BR': {
    title: 'mvmAI', new_chat: '+ Nova conversa', no_sessions: 'Ainda não há conversas',
    placeholder: 'Mensagem para o mvmAI…', send: 'Enviar', stop: 'Parar',
    thinking: 'Pensando…', running: 'Executando comando…',
    welcome_title: 'mvmAI', welcome_sub: 'Pergunte qualquer coisa.',
    no_provider: 'Nenhum provedor configurado. Abra ⚙ Configurações, escolha um provedor e informe sua chave de API.',
    open_settings: '⚙ Configurações', settings_btn: '⚙', rename: 'Renomear', delete: 'Excluir',
    del_confirm: 'Excluir esta conversa?', cmd_label: 'Comando', reason_label: 'Motivo',
    run_q: 'Executar este comando?', run_yes: 'Executar', run_no: 'Pular', output: 'Saída', exit_code: 'saída',
    blocked: '⛔ Bloqueado', cancelled: 'Ignorado pelo usuário', dangerous: '⚠ perigoso',
    err: 'Erro',
    provider: 'Provedor', api_key: 'Chave de API', model: 'Modelo (vazio = padrão)',
    base_url: 'URL base personalizada (apenas para provedor Custom)',
    segment_desktop: 'Desktop', segment_public: 'Página pública',
    pub_provider_label: 'IA da página pública', pub_provider_same: '(igual ao desktop)',
    segment_images: "Imagens", image_backend_label: "Gerador de imagens", image_backend_hint: "Usado por todos os modelos que não têm um gerador de imagens próprio (provedores de API, Claude e Gemini CLI e administradores sem acesso total), para usuários públicos e aplicativos conectados. O Codex com acesso total desenha com a sua própria ferramenta.", image_backend_auto: "Automático (o primeiro pronto)", image_backend_off: "Desligado", image_backend_ready: "pronto", image_backend_wait: "não pronto (sem chave ou sem login)", pub_images_label: "Permitir que usuários públicos criem imagens", pub_images_hint: "Desligado por padrão. Uma imagem leva um minuto ou mais e usa a conta do gerador; defina o preço por imagem no Apps Hub (Serviços de créditos) e o limite diário abaixo.", pub_images_daily_label: "Imagens por usuário público por dia (vazio = sem limite)",
    pub_bridge_label: 'Permitir que usuários públicos usem a integração de API com os apps',
    pub_bridge_hint: 'Desativado por padrão. Quando ativado, o mvmAI pode ler ou alterar os próprios dados do usuário em seus outros apps instalados.',
    segment_compaction: 'Histórico', compact_keep_label: 'Mensagens recentes mantidas na íntegra',
    compact_keep_hint: 'Mensagens mais antigas além dessa quantidade são condensadas em um resumo contínuo. O plano gratuito é fixo em 20.',
    cli_cache_label: 'Minutos para um chat iniciar uma nova sessão',
    cli_cache_hint: "Após esse número de minutos sem mensagens, um chat inicia uma nova sessão de IA a partir do resumo e das mensagens recentes, em vez de continuar a anterior, cujo cache expirou. Padrão e plano gratuito: 60.",
    segment_premium: 'Premium', segment_terminal: "Terminal",
    terminal_label: "Mostrar um terminal ao lado do chat",
    terminal_hint: "Abre um terminal interativo ao lado do chat no desktop, na pasta do projeto ativo ou na sua pasta pessoal. Encaixe à direita ou embaixo, ou fixe a uma conversa. Ocultar mantém o shell em execução; fechar encerra a sessão do terminal. Não está disponível na página pública.",
    premium_hint: "Estas configurações exigem Premium.",
    sett_hint: 'Tudo permanece dentro do mvmOS — a chave de API fica armazenada no servidor e nunca sai dele.',
    exec_toggle: 'Comandos do servidor', exec_off: 'Somente leitura', exec_confirm: 'Confirmar', exec_auto_short: 'Automático',
    exec_enable_label: 'Permitir que o mvmAI execute comandos neste servidor', exec_mode_label: 'Quando quiser executar um',
    exec_mode_confirm: 'Pedir confirmação para cada comando', exec_mode_auto: 'Executar automaticamente, sem confirmação',
    model_tool_default: '(padrão da ferramenta)', models_found: '{count} modelos encontrados — inicialmente, o padrão da ferramenta é usado.',
    cli_users_title: 'Conta do Linux', cli_user_hint: 'A conta do Linux com a qual este CLI é executado, tanto no desktop quanto na página pública. Não depende de quem está logado. O root pode editar arquivos do servidor; outras contas têm apenas as próprias permissões.', cli_user_auto: 'Não escolhida (a conta com a qual você está logado)',
    models_failed: 'Não foi possível carregar a lista de modelos — o padrão da ferramenta será usado.',
    models_unavailable: 'Esta CLI não fornece uma lista de modelos — seu modelo padrão será usado.',
    projects_title: 'Projetos', project_new: '+ Novo projeto', no_projects: 'Ainda não há projetos',
    project_name_label: 'Nome', project_path_label: 'Pasta', project_browse: 'Procurar…', project_create: 'Criar',
    project_name_required: 'O nome do projeto é obrigatório', project_path_required: 'Escolha uma pasta',
    project_del_confirm: 'Excluir este projeto? A pasta em si não é afetada.', project_creating: 'Criando…',
    browse_title: 'Escolher uma pasta', browse_select: 'Selecionar esta pasta', browse_up: '.. (subir)',
    active_project: 'Projeto: {name}', loading: 'Carregando…', git_not_repo: 'Não é um repositório git', git_clean: 'Sem alterações', cancel: 'Cancelar',
  },
  ru: {
    title: 'mvmAI', new_chat: '+ Новый чат', no_sessions: 'Пока нет разговоров',
    placeholder: 'Сообщение для mvmAI…', send: 'Отправить', stop: 'Стоп',
    thinking: 'Думаю…', running: 'Выполняю команду…',
    welcome_title: 'mvmAI', welcome_sub: 'Спрашивай что угодно.',
    no_provider: 'Провайдер не настроен. Открой ⚙ Настройки, выбери провайдера и введи API-ключ.',
    open_settings: '⚙ Настройки', settings_btn: '⚙', rename: 'Переименовать', delete: 'Удалить',
    del_confirm: 'Удалить этот разговор?', cmd_label: 'Команда', reason_label: 'Причина',
    run_q: 'Выполнить эту команду?', run_yes: 'Выполнить', run_no: 'Пропустить', output: 'Результат', exit_code: 'код выхода',
    blocked: '⛔ Заблокировано', cancelled: 'Пропущено пользователем', dangerous: '⚠ опасно',
    err: 'Ошибка',
    provider: 'Провайдер', api_key: 'API-ключ', model: 'Модель (пусто = по умолчанию)',
    base_url: 'Свой базовый URL (только для провайдера Custom)',
    segment_desktop: 'Рабочий стол', segment_public: 'Публичная страница',
    pub_provider_label: 'ИИ для публичной страницы', pub_provider_same: '(как на десктопе)',
    segment_images: "Картинки", image_backend_label: "Генератор картинок", image_backend_hint: "Используется всеми моделями, у которых нет собственного генератора картинок (API-провайдеры, Claude и Gemini CLI и администраторы без полного доступа), для публичных пользователей и подключённых приложений. Codex с полным доступом рисует собственным инструментом.", image_backend_auto: "Автоматически (первый готовый)", image_backend_off: "Выключен", image_backend_ready: "готов", image_backend_wait: "не готов (нет ключа или не выполнен вход)", pub_images_label: "Разрешить публичным пользователям создавать картинки", pub_images_hint: "По умолчанию выключено. Картинка создаётся минуту и дольше и расходует аккаунт генератора; цену за картинку задайте в Apps Hub (Кредитные услуги), дневной лимит — ниже.", pub_images_daily_label: "Картинок на публичного пользователя в день (пусто = без лимита)",
    pub_bridge_label: 'Разрешить публичным пользователям использовать API-интеграцию с приложениями',
    pub_bridge_hint: 'По умолчанию выключено. Когда включено, mvmAI может читать или изменять собственные данные пользователя в его других установленных приложениях.',
    segment_compaction: 'История', compact_keep_label: 'Недавние сообщения, сохраняемые полностью',
    compact_keep_hint: 'Более старые сообщения сверх этого сворачиваются в текущее резюме. В бесплатном плане зафиксировано значение 20.',
    cli_cache_label: 'Минуты до начала новой сессии в чате',
    cli_cache_hint: "Если за это число минут не было сообщений, чат начинает новую сессию ИИ из резюме и последних сообщений, а не продолжает старую, кэш которой истёк. По умолчанию и в бесплатном плане: 60.",
    segment_premium: 'Premium', segment_terminal: "Терминал",
    terminal_label: "Показывать терминал рядом с чатом",
    terminal_hint: "Открывает интерактивный терминал рядом с чатом на рабочем столе, в папке активного проекта или домашней папке. Закрепите его справа, снизу или за чатом. При скрытии оболочка продолжает работать, при закрытии сеанс терминала завершается. На публичной странице недоступен.",
    premium_hint: "Эти настройки требуют Premium.",
    sett_hint: 'Всё остаётся внутри mvmOS — API-ключ хранится на сервере и никогда не покидает его.',
    exec_toggle: 'Команды на сервере', exec_off: 'Только чтение', exec_confirm: 'С подтверждением', exec_auto_short: 'Автоматически',
    exec_enable_label: 'Разрешить mvmAI выполнять команды на этом сервере', exec_mode_label: 'Когда хочет выполнить команду',
    exec_mode_confirm: 'Спрашивать подтверждение для каждой команды', exec_mode_auto: 'Выполнять автоматически, без подтверждения',
    model_tool_default: '(по умолчанию инструмента)', models_found: 'Найдено моделей: {count} — изначально используется настройка инструмента по умолчанию.',
    cli_users_title: 'Учётная запись Linux', cli_user_hint: 'Учётная запись Linux, от имени которой работает этот CLI, и на рабочем столе, и на публичной странице. Она не зависит от того, кто вошёл в систему. Root может менять файлы сервера; у других учётных записей только собственные права.', cli_user_auto: 'Не выбрана (учётная запись, под которой вы вошли)',
    models_failed: 'Не удалось загрузить список моделей — будет использована настройка инструмента по умолчанию.',
    models_unavailable: 'Этот CLI не предоставляет список моделей — будет использована его модель по умолчанию.',
    projects_title: 'Проекты', project_new: '+ Новый проект', no_projects: 'Пока нет проектов',
    project_name_label: 'Имя', project_path_label: 'Папка', project_browse: 'Обзор…', project_create: 'Создать',
    project_name_required: 'Имя проекта обязательно', project_path_required: 'Выберите папку',
    project_del_confirm: 'Удалить этот проект? Сама папка не будет затронута.', project_creating: 'Создание…',
    browse_title: 'Выбрать папку', browse_select: 'Выбрать эту папку', browse_up: '.. (вверх)',
    active_project: 'Проект: {name}', loading: 'Загрузка…', git_not_repo: 'Не является git-репозиторием', git_clean: 'Нет изменений', cancel: 'Отмена',
  },
  'zh-CN': {
    title: 'mvmAI', new_chat: '+ 新对话', no_sessions: '暂无对话',
    placeholder: '给 mvmAI 发消息…', send: '发送', stop: '停止',
    thinking: '思考中…', running: '正在执行命令…',
    welcome_title: 'mvmAI', welcome_sub: '尽管问吧。',
    no_provider: '尚未配置提供商。打开 ⚙ 设置，选择提供商并输入你的 API 密钥。',
    open_settings: '⚙ 设置', settings_btn: '⚙', rename: '重命名', delete: '删除',
    del_confirm: '删除此对话？', cmd_label: '命令', reason_label: '原因',
    run_q: '要执行此命令吗？', run_yes: '执行', run_no: '跳过', output: '输出', exit_code: '退出码',
    blocked: '⛔ 已阻止', cancelled: '已被用户跳过', dangerous: '⚠ 危险',
    err: '错误',
    provider: '提供商', api_key: 'API 密钥', model: '模型 (留空为默认)',
    base_url: '自定义基础 URL (仅适用于 Custom 提供商)',
    segment_desktop: '桌面端', segment_public: '公开页面',
    pub_provider_label: '公开页面 AI', pub_provider_same: '(与桌面端相同)',
    segment_images: "图片", image_backend_label: "图片生成器", image_backend_hint: "供所有没有自带图片生成器的模型使用（API 提供商、Claude 和 Gemini CLI，以及没有完全访问权限的管理员），也适用于公开用户和已连接的应用。拥有完全访问权限的 Codex 使用自己的工具绘图。", image_backend_auto: "自动（第一个可用的）", image_backend_off: "关闭", image_backend_ready: "可用", image_backend_wait: "不可用（没有密钥或未登录）", pub_images_label: "允许公开页面用户生成图片", pub_images_hint: "默认关闭。一张图片需要一分钟或更久，并使用生成器的账户；每张图片的价格在 Apps Hub（点数服务）中设置，每日上限见下方。", pub_images_daily_label: "每位公开用户每天的图片数（留空 = 不限）",
    pub_bridge_label: '允许公开用户使用应用数据 API 集成',
    pub_bridge_hint: '默认关闭。开启后，mvmAI 可以读取或更改用户自己在其他已安装应用中的数据。',
    segment_compaction: '历史记录', compact_keep_label: '完整保留的最近消息数',
    compact_keep_hint: '超出此数量的较旧消息会被折叠进一个持续更新的摘要。免费版固定为 20。',
    cli_cache_label: '聊天开启新会话前的分钟数',
    cli_cache_hint: "超过此分钟数没有消息时，聊天会根据摘要和最近的消息开启新的 AI 会话，而不是继续缓存已过期的旧会话。默认值和免费版：60。",
    segment_premium: 'Premium', segment_terminal: "终端",
    terminal_label: "在聊天旁边显示终端",
    terminal_hint: "在桌面聊天旁打开交互式终端，起始目录为当前项目文件夹或个人主目录。可停靠在右侧或底部，也可固定到聊天。隐藏时 shell 继续运行，关闭时结束终端会话。公开页面不提供此功能。",
    premium_hint: "这些设置需要 Premium。",
    sett_hint: '一切都保留在 mvmOS 内部 — API 密钥保存在服务器上，永远不会离开。',
    exec_toggle: '服务器命令', exec_off: '只读', exec_confirm: '需确认', exec_auto_short: '自动',
    exec_enable_label: '允许 mvmAI 在此服务器上执行命令', exec_mode_label: '当它想执行命令时',
    exec_mode_confirm: '每条命令都要我确认', exec_mode_auto: '自动执行，无需确认',
    model_tool_default: '（工具默认值）', models_found: '找到 {count} 个模型 — 初始使用工具默认值。',
    cli_users_title: 'Linux 账户', cli_user_hint: '此 CLI 运行所用的 Linux 账户，桌面端和公开页面相同，与谁登录无关。root 可以修改服务器文件；其他账户只有自己的权限。', cli_user_auto: '未选择（使用你登录的账户）',
    models_failed: '无法加载模型列表 — 将使用工具默认值。',
    models_unavailable: '此 CLI 不提供模型列表 — 将使用其默认模型。',
    projects_title: '项目', project_new: '+ 新建项目', no_projects: '还没有项目',
    project_name_label: '名称', project_path_label: '文件夹', project_browse: '浏览…', project_create: '创建',
    project_name_required: '项目名称为必填项', project_path_required: '选择一个文件夹',
    project_del_confirm: '删除此项目？文件夹本身不会被删除。', project_creating: '创建中…',
    browse_title: '选择文件夹', browse_select: '选择此文件夹', browse_up: '..（上一级）',
    active_project: '项目：{name}', loading: '加载中…', git_not_repo: '不是 git 仓库', git_clean: '没有更改', cancel: '取消',
  },
};
function _ait(key) { const lang = window.mvmOS?.lang || 'en'; return (_mvmai18n[lang] || _mvmai18n.en)[key] || key; }

function _loadMvmaiScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = window.asset(src);
    script.onload = resolve;
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

async function _loadMvmaiWidget() {
  if (!window.MVMAI_I18N) await _loadMvmaiScript('/apps/mvmai/i18n.js');
  if (!window.MvmaiWidget) await _loadMvmaiScript('/apps/mvmai/mvmai-widget.js');
}

const _DEFAULT_PROMPT =
  'You are mvmAI. Answer clearly and concisely. Server and app access is determined only by the tools supplied by mvmAI.';

mvmOS.registerApp({
  id: 'mvmai',
  name: _ait('title'),
  icon: '🤖',
  requires_apphub: true,
  trayable: true,
  settings: [],
  async renderSettingsExtra(wrap, saved) {
    const isBg = (window.mvmOS?.lang || 'en') === 'bg';
    const _MODELS = _MVMAI_MODELS;
    const NO_KEY = ['ollama'];
    const savedProvider = saved?.provider || 'gemini';
    const savedModel    = saved?.model    || '';

    function _savedKey(p) {
      return saved?.[`api_key_${p}`] ?? (p === savedProvider ? saved?.api_key || '' : '');
    }

    const _row = (c) => `<div style="display:flex;flex-direction:column;gap:4px">${c}</div>`;
    const _lbl = (t) => `<label style="font-size:.8rem;color:var(--text-dim)">${t}</label>`;

    // load CLI providers from backend
    let cliProviders = [];
    try {
      const r = await fetch('/api/mvmai/cli-providers');
      cliProviders = (await r.json()).cli_providers || [];
    } catch(_) {}

    // build provider options: CLI first (if any), then separator, then API
    const apiOptions = [
      { value: 'gemini',     label: 'Google Gemini' },
      { value: 'openai',     label: 'OpenAI' },
      { value: 'groq',       label: 'Groq' },
      { value: 'openrouter', label: 'OpenRouter' },
      { value: 'deepseek',   label: 'DeepSeek' },
      { value: 'qwen',       label: 'Qwen (DashScope)' },
      { value: 'mistral',    label: 'Mistral' },
      { value: 'ollama',     label: 'Ollama (local)' },
      { value: 'custom',     label: 'Custom' },
    ];

    function _buildProviderOptions(selectedValue) {
      let html = '';
      if (cliProviders.length) {
        html += `<optgroup label="${isBg ? 'Инсталирани CLI' : 'Installed CLI'}">`;
        cliProviders.forEach(p => {
          html += `<option value="${p.id}" ${selectedValue === p.id ? 'selected' : ''}>${p.name}</option>`;
        });
        html += `</optgroup><optgroup label="${isBg ? 'С API ключ' : 'With API key'}">`;
        apiOptions.forEach(p => {
          html += `<option value="${p.value}" ${selectedValue === p.value ? 'selected' : ''}>${p.label}</option>`;
        });
        html += `</optgroup>`;
      } else {
        apiOptions.forEach(p => {
          html += `<option value="${p.value}" ${selectedValue === p.value ? 'selected' : ''}>${p.label}</option>`;
        });
      }
      return html;
    }
    const providerOptionsHtml = _buildProviderOptions(savedProvider);
    const pubProviderOptionsHtml = _buildProviderOptions(saved?.pub_provider || '');

    wrap.style.cssText = 'display:flex;flex-direction:column;gap:10px;margin-top:4px';
    wrap.innerHTML = `
      <div style="font-weight:600;font-size:.85rem">${_ait('segment_desktop')}</div>
      ${_row(`${_lbl(isBg ? 'Провайдър' : 'Provider')}
        <select id="mvmai-provider-sel" class="s-input">${providerOptionsHtml}</select>`)}
      <div id="mvmai-key-row">
        ${_row(`${_lbl(isBg ? 'API ключ' : 'API key')}
          <input id="mvmai-key-inp" type="password" class="s-input" autocomplete="new-password">`)}
      </div>
      ${_row(`${_lbl(isBg ? 'Модел' : 'Model')}
        <select id="mvmai-model-sel" class="s-input"></select>
        <select id="mvmai-model-cli-sel" class="s-input" style="display:none"></select>
        <input id="mvmai-model-cli-inp" type="text" class="s-input" style="display:none">
        <div id="mvmai-models-status" style="font-size:.75rem;color:var(--text-dim);min-height:1.2em"></div>`)}
      <div id="mvmai-cliusers-block" style="display:none;flex-direction:column;gap:6px">
        <div style="font-weight:600;font-size:.85rem">${_ait('cli_users_title')}</div>
        <div style="font-size:.74rem;color:var(--text-dim)">${_ait('cli_user_hint')}</div>
        <div id="mvmai-cliusers-list" style="display:flex;flex-direction:column;gap:6px"></div>
      </div>
      <div id="mvmai-baseurl-row" style="display:none;flex-direction:column;gap:4px">
        ${_lbl(isBg ? 'Base URL (само за Custom)' : 'Base URL (Custom provider only)')}
        <input id="mvmai-baseurl-inp" type="text" class="s-input" value="${saved?.base_url || ''}">
      </div>
      <hr style="border:none;border-top:1px solid var(--border);margin:4px 0;opacity:.6">
      <div style="display:flex;flex-direction:column;gap:10px">
        <div style="font-weight:600;font-size:.85rem">${_ait('segment_images')}</div>
        ${_row(`${_lbl(_ait('image_backend_label'))}
          <select id="mvmai-image-backend-sel" class="s-input"></select>
          <div id="mvmai-image-backend-status" style="font-size:.75rem;color:var(--text-dim);min-height:1.2em"></div>
          <div style="font-size:.74rem;color:var(--text-dim)">${_ait('image_backend_hint')}</div>`)}
        ${_row(`<label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:.85rem">
            <input type="checkbox" id="mvmai-pub-images-chk" ${saved?.pub_images_enabled ? 'checked' : ''}>
            ${_ait('pub_images_label')}
          </label>
          <div style="font-size:.74rem;color:var(--text-dim)">${_ait('pub_images_hint')}</div>`)}
        ${_row(`${_lbl(_ait('pub_images_daily_label'))}
          <input id="mvmai-pub-images-daily" type="number" min="0" max="1000" step="1" class="s-input" value="${saved?.pub_images_daily || ''}">`)}
      </div>
      <hr style="border:none;border-top:1px solid var(--border);margin:4px 0;opacity:.6">
      <div id="mvmai-premium-segment" style="display:flex;flex-direction:column;gap:10px">
        <div style="font-weight:600;font-size:.85rem">${_ait('segment_premium')}</div>
        <div style="display:flex;flex-direction:column;gap:10px">
        <div style="font-weight:600;font-size:.85rem">${_ait('segment_public')}</div>
        ${_row(`${_lbl(_ait('pub_provider_label'))}
          <select id="mvmai-pub-provider-sel" class="s-input">
            <option value="">${_ait('pub_provider_same')}</option>
            ${pubProviderOptionsHtml}
          </select>`)}
        ${_row(`${_lbl(isBg ? 'Модел' : 'Model')}
          <select id="mvmai-pub-model-sel" class="s-input"></select>
          <select id="mvmai-pub-model-cli-sel" class="s-input" style="display:none"></select>
          <input id="mvmai-pub-model-cli-inp" type="text" class="s-input" style="display:none">
          <div id="mvmai-pub-models-status" style="font-size:.75rem;color:var(--text-dim);min-height:1.2em"></div>`)}
        ${_row(`<label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:.85rem">
            <input type="checkbox" id="mvmai-pub-bridge-chk" ${saved?.pub_data_bridge_enabled ? 'checked' : ''}>
            ${_ait('pub_bridge_label')}
          </label>
          <div style="font-size:.74rem;color:var(--text-dim)">${_ait('pub_bridge_hint')}</div>`)}
        </div>
        <div style="display:flex;flex-direction:column;gap:10px">
        <div style="font-weight:600;font-size:.85rem">${_ait('segment_compaction')}</div>
        ${_row(`${_lbl(_ait('compact_keep_label'))}
          <input id="mvmai-compact-keep-inp" type="number" min="4" max="200" step="1" class="s-input"
            value="${saved?.compact_keep_recent || ''}" placeholder="20">
          <div style="font-size:.74rem;color:var(--text-dim)">${_ait('compact_keep_hint')}</div>`)}
        ${_row(`${_lbl(_ait('cli_cache_label'))}
          <input id="mvmai-cli-cache-inp" type="number" min="1" max="1440" step="1" class="s-input"
            value="${saved?.cli_cache_minutes || ''}" placeholder="60">
          <div style="font-size:.74rem;color:var(--text-dim)">${_ait('cli_cache_hint')}</div>`)}
        </div>
        <div style="display:flex;flex-direction:column;gap:6px">
          <label style="display:flex;align-items:center;gap:8px;font-size:.85rem">
            <input type="checkbox" id="mvmai-agents-chk" ${saved?.agents_enabled ? 'checked' : ''}>
            <span id="mvmai-agents-label"></span>
          </label>
          <div id="mvmai-agents-hint" style="font-size:.74rem;color:var(--text-dim)"></div>
          <label style="font-size:.8rem"><span id="mvmai-agent-search-label"></span>
            <input id="mvmai-agent-search-key" type="password" class="s-input" autocomplete="new-password">
          </label><div id="mvmai-agent-search-hint" style="font-size:.74rem;color:var(--text-dim)"></div>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px">
          <div style="font-weight:600;font-size:.85rem">${_ait('segment_terminal')}</div>
          ${_row(`<label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:.85rem">
              <input type="checkbox" id="mvmai-terminal-chk" ${saved?.terminal_enabled ? 'checked' : ''}>
              ${_ait('terminal_label')}
            </label>
            <div style="font-size:.74rem;color:var(--text-dim)">${_ait('terminal_hint')}</div>`)}
        </div>
      </div>
      <div style="font-size:.74rem;color:var(--text-dim)">${_ait('sett_hint')}</div>`;

    const provSel    = wrap.querySelector('#mvmai-provider-sel');
    const keyRow     = wrap.querySelector('#mvmai-key-row');
    const keyInp     = wrap.querySelector('#mvmai-key-inp');
    const sel        = wrap.querySelector('#mvmai-model-sel');
    const cliModelSel = wrap.querySelector('#mvmai-model-cli-sel');
    const cliModelInp = wrap.querySelector('#mvmai-model-cli-inp');
    const status     = wrap.querySelector('#mvmai-models-status');
    const baseUrlRow = wrap.querySelector('#mvmai-baseurl-row');
    const baseUrlInp = wrap.querySelector('#mvmai-baseurl-inp');

    function _isCli(p) { return p.endsWith('-cli'); }
    function _isFetch(p) { return (_MODELS[p]?.length === 0); }

    function _fillModelSelectInto(targetSel, models, current) {
      targetSel.innerHTML = `<option value="">${isBg ? '(по подразбиране)' : '(provider default)'}</option>`;
      const all = (current && !models.includes(current)) ? [current, ...models] : models;
      all.forEach(m => {
        const o = document.createElement('option');
        o.value = m; o.textContent = m;
        if (m === current) o.selected = true;
        targetSel.appendChild(o);
      });
      if (!current) targetSel.value = '';
    }

    // Shared by the desktop and public-page model controls — refs point at
    // whichever pair of select/input/status elements is being updated, and
    // keyForFetch supplies the API key to use when a provider's model list
    // has to be fetched live (the public segment has no key input of its
    // own, so it reuses whatever key is already saved for that provider).
    async function _updateModelControls(refs, provider, current, keyForFetch) {
      const cli = _isCli(provider);
      refs.status.textContent = '';
      refs.status.style.color = '';
      if (cli) {
        refs.sel.style.display = 'none';
        refs.cliInp.style.display = 'none';
        const cliInfo = cliProviders.find(p => p.id === provider);
        const choices = (cliInfo && cliInfo.model_choices) || [];
        refs.cliSel.style.display = '';
        refs.cliSel.innerHTML = `<option value="">${_ait('model_tool_default')}</option>`;
        choices.forEach(m => {
          const option = document.createElement('option');
          option.value = m;
          option.textContent = m;
          refs.cliSel.appendChild(option);
        });
        refs.cliSel.value = choices.includes(current) ? current : '';
        if (cliInfo?.models_dynamic && choices.length) {
          refs.status.textContent = _ait('models_found').replace('{count}', choices.length);
        } else if (cliInfo?.models_dynamic) {
          refs.status.textContent = _ait('models_failed');
        } else if (!choices.length) {
          refs.status.textContent = _ait('models_unavailable');
        }
        return;
      }
      refs.sel.style.display = '';
      refs.cliSel.style.display = 'none';
      refs.cliInp.style.display = 'none';

      if (!_isFetch(provider)) {
        _fillModelSelectInto(refs.sel, _MODELS[provider], current || '');
        return;
      }
      refs.sel.innerHTML = `<option value="">${isBg ? 'Зарежда…' : 'Loading…'}</option>`;
      try {
        const res = await fetch('/api/mvmai/models', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider, api_key: keyForFetch(provider), base_url: baseUrlInp?.value || saved?.base_url || '' }),
        });
        const d = await res.json();
        if (d.error) {
          _fillModelSelectInto(refs.sel, [], '');
          refs.status.style.color = '#e25555';
          refs.status.textContent = d.error.slice(0, 120);
          return;
        }
        _fillModelSelectInto(refs.sel, d.models, current || '');
        refs.status.textContent = `${d.models.length} ${isBg ? 'модела' : 'models'}`;
      } catch(e) {
        _fillModelSelectInto(refs.sel, [], '');
        refs.status.style.color = '#e25555';
        refs.status.textContent = e.message;
      }
    }

    async function _updateForProvider(provider, current) {
      const cli = _isCli(provider);
      keyRow.style.display     = (cli || NO_KEY.includes(provider)) ? 'none' : '';
      keyInp.value             = cli ? '' : _savedKey(provider);
      baseUrlRow.style.display = (!cli && ['ollama','custom'].includes(provider)) ? 'flex' : 'none';
      await _updateModelControls(
        { sel, cliSel: cliModelSel, cliInp: cliModelInp, status },
        provider, current,
        p => keyInp.value || _savedKey(p),
      );
    }

    // Linux account a CLI provider runs as; stored per provider as
    // cli_user_<id>, shared by the desktop chat and the public page.
    let linuxUsers = ['root'];
    let usableUsers = {};
    try {
      const r = await fetch('/api/mvmai/cli-users');
      const data = await r.json();
      linuxUsers = data.users || linuxUsers;
      usableUsers = data.by_cli || {};
    } catch(_) {}
    const cliUsersBlock = wrap.querySelector('#mvmai-cliusers-block');
    const cliUsersList = wrap.querySelector('#mvmai-cliusers-list');
    cliProviders.forEach(cp => {
      const cur = saved?.[`cli_user_${cp.id}`];
      const usable = (usableUsers[cp.id] || []).length ? usableUsers[cp.id] : ['root'];
      const names = (!cur || usable.includes(cur)) ? usable : [...usable, cur];
      const row = document.createElement('label');
      row.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:.85rem';
      const name = document.createElement('span');
      name.style.cssText = 'min-width:110px';
      name.textContent = cp.name || cp.id;
      const sel = document.createElement('select');
      sel.className = 's-input';
      sel.dataset.cliUser = cp.id;
      const none = document.createElement('option');
      none.value = '';
      none.textContent = _ait('cli_user_auto');
      sel.appendChild(none);
      names.forEach(n => {
        const o = document.createElement('option');
        o.value = n;
        o.textContent = n;
        sel.appendChild(o);
      });
      sel.value = cur || '';
      row.append(name, sel);
      cliUsersList.appendChild(row);
    });
    if (cliProviders.length) cliUsersBlock.style.display = 'flex';

    _updateForProvider(savedProvider, savedModel);
    provSel.addEventListener('change', () => _updateForProvider(provSel.value, ''));
    keyInp.addEventListener('change', () => _updateForProvider(provSel.value, ''));
    baseUrlInp.addEventListener('change', () => _updateForProvider(provSel.value, ''));

    // Public-page AI is a store-premium feature: the whole segment stays
    // visible and browsable, but without premium it's locked behind
    // mvmOS.premiumGate (same pattern as mvmPasswords' TOTP setting) — the
    // actual enforcement lives server-side in apps/mvmai/premium/backend.py
    // (resolve_pub_cfg), this is only the cosmetic desktop lock. It reuses
    // the desktop's own saved API keys/base URL — there's no separate key
    // input for the public provider.
    const pubProvSel   = wrap.querySelector('#mvmai-pub-provider-sel');
    const pubSel       = wrap.querySelector('#mvmai-pub-model-sel');
    const pubCliSel    = wrap.querySelector('#mvmai-pub-model-cli-sel');
    const pubCliInp    = wrap.querySelector('#mvmai-pub-model-cli-inp');
    const pubStatus    = wrap.querySelector('#mvmai-pub-models-status');
    const pubBridgeChk = wrap.querySelector('#mvmai-pub-bridge-chk');

    // The picture generators this server has, and which are ready.
    (async () => {
      const sel = wrap.querySelector('#mvmai-image-backend-sel');
      const status = wrap.querySelector('#mvmai-image-backend-status');
      if (!sel) return;
      let info = { backends: [], choice: saved?.image_backend || 'auto', active: null };
      try { const r = await fetch('/api/mvmai/image-backends'); if (r.ok) info = await r.json(); } catch (e) { /* the list stays short */ }
      const choice = saved?.image_backend || info.choice || 'auto';
      sel.innerHTML = `<option value="auto">${_ait('image_backend_auto')}</option>` +
        info.backends.map(b => `<option value="${b.id}">${b.name} — ${b.ready ? _ait('image_backend_ready') : _ait('image_backend_wait')}</option>`).join('') +
        `<option value="off">${_ait('image_backend_off')}</option>`;
      sel.value = [...sel.options].some(o => o.value === choice) ? choice : 'auto';
      const show = () => {
        const b = info.backends.find(x => x.id === sel.value);
        status.textContent = sel.value === 'off' ? '' : (sel.value === 'auto' ? (info.active ? '✓ ' + (info.backends.find(x => x.id === info.active) || {}).name : '') : (b ? (b.ready ? '✓ ' : '⚠ ') + b.name : ''));
      };
      sel.addEventListener('change', show);
      show();
    })();

    function _pubEffectiveProvider() { return pubProvSel.value || savedProvider; }
    async function _updatePubModel(current) {
      await _updateModelControls(
        { sel: pubSel, cliSel: pubCliSel, cliInp: pubCliInp, status: pubStatus },
        _pubEffectiveProvider(), current,
        p => _savedKey(p),
      );
    }

    const initialPubModel = saved?.pub_model !== undefined ? saved.pub_model : savedModel;
    _updatePubModel(initialPubModel);
    pubProvSel.addEventListener('change', () => _updatePubModel(''));

    // The settings of the Premium block look like any other settings; without
    // Premium they are locked and a click on the block opens the Premium dialog.
    // The enforcement lives server-side (premium/backend.py), this is only the
    // cosmetic desktop lock.
    await _loadMvmaiWidget();
    wrap.querySelector('#mvmai-agents-label').textContent = window.t('mvmai_agent_enable');
    wrap.querySelector('#mvmai-agents-hint').textContent = window.t('mvmai_agent_setting_hint');
    wrap.querySelector('#mvmai-agent-search-label').textContent = window.t('mvmai_agent_search_key');
    wrap.querySelector('#mvmai-agent-search-hint').textContent = window.t('mvmai_agent_search_hint');
    wrap.querySelector('#mvmai-agent-search-key').value = saved?.agent_search_key || '';
    const premiumSegment = wrap.querySelector('#mvmai-premium-segment');
    if (window.mvmOS?.premiumStatus !== 'premium') {
      premiumSegment.querySelectorAll('input, select').forEach(el => el.disabled = true);
    }
    window.mvmOS?.premiumGate?.(premiumSegment, _ait('premium_hint'));
  },

  saveSettingsExtra(panel) {
    const provider    = panel.querySelector('#mvmai-provider-sel')?.value || 'gemini';
    const keyInp      = panel.querySelector('#mvmai-key-inp');
    const baseUrlInp  = panel.querySelector('#mvmai-baseurl-inp');
    const pubProvSel   = panel.querySelector('#mvmai-pub-provider-sel');
    const pubBridgeChk = panel.querySelector('#mvmai-pub-bridge-chk');
    const imageSel = panel.querySelector('#mvmai-image-backend-sel');
    const pubImagesChk = panel.querySelector('#mvmai-pub-images-chk');
    const pubImagesDaily = panel.querySelector('#mvmai-pub-images-daily');
    const terminalChk  = panel.querySelector('#mvmai-terminal-chk');
    const db = mvmOS.db('mvmai');
    const s = (k, v) => db.run('INSERT OR REPLACE INTO cfg (key,value) VALUES (?,?)', [k, JSON.stringify(v)]);
    const saves = [s('provider', provider)];
    const cli = provider.endsWith('-cli');
    const cliModelSel = panel.querySelector('#mvmai-model-cli-sel');
    const cliModelInp = panel.querySelector('#mvmai-model-cli-inp');
    let modelVal;
    if (cli) {
      if (cliModelSel && cliModelSel.style.display !== 'none') modelVal = cliModelSel.value.trim();
      else if (cliModelInp && cliModelInp.style.display !== 'none') modelVal = cliModelInp.value.trim();
    } else {
      modelVal = panel.querySelector('#mvmai-model-sel')?.value.trim();
    }
    if (modelVal !== undefined) saves.push(s('model', modelVal));
    if (keyInp)     saves.push(s(`api_key_${provider}`,  keyInp.value.trim()));
    if (baseUrlInp) saves.push(s('base_url',             baseUrlInp.value.trim()));
    if (pubProvSel) saves.push(s('pub_provider',         pubProvSel.value));

    const pubProvider = (pubProvSel && pubProvSel.value) || provider;
    const pubCli = pubProvider.endsWith('-cli');
    const pubCliModelSel = panel.querySelector('#mvmai-pub-model-cli-sel');
    const pubCliModelInp = panel.querySelector('#mvmai-pub-model-cli-inp');
    let pubModelVal;
    if (pubCli) {
      if (pubCliModelSel && pubCliModelSel.style.display !== 'none') pubModelVal = pubCliModelSel.value.trim();
      else if (pubCliModelInp && pubCliModelInp.style.display !== 'none') pubModelVal = pubCliModelInp.value.trim();
    } else {
      pubModelVal = panel.querySelector('#mvmai-pub-model-sel')?.value.trim();
    }
    if (pubModelVal !== undefined) saves.push(s('pub_model', pubModelVal));
    panel.querySelectorAll('select[data-cli-user]').forEach(el => saves.push(s(`cli_user_${el.dataset.cliUser}`, el.value)));
    if (pubBridgeChk) saves.push(s('pub_data_bridge_enabled', pubBridgeChk.checked));
    if (imageSel && imageSel.options.length) saves.push(s('image_backend', imageSel.value));
    if (pubImagesChk) saves.push(s('pub_images_enabled', pubImagesChk.checked));
    if (pubImagesDaily) {
      const n = parseInt(pubImagesDaily.value.trim(), 10);
      saves.push(s('pub_images_daily', Number.isFinite(n) && n > 0 ? n : null));
    }
    if (terminalChk) saves.push(s('terminal_enabled', terminalChk.checked));
    const agentsChk = panel.querySelector('#mvmai-agents-chk');
    if (agentsChk && !agentsChk.disabled) saves.push(s('agents_enabled', agentsChk.checked));
    const searchKey = panel.querySelector('#mvmai-agent-search-key');
    if (searchKey && !searchKey.disabled) saves.push(s('agent_search_key', searchKey.value.trim()));
    const compactKeepInp = panel.querySelector('#mvmai-compact-keep-inp');
    if (compactKeepInp) {
      const raw = compactKeepInp.value.trim();
      const n = raw ? parseInt(raw, 10) : NaN;
      saves.push(s('compact_keep_recent', (Number.isFinite(n) && n > 0) ? n : null));
    }
    const cliCacheInp = panel.querySelector('#mvmai-cli-cache-inp');
    if (cliCacheInp) {
      const raw = cliCacheInp.value.trim();
      const n = raw ? parseInt(raw, 10) : NaN;
      saves.push(s('cli_cache_minutes', (Number.isFinite(n) && n > 0) ? n : null));
    }
    return Promise.all(saves);
  },
  launch() {
    mvmOS.createWindow({
      id: 'mvmai',
      title: '🤖 ' + _ait('title'),
      icon: '🤖',
      width: 980,
      height: 640,
      appSettings: true,
      onAppSettings() { AppStore.openWindow({ section: 'my-apps', appId: 'mvmai' }); },
      onMount(body) {
        body.style.padding = '0';
        body.style.overflow = 'hidden';
        body.innerHTML = '<div class="mvmai-shared-root" style="height:100%"></div>';
        const root = body.querySelector('.mvmai-shared-root');
        let handle = null;

        async function start() {
          const token = localStorage.getItem('apphub_token');
          if (!token) return;
          await fetch('/api/mvmai/migrate-history', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Pub-Token': token },
          }).catch(() => {});
          await _loadMvmaiWidget();
          handle = window.MvmaiWidget.mount(root, {
            isDesktopApp: true,
            onNeedLogin() { AppHub.requireLogin(() => start()); },
          });
        }

        (window.mvmOS?.i18nReady || Promise.resolve()).then(() => {
          if (typeof AppHub !== 'undefined') AppHub.requireLogin(() => start());
          else start();
        });

        const observer = new MutationObserver(() => {
          if (!document.body.contains(root)) {
            if (handle) handle.destroy();
            observer.disconnect();
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
      },
    });
  },
});

// ── Core ────────────────────────────────────────────────────────────────────────
const AI = (() => {
  const _db = mvmOS.db('mvmai');
  let _root = null;
  let _sessionId = null;
  let _busy = false;
  let _cfg = {};
  let _access = { apps_hub_logged_in: false, is_admin: false };
  let _activeProject = null;   // project tied to the current chat session — fixed at creation
  let _projects = [];

  function _esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  // ── tiny markdown renderer ──────────────────────────────────────────────────
  function _md(src) {
    const blocks = [];
    let text = String(src || '').replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      blocks.push(`<pre class="mvmai-code"><code>${_esc(code.replace(/\n$/, ''))}</code></pre>`);
      return `\x00${blocks.length - 1}\x00`;
    });
    text = _esc(text);
    text = text.replace(/`([^`]+)`/g, '<code class="mvmai-inline">$1</code>');
    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    text = text.replace(/^### (.*)$/gm, '<h4>$1</h4>').replace(/^## (.*)$/gm, '<h3>$1</h3>').replace(/^# (.*)$/gm, '<h3>$1</h3>');
    text = text.replace(/^\s*[-*] (.*)$/gm, '<li>$1</li>').replace(/(<li>[\s\S]*?<\/li>)/g, m => `<ul>${m}</ul>`).replace(/<\/ul>\s*<ul>/g, '');
    text = text.replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>');
    text = text.replace(/\x00(\d+)\x00/g, (_, i) => blocks[+i]);
    return text;
  }

  function _headers(extra = {}) {
    const token = localStorage.getItem('apphub_token');
    return Object.assign({ 'Content-Type': 'application/json' }, token ? { 'X-Pub-Token': token } : {}, extra);
  }

  async function _api(path, body) {
    const res = await fetch('/api/mvmai' + path, {
      method: 'POST', headers: _headers(), body: JSON.stringify(body),
    });
    return res.json();
  }

  async function _apiGet(path) {
    const res = await fetch('/api/mvmai' + path, { headers: _headers() });
    return res.json();
  }

  async function _apiDelete(path) {
    const res = await fetch('/api/mvmai' + path, { method: 'DELETE', headers: _headers() });
    return res.json();
  }

  async function _loadAccess() {
    try {
      const res = await fetch('/api/mvmai/access', { headers: _headers() });
      _access = res.ok ? await res.json() : { apps_hub_logged_in: false, is_admin: false };
    } catch (_) {
      _access = { apps_hub_logged_in: false, is_admin: false };
    }
  }

  // ── DB helpers ────────────────────────────────────────────────────────────────
  const _PROVIDER_NAMES = {
    gemini: 'Gemini', openai: 'OpenAI', groq: 'Groq', openrouter: 'OpenRouter',
    deepseek: 'DeepSeek', qwen: 'Qwen', mistral: 'Mistral', ollama: 'Ollama', custom: 'Custom',
    'claude-cli': 'Claude CLI', 'gemini-cli': 'Gemini CLI', 'ollama-cli': 'Ollama CLI',
    'sgpt-cli': 'shell-gpt', 'aichat-cli': 'aichat', 'llm-cli': 'llm', 'gpt4all-cli': 'GPT4All CLI',
    'codex-cli': 'Codex CLI',
  };

  async function _loadCfg() {
    const rows = await _db.query('SELECT key, value FROM cfg');
    const cfg = {};
    rows.forEach(r => { try { cfg[r.key] = JSON.parse(r.value); } catch (_) { cfg[r.key] = r.value; } });
    _cfg = cfg;
    _updatePlaceholder();
    _updateModelSelect();
    _updateExecBtn();
    return cfg;
  }

  async function _updateModelSelect() {
    const sel = _root?.querySelector('.mvmai-model-quick');
    if (!sel) return;
    const provider = _cfg.provider || 'gemini';
    if (provider.endsWith('-cli')) { sel.style.display = 'none'; return; }
    sel.style.display = '';
    const current  = _cfg.model || '';
    let models = _MVMAI_MODELS[provider] || [];

    if (models.length === 0) {
      // fetch-based provider — load from API (uses saved key from DB)
      sel.innerHTML = `<option value="">${window.mvmOS?.lang === 'bg' ? 'Зарежда…' : 'Loading…'}</option>`;
      try {
        const res = await fetch('/api/mvmai/models', {
          method: 'POST', headers: _headers(),
          body: JSON.stringify({ provider }),
        });
        const d = await res.json();
        models = d.error ? [] : (d.models || []);
      } catch(_) { models = []; }
    }

    sel.innerHTML = `<option value="">${window.mvmOS?.lang === 'bg' ? '(по подразбиране)' : '(default)'}</option>`;
    const all = (current && !models.includes(current)) ? [current, ...models] : models;
    all.forEach(m => {
      const o = document.createElement('option');
      o.value = m; o.textContent = m;
      if (m === current) o.selected = true;
      sel.appendChild(o);
    });
    if (!current) sel.value = '';
  }

  function _updateExecBtn() {
    const btn = _root?.querySelector('.mvmai-exec-btn');
    if (!btn) return;
    const enabled = !!_cfg.exec_enabled;
    const auto = !!_cfg.exec_auto;
    btn.classList.toggle('on', enabled && !auto);
    btn.classList.toggle('auto', enabled && auto);
    btn.querySelector('.mvmai-exec-state').textContent = !enabled ? _ait('exec_off') : (auto ? _ait('exec_auto_short') : _ait('exec_confirm'));
    const mode = !enabled ? 'readonly' : (auto ? 'auto' : 'confirm');
    const radio = _root.querySelector(`.mvmai-exec-menu input[name="mvmai-exec-mode"][value="${mode}"]`);
    if (radio) radio.checked = true;
  }

  async function _saveExecMode(mode) {
    _cfg.exec_enabled = mode !== 'readonly';
    _cfg.exec_auto = mode === 'auto';
    await Promise.all([
      _db.run('INSERT OR REPLACE INTO cfg (key,value) VALUES (?,?)', ['exec_enabled', JSON.stringify(_cfg.exec_enabled)]),
      _db.run('INSERT OR REPLACE INTO cfg (key,value) VALUES (?,?)', ['exec_auto', JSON.stringify(_cfg.exec_auto)]),
    ]);
    _updateExecBtn();
  }

  function _updatePlaceholder() {
    const ta = _root?.querySelector('.mvmai-input textarea');
    if (!ta) return;
    const providerName = _PROVIDER_NAMES[_cfg.provider] || _cfg.provider || 'AI';
    const label = (_cfg.model && !_cfg.provider?.endsWith('-cli')) ? _cfg.model : providerName;
    ta.placeholder = _ait('placeholder').replace('mvmAI', label);
  }
  async function _listSessions() {
    return _db.query('SELECT id, title, updated_at FROM sessions ORDER BY updated_at DESC');
  }
  async function _getSessionProjectId(sid) {
    const rows = await _db.query('SELECT project_id FROM sessions WHERE id=?', [sid]);
    return (rows[0] && rows[0].project_id) || null;
  }
  async function _loadMessages(sid, { forDisplay = false } = {}) {
    const rows = await _db.query('SELECT role, content FROM messages WHERE session_id=? ORDER BY id', [sid]);
    const all = rows.map(r => { try { return JSON.parse(r.content); } catch (_) { return { role: r.role, content: r.content }; } });
    if (forDisplay) return all.filter(m => m.role !== 'summary');
    // for model: one summary (if exists) + last 20 non-summary messages
    const summary = all.find(m => m.role === 'summary');
    const nonSummary = all.filter(m => m.role !== 'summary');
    const recent = nonSummary.slice(-20);
    return [...(summary ? [summary] : []), ...recent];
  }

  const _COMPACT_THRESHOLD = 40;

  async function _maybeCompact(sid) {
    const rows = await _db.query('SELECT id, role, content FROM messages WHERE session_id=? ORDER BY id', [sid]);
    const all = rows.map(r => { let msg; try { msg = JSON.parse(r.content); } catch (_) { msg = { role: r.role, content: r.content }; } return { _rowId: r.id, ...msg }; });
    const prevSummary = all.find(m => m.role === 'summary');
    const nonSummary = all.filter(m => m.role !== 'summary');
    if (nonSummary.length < _COMPACT_THRESHOLD) return;
    const toSummarize = nonSummary.slice(0, nonSummary.length - 20);
    if (!toSummarize.length) return;

    const prevText = prevSummary?.content || null;
    const historyLines = toSummarize
      .filter(m => m.role === 'user' || m.role === 'assistant')
      .map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
      .join('\n');
    const compactInstruction = prevText
      ? `Here is the previous summary:\n${prevText}\n\nHere is the new conversation to add to it:\n${historyLines}\n\nWrite an updated single summary covering everything. Be concise but include key topics, decisions, and context.`
      : `Summarize this conversation concisely. Include key topics, decisions, and important context:\n${historyLines}`;

    const summaryPrompt = [
      _systemMsg(),
      { role: 'user', content: compactInstruction },
    ];

    let summaryText = null;
    try {
      if (_cfg.provider?.endsWith('-cli')) {
        const res = await fetch('/api/mvmai/cli-chat', {
          method: 'POST', headers: _headers(),
          body: JSON.stringify({ provider_id: _cfg.provider, messages: summaryPrompt }),
        });
        const d = await res.json();
        summaryText = d.content || null;
      } else {
        const res = await _api('/chat', { messages: summaryPrompt, tools_enabled: false });
        summaryText = res.message?.content || null;
      }
    } catch(_) {}

    if (!summaryText) return;
    if (prevSummary) await _db.run('DELETE FROM messages WHERE id=?', [prevSummary._rowId]);
    await _saveMessage(sid, { role: 'summary', content: summaryText });
  }
  async function _saveMessage(sid, msg) {
    const now = Math.floor(Date.now() / 1000);
    await _db.run('INSERT INTO messages (session_id, role, content, created_at) VALUES (?,?,?,?)',
      [sid, msg.role, JSON.stringify(msg), now]);
    await _db.run('UPDATE sessions SET updated_at=? WHERE id=?', [now, sid]);
  }
  async function _newSession(firstText) {
    const id = 's' + Date.now() + Math.random().toString(36).slice(2, 6);
    const now = Math.floor(Date.now() / 1000);
    const title = (firstText || 'New chat').trim().slice(0, 42) || 'New chat';
    await _db.run('INSERT INTO sessions (id, title, project_id, created_at, updated_at) VALUES (?,?,?,?,?)',
      [id, title, _activeProject ? _activeProject.id : null, now, now]);
    return id;
  }

  // ── rendering ───────────────────────────────────────────────────────────────
  function _msgEl() { return _root.querySelector('.mvmai-messages'); }
  function _scroll() { const m = _msgEl(); if (m) m.scrollTop = m.scrollHeight; }

  function _addBubble(role, html) {
    const el = document.createElement('div');
    el.className = 'mvmai-msg mvmai-' + role;
    el.innerHTML = `<div class="mvmai-bubble">${html}</div>`;
    _msgEl().appendChild(el);
    _scroll();
    return el;
  }

  function _addCommandCard(command, reason) {
    const el = document.createElement('div');
    el.className = 'mvmai-msg mvmai-tool';
    el.innerHTML = `
      <div class="mvmai-cmdcard">
        <div class="mvmai-cmd-head"><span class="mvmai-cmd-tag">⌨ ${_ait('cmd_label')}</span>${reason ? `<span class="mvmai-cmd-reason">${_esc(reason)}</span>` : ''}</div>
        <pre class="mvmai-code mvmai-cmd"><code>${_esc(command)}</code></pre>
        <div class="mvmai-cmd-actions"></div>
        <div class="mvmai-cmd-output"></div>
      </div>`;
    _msgEl().appendChild(el);
    _scroll();
    return el;
  }

  function _renderOutput(card, result) {
    const out = card.querySelector('.mvmai-cmd-output');
    if (result.blocked) {
      out.innerHTML = `<div class="mvmai-blocked">${_ait('blocked')} — ${_esc(result.reason || '')}</div>`;
    } else if (result.cancelled) {
      out.innerHTML = `<div class="mvmai-blocked">${_ait('cancelled')}</div>`;
    } else {
      const parts = [];
      if (result.stdout) parts.push(`<pre class="mvmai-code"><code>${_esc(result.stdout)}</code></pre>`);
      if (result.stderr) parts.push(`<pre class="mvmai-code mvmai-stderr"><code>${_esc(result.stderr)}</code></pre>`);
      const codeBadge = `<span class="mvmai-exit ${result.code === 0 ? 'ok' : 'bad'}">${_ait('exit_code')} ${result.code}</span>`;
      out.innerHTML = `<div class="mvmai-out-head">${_ait('output')} ${codeBadge}</div>${parts.join('') || '<div class="mvmai-empty">∅</div>'}`;
    }
    _scroll();
  }

  // ── command execution with confirmation UI ────────────────────────────────────
  function _execWithUI(command, reason) {
    return new Promise(async (resolve) => {
      const card = _addCommandCard(command, reason);
      const first = await _api('/exec', { command, confirmed: false, project_id: _activeProject ? _activeProject.id : null });
      if (first.blocked) { _renderOutput(card, first); return resolve({ blocked: true, reason: first.reason }); }
      if (first.pending) {
        const actions = card.querySelector('.mvmai-cmd-actions');
        if (first.is_dangerous) actions.innerHTML = `<span class="mvmai-danger">${_ait('dangerous')}</span>`;
        const yes = document.createElement('button'); yes.className = 's-btn s-btn-sm mvmai-run-yes'; yes.textContent = _ait('run_yes');
        const no = document.createElement('button'); no.className = 's-btn s-btn-sm'; no.textContent = _ait('run_no');
        actions.appendChild(yes); actions.appendChild(no);
        yes.addEventListener('click', async () => {
          actions.innerHTML = `<span class="mvmai-running">${_ait('running')}</span>`;
          const r = await _api('/exec', { command, confirmed: true, project_id: _activeProject ? _activeProject.id : null });
          actions.innerHTML = '';
          _renderOutput(card, r);
          resolve(r);
        });
        no.addEventListener('click', () => { actions.innerHTML = ''; _renderOutput(card, { cancelled: true }); resolve({ cancelled: true }); });
        return; // wait for user
      }
      // ran immediately
      _renderOutput(card, first);
      resolve(first);
    });
  }

  async function _inspectWithUI(args) {
    const command = args.command || '';
    const card = _addCommandCard(command, args.reason || 'Read-only server inspection');
    const data = await _api('/inspect', {
      command, reason: args.reason || '', project_id: _activeProject ? _activeProject.id : null,
    });
    const result = data.error ? { stdout: '', stderr: data.error, code: 1 } : data.result;
    _renderOutput(card, result);
    return data.error ? { error: data.error } : data.result;
  }

  // ── conversation turn ──────────────────────────────────────────────────────────
  function _systemMsg() {
    return { role: 'system', content: _DEFAULT_PROMPT };
  }

  async function _runTurnCli() {
    const history = await _loadMessages(_sessionId);
    let msgs = [_systemMsg(), ...history];
    let status = _addBubble('assistant', `<span class="mvmai-typing">${_ait('thinking')}</span>`);

    for (let i = 0; i < 10; i++) {
      let d;
      try {
        const res = await fetch('/api/mvmai/cli-chat', {
          method: 'POST', headers: _headers(),
          body: JSON.stringify({ provider_id: _cfg.provider, messages: msgs }),
        });
        d = await res.json();
      } catch(e) {
        status.querySelector('.mvmai-bubble').innerHTML = `<span class="mvmai-err">${_ait('err')}: ${_esc(e.message)}</span>`;
        _scroll();
        return;
      }
      if (d.error) { status.querySelector('.mvmai-bubble').innerHTML = `<span class="mvmai-err">${_ait('err')}: ${_esc(d.error)}</span>`; _scroll(); return; }

      const msg = { role: 'assistant', content: d.content || null, ...(d.tool_calls ? { tool_calls: d.tool_calls } : {}) };
      msgs.push(msg);
      await _saveMessage(_sessionId, { ...msg, _model: _cfg.provider });

      if (d.tool_calls && d.tool_calls.length) {
        if (msg.content && msg.content.trim()) status.querySelector('.mvmai-bubble').innerHTML = _md(msg.content);
        else status.remove();
        for (const tc of d.tool_calls) {
          let args = {};
          try { args = JSON.parse(tc.function.arguments || '{}'); } catch (_) {}
          const result = tc.function.name === 'inspect_server'
            ? await _inspectWithUI(args)
            : await _execWithUI(args.command || '', args.reason || '');
          const toolMsg = { role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) };
          msgs.push(toolMsg);
          await _saveMessage(_sessionId, toolMsg);
        }
        status = _addBubble('assistant', `<span class="mvmai-typing">${_ait('thinking')}</span>`);
        continue;
      }

      status.querySelector('.mvmai-bubble').innerHTML = `<div class="mvmai-model-label">${_esc(_cfg.provider)}</div>` + _md(d.content || '');
      await _maybeCompact(_sessionId);
      _scroll();
      return;
    }
    status.querySelector('.mvmai-bubble').innerHTML = `<span class="mvmai-err">${_ait('err')}: too many steps</span>`;
    _scroll();
  }

  async function _runTurn() {
    if (_cfg.provider?.endsWith('-cli')) return _runTurnCli();
    const history = await _loadMessages(_sessionId);
    let apiMsgs = [_systemMsg(), ...history];
    let status = _addBubble('assistant', `<span class="mvmai-typing">${_ait('thinking')}</span>`);

    for (let i = 0; i < 10; i++) {
      const res = await _api('/chat', { messages: apiMsgs, project_id: _activeProject ? _activeProject.id : null });
      if (res.error) { status.querySelector('.mvmai-bubble').innerHTML = `<span class="mvmai-err">${_ait('err')}: ${_esc(res.error)}</span>`; return; }
      const msg = res.message;
      const msgWithModel = { ...msg, _model: _cfg.model || _cfg.provider || '' };
      apiMsgs.push(msg);
      await _saveMessage(_sessionId, msgWithModel);

      if (msg.tool_calls && msg.tool_calls.length) {
        if (msg.content && msg.content.trim()) status.querySelector('.mvmai-bubble').innerHTML = _md(msg.content);
        else status.remove();
        for (const tc of msg.tool_calls) {
          let args = {};
          try { args = JSON.parse(tc.function.arguments || '{}'); } catch (_) {}
          const result = tc.function.name === 'inspect_server'
            ? await _inspectWithUI(args)
            : await _execWithUI(args.command || '', args.reason || '');
          const toolMsg = { role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) };
          apiMsgs.push(toolMsg);
          await _saveMessage(_sessionId, toolMsg);
        }
        status = _addBubble('assistant', `<span class="mvmai-typing">${_ait('thinking')}</span>`);
        continue;
      }
      const modelLabel = _cfg.model || _cfg.provider || '';
      if (modelLabel) {
        const bubbleEl = status.querySelector('.mvmai-bubble');
        bubbleEl.innerHTML = `<div class="mvmai-model-label">${_esc(modelLabel)}</div>` + _md(msg.content || '');
      } else {
        status.querySelector('.mvmai-bubble').innerHTML = _md(msg.content || '');
      }
      _scroll();
      await _maybeCompact(_sessionId);
      return;
    }
    status.querySelector('.mvmai-bubble').innerHTML = `<span class="mvmai-err">${_ait('err')}: too many steps</span>`;
  }

  // ── send ──────────────────────────────────────────────────────────────────────
  async function _send() {
    if (_busy) return;
    const ta = _root.querySelector('.mvmai-input textarea');
    const text = ta.value.trim();
    if (!text) return;
    const isCli = _cfg.provider?.endsWith('-cli');
    if (!_cfg.provider || (!isCli && _cfg.provider !== 'ollama' && !(_cfg[`api_key_${_cfg.provider}`] || _cfg.api_key))) {
      _addBubble('assistant', `<span class="mvmai-err">${_ait('no_provider')}</span>`);
      return;
    }
    _busy = true;
    ta.value = ''; ta.style.height = 'auto';
    _root.querySelector('.mvmai-welcome')?.remove();

    if (!_sessionId) { _sessionId = await _newSession(text); await _renderSessions(); }
    _addBubble('user', _md(text));
    await _saveMessage(_sessionId, { role: 'user', content: text });

    try { await _runTurn(); }
    catch (e) { _addBubble('assistant', `<span class="mvmai-err">${_ait('err')}: ${_esc(e.message || e)}</span>`); }
    finally { _busy = false; await _renderSessions(); ta.focus(); }
  }

  // ── session rendering / loading ───────────────────────────────────────────────
  async function _renderSessions() {
    const list = _root.querySelector('.mvmai-sessions');
    const sessions = await _listSessions();
    if (!sessions.length) { list.innerHTML = `<div class="mvmai-no-sessions">${_ait('no_sessions')}</div>`; return; }
    list.innerHTML = '';
    sessions.forEach(s => {
      const row = document.createElement('div');
      row.className = 'mvmai-session' + (s.id === _sessionId ? ' active' : '');
      row.innerHTML = `<span class="mvmai-s-title">${_esc(s.title)}</span><button class="mvmai-s-del" title="${_ait('delete')}">✕</button>`;
      row.querySelector('.mvmai-s-title').addEventListener('click', () => _openSession(s.id));
      row.querySelector('.mvmai-s-del').addEventListener('click', async e => {
        e.stopPropagation();
        if (!confirm(_ait('del_confirm'))) return;
        await _db.run('DELETE FROM messages WHERE session_id=?', [s.id]);
        await _db.run('DELETE FROM sessions WHERE id=?', [s.id]);
        if (_sessionId === s.id) { _sessionId = null; _renderChat([]); }
        _renderSessions();
      });
      list.appendChild(row);
    });
  }

  function _renderChat(history) {
    const m = _msgEl();
    m.innerHTML = '';
    if (!history.length) {
      m.innerHTML = `<div class="mvmai-welcome"><div class="mvmai-welcome-icon">🤖</div><h2>${_ait('welcome_title')}</h2><p>${_ait('welcome_sub')}</p></div>`;
      return;
    }
    // group tool results onto their command cards by tool_call_id
    const cardByCall = {};
    history.forEach(msg => {
      if (msg.role === 'user') _addBubble('user', _md(msg.content || ''));
      else if (msg.role === 'assistant') {
        if (msg.content && msg.content.trim()) {
          const label = msg._model ? `<div class="mvmai-model-label">${_esc(msg._model)}</div>` : '';
          _addBubble('assistant', label + _md(msg.content));
        }
        (msg.tool_calls || []).forEach(tc => {
          let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch (_) {}
          const label = tc.function.name === 'inspect_server'
            ? (args.command || 'inspect_server')
            : (args.command || '');
          cardByCall[tc.id] = _addCommandCard(label, args.reason || '');
        });
      } else if (msg.role === 'tool') {
        const card = cardByCall[msg.tool_call_id];
        if (card) { let r = {}; try { r = JSON.parse(msg.content); } catch (_) {} _renderOutput(card, r); }
      }
    });
    _scroll();
  }

  async function _openSession(sid) {
    _sessionId = sid;
    const pid = await _getSessionProjectId(sid);
    _activeProject = pid ? (_projects.find(p => p.id === pid) || null) : null;
    _renderProjects();
    _updateProjectBar();
    _renderChat(await _loadMessages(sid, { forDisplay: true }));
    await _renderSessions();
    _root.querySelector('.mvmai-sidebar')?.classList.remove('mobile-open');
    _root.querySelector('.as-sidebar-overlay')?.remove();
  }

  // ── projects ────────────────────────────────────────────────────────────────────
  async function _loadProjects() {
    try { const d = await _apiGet('/projects'); _projects = d.projects || []; } catch (_) { _projects = []; }
    return _projects;
  }

  function _renderProjects() {
    const list = _root && _root.querySelector('.mvmai-projects-list');
    if (!list) return;
    if (!_projects.length) { list.innerHTML = `<div class="mvmai-no-sessions">${_ait('no_projects')}</div>`; return; }
    list.innerHTML = '';
    _projects.forEach(p => {
      const row = document.createElement('div');
      row.className = 'mvmai-project' + (_activeProject && _activeProject.id === p.id ? ' active' : '');
      row.innerHTML = `<span class="mvmai-p-title">📁 ${_esc(p.name)}</span><button class="mvmai-s-del" title="${_ait('delete')}">✕</button>`;
      row.querySelector('.mvmai-p-title').addEventListener('click', () => _selectProject(p));
      row.querySelector('.mvmai-s-del').addEventListener('click', async e => {
        e.stopPropagation();
        if (!confirm(_ait('project_del_confirm'))) return;
        await _apiDelete('/projects/' + p.id);
        if (_activeProject && _activeProject.id === p.id) { _activeProject = null; _updateProjectBar(); }
        await _loadProjects(); _renderProjects();
      });
      list.appendChild(row);
    });
  }

  function _selectProject(p) {
    _activeProject = (_activeProject && _activeProject.id === p.id) ? null : p;
    // A chat is tied to its project when it is created, so picking another
    // one while a chat is open would only relabel the old chat. Close it and
    // let the next message start a new chat in the chosen project.
    if (_sessionId) {
      _sessionId = null;
      _renderChat([]);
      _renderSessions();
      _root.querySelector('textarea')?.focus();
    }
    _renderProjects();
    _updateProjectBar();
  }

  function _updateProjectBar() {
    const bar = _root && _root.querySelector('.mvmai-project-bar');
    if (!bar) return;
    _root.querySelector('.mvmai-filetree-dropdown')?.remove();
    if (!_activeProject) { bar.hidden = true; return; }
    bar.hidden = false;
    bar.querySelector('.mvmai-project-name').textContent = _ait('active_project').replace('{name}', _activeProject.name);
    const project = _activeProject;
    bar.querySelector('.mvmai-project-branch').textContent = '…';
    _apiGet('/projects/' + project.id + '/git-status').then(git => {
      if (_activeProject?.id !== project.id || !bar.isConnected) return;
      bar.querySelector('.mvmai-project-branch').textContent = git.error ? _ait('err') : git.is_repo ? ('⎇ ' + git.branch) : _ait('git_not_repo');
    }).catch(() => { if (bar.isConnected) bar.querySelector('.mvmai-project-branch').textContent = _ait('err'); });
  }

  async function _toggleFileTree() {
    const existing = _root.querySelector('.mvmai-filetree-dropdown');
    if (existing) { existing.remove(); return; }
    if (!_activeProject) return;
    const bar = _root.querySelector('.mvmai-project-bar');
    const dd = document.createElement('div');
    dd.className = 'mvmai-filetree-dropdown';
    dd.innerHTML = `<div class="mvmai-no-sessions">${_ait('loading')}</div>`;
    bar.appendChild(dd);
    let git = { is_repo: false };
    try { git = await _apiGet('/projects/' + _activeProject.id + '/git-status'); } catch (_) {}
    bar.querySelector('.mvmai-project-branch').textContent = git.error ? _ait('err') : git.is_repo ? ('⎇ ' + git.branch) : _ait('git_not_repo');
    const statusMap = {};
    (git.added || []).forEach(f => { statusMap[f] = 'A'; });
    (git.modified || []).forEach(f => { statusMap[f] = 'M'; });
    (git.deleted || []).forEach(f => { statusMap[f] = 'D'; });
    (git.untracked || []).forEach(f => { statusMap[f] = 'U'; });
    dd.innerHTML = '';
    await _renderDirEntries(_activeProject.path, dd, statusMap, _activeProject.path);
    if (!dd.children.length) dd.innerHTML = `<div class="mvmai-no-sessions">${_ait('git_clean')}</div>`;
    setTimeout(() => {
      const close = e => {
        if (!dd.contains(e.target) && !e.target.closest('.mvmai-files-toggle')) {
          dd.remove();
          document.removeEventListener('click', close);
        }
      };
      document.addEventListener('click', close);
    }, 0);
  }

  async function _renderDirEntries(dirPath, container, statusMap, rootPath) {
    let entries = [];
    try {
      const res = await fetch('/api/files?path=' + encodeURIComponent(dirPath), { headers: _headers() });
      const data = await res.json();
      entries = data.entries || data.files || data || [];
    } catch (_) {}
    entries = entries.filter(f => !f.name.startsWith('.'));
    entries.sort((a, b) => ((a.type === 'dir') === (b.type === 'dir')) ? a.name.localeCompare(b.name) : (a.type === 'dir' ? -1 : 1));
    entries.forEach(f => {
      const full = dirPath.replace(/\/$/, '') + '/' + f.name;
      const rel = full.slice(rootPath.length + 1);
      const row = document.createElement('div');
      row.className = f.type === 'dir' ? 'mvmai-ft-dir' : 'mvmai-ft-file';
      const badge = statusMap[rel] ? `<span class="mvmai-ft-badge mvmai-ft-${statusMap[rel]}">${statusMap[rel]}</span>` : '';
      row.innerHTML = `<span class="mvmai-ft-name">${f.type === 'dir' ? '📁' : '📄'} ${_esc(f.name)}</span>${badge}`;
      if (f.type === 'dir') {
        row.addEventListener('click', async e => {
          e.stopPropagation();
          const next = row.nextElementSibling;
          if (next && next.classList.contains('mvmai-ft-children')) { next.remove(); return; }
          const sub = document.createElement('div');
          sub.className = 'mvmai-ft-children';
          row.after(sub);
          await _renderDirEntries(full, sub, statusMap, rootPath);
        });
      } else {
        row.addEventListener('click', e => {
          e.stopPropagation();
          if (typeof CodeEditor !== 'undefined') CodeEditor.openFile(full);
        });
      }
      container.appendChild(row);
    });
  }

  function _showFolderPicker(startPath, onSelect) {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:absolute;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:100';
    overlay.innerHTML = `<div style="background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:20px;width:420px;max-width:92%;max-height:70%;display:flex;flex-direction:column;gap:10px">
      <div style="font-weight:600;font-size:.95rem">${_ait('browse_title')}</div>
      <div class="mvmai-browse-path" style="font-size:.76rem;color:var(--text-dim);font-family:monospace;overflow-wrap:anywhere"></div>
      <div class="mvmai-browse-list" style="flex:1;overflow-y:auto;border:1px solid var(--border);border-radius:6px;min-height:200px"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end">
        <button class="s-btn mvmai-browse-cancel">${_ait('cancel')}</button>
        <button class="s-btn mvmai-browse-select" style="background:var(--accent);color:var(--on-accent,var(--surface,var(--surface1,#fff)));border-color:var(--accent)">${_ait('browse_select')}</button>
      </div></div>`;
    _root.appendChild(overlay);
    let current = startPath || '/';

    async function load(path) {
      const data = await _apiGet('/browse?path=' + encodeURIComponent(path));
      if (data.error) return;
      current = data.path;
      overlay.querySelector('.mvmai-browse-path').textContent = current;
      const list = overlay.querySelector('.mvmai-browse-list');
      list.innerHTML = '';
      if (data.parent) {
        const up = document.createElement('div');
        up.className = 'mvmai-browse-row';
        up.textContent = _ait('browse_up');
        up.addEventListener('click', () => load(data.parent));
        list.appendChild(up);
      }
      (data.dirs || []).forEach(name => {
        const row = document.createElement('div');
        row.className = 'mvmai-browse-row';
        row.textContent = '📁 ' + name;
        row.addEventListener('click', () => load(current.replace(/\/$/, '') + '/' + name));
        list.appendChild(row);
      });
    }
    load(current);

    overlay.querySelector('.mvmai-browse-cancel').addEventListener('click', () => overlay.remove());
    overlay.querySelector('.mvmai-browse-select').addEventListener('click', () => {
      onSelect(current);
      overlay.remove();
    });
  }

  function _showNewProjectDialog() {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:absolute;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:99';
    overlay.innerHTML = `<div style="background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:20px;width:380px;max-width:92%;display:flex;flex-direction:column;gap:12px">
      <div style="font-weight:600;font-size:.95rem">${_ait('project_new')}</div>
      <div><div style="font-size:.75rem;color:var(--text-dim);margin-bottom:4px">${_ait('project_name_label')}</div>
      <input class="s-input mvmai-proj-name" style="width:100%;box-sizing:border-box"></div>
      <div><div style="font-size:.75rem;color:var(--text-dim);margin-bottom:4px">${_ait('project_path_label')}</div>
      <div style="display:flex;gap:6px">
        <input class="s-input mvmai-proj-path" style="flex:1;box-sizing:border-box" readonly>
        <button class="s-btn mvmai-proj-browse">${_ait('project_browse')}</button>
      </div></div>
      <div class="mvmai-proj-err" style="color:#f38ba8;font-size:.82rem;display:none"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end">
      <button class="s-btn mvmai-proj-cancel">${_ait('cancel')}</button>
      <button class="s-btn mvmai-proj-create" style="background:var(--accent);color:var(--on-accent,var(--surface,var(--surface1,#fff)));border-color:var(--accent)">${_ait('project_create')}</button>
      </div></div>`;
    _root.appendChild(overlay);
    overlay.querySelector('.mvmai-proj-name').focus();
    overlay.querySelector('.mvmai-proj-cancel').addEventListener('click', () => overlay.remove());
    let remote = null;
    overlay.querySelector('.mvmai-proj-browse').addEventListener('click', async () => {
      const errEl = overlay.querySelector('.mvmai-proj-err');
      try {
        await mvmOS.filePicker.ready();
        const r = await mvmOS.filePicker.open({mode: 'directory', sources: ['server', 'shared']});
        if (!r || !r.folder) return;
        const input = overlay.querySelector('.mvmai-proj-path');
        const sh = r.folder.shared;
        if (sh) {
          remote = {shared_id: sh.folderId, folder: sh.path || '', name: sh.folderName || ''};
          input.value = 'SSH · ' + remote.name + ' · /' + remote.folder;
        } else {
          remote = null;
          input.value = r.folder.path || '';
        }
        errEl.style.display = 'none';
      } catch (e) {
        errEl.textContent = String((e && e.message) || e); errEl.style.display = 'block';
      }
    });
    overlay.querySelector('.mvmai-proj-create').addEventListener('click', async function () {
      const name = overlay.querySelector('.mvmai-proj-name').value.trim();
      const path = remote ? '' : overlay.querySelector('.mvmai-proj-path').value.trim();
      const err = overlay.querySelector('.mvmai-proj-err');
      if (!name) { err.textContent = _ait('project_name_required'); err.style.display = 'block'; return; }
      if (!path && !remote) { err.textContent = _ait('project_path_required'); err.style.display = 'block'; return; }
      this.disabled = true; this.textContent = _ait('project_creating');
      const r = await _api('/projects', remote ? { name, path, remote } : { name, path });
      if (r.error) {
        err.textContent = r.error; err.style.display = 'block';
        this.disabled = false; this.textContent = _ait('project_create');
        return;
      }
      overlay.remove();
      await _loadProjects(); _renderProjects();
    });
  }

  // ── mount ───────────────────────────────────────────────────────────────────────
  async function mount(body) {
    _root = body;
    await _loadAccess();
    body.innerHTML = `
      <div class="mvmai-root">
        <aside class="as-sidebar mvmai-sidebar">
          <button class="s-btn mvmai-new">${_ait('new_chat')}</button>
          <select class="mvmai-model-quick" title="Model"></select>
          ${_access.is_admin ? `<div class="mvmai-exec-wrap">
            <button class="s-btn mvmai-exec-btn" title="${_ait('exec_toggle')}">⚡ <span class="mvmai-exec-state"></span></button>
            <div class="mvmai-exec-menu" hidden>
              <div class="mvmai-exec-mode-label">${_ait('exec_mode_label')}</div>
              <label class="mvmai-exec-row"><input type="radio" name="mvmai-exec-mode" value="readonly"> ${_ait('exec_off')}</label>
              <label class="mvmai-exec-row"><input type="radio" name="mvmai-exec-mode" value="confirm"> ${_ait('exec_mode_confirm')}</label>
              <label class="mvmai-exec-row"><input type="radio" name="mvmai-exec-mode" value="auto"> ${_ait('exec_mode_auto')}</label>
            </div>
          </div>` : ''}
          <div class="mvmai-sessions"></div>
          ${_access.is_admin ? `<div class="mvmai-projects">
            <div class="mvmai-projects-head">
              <span>${_ait('projects_title')}</span>
              <button class="s-btn s-btn-sm mvmai-project-new" title="${_ait('project_new')}">+</button>
            </div>
            <div class="mvmai-projects-list"></div>
          </div>` : ''}
        </aside>
        <main class="mvmai-main">
          <div class="mvmai-project-bar" hidden>
            <span class="mvmai-project-name"></span>
            <span class="mvmai-project-branch"></span>
            <button class="s-btn s-btn-sm mvmai-files-toggle">📁</button>
          </div>
          <div class="mvmai-messages"></div>
          <div class="mvmai-input">
            <textarea rows="1" placeholder="${_ait('placeholder')}"></textarea>
            <button class="mvmai-send" title="${_ait('send')}">➤</button>
          </div>
        </main>
      </div>`;

    await _loadCfg();
    _updatePlaceholder();
    _renderChat([]);
    await _renderSessions();
    if (_access.is_admin) {
      await _loadProjects();
      _renderProjects();
      body.querySelector('.mvmai-project-new').addEventListener('click', _showNewProjectDialog);
      body.querySelector('.mvmai-files-toggle').addEventListener('click', e => { e.stopPropagation(); _toggleFileTree(); });
    }
    _updateProjectBar();

    body.querySelector('.mvmai-new').addEventListener('click', () => { _sessionId = null; _renderChat([]); _renderSessions(); body.querySelector('textarea').focus(); });

    const ta = body.querySelector('textarea');
    ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 160) + 'px'; });
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); _send(); } });
    body.querySelector('.mvmai-send').addEventListener('click', _send);

    body.querySelector('.mvmai-model-quick').addEventListener('change', async e => {
      const model = e.target.value;
      _cfg.model = model;
      _updatePlaceholder();
      await _db.run('INSERT OR REPLACE INTO cfg (key,value) VALUES (?,?)', ['model', JSON.stringify(model)]);
    });

    const execWrap = body.querySelector('.mvmai-exec-wrap');
    const execMenu = body.querySelector('.mvmai-exec-menu');
    if (execWrap && execMenu) {
      body.querySelector('.mvmai-exec-btn').addEventListener('click', e => {
        e.stopPropagation();
        execMenu.hidden = !execMenu.hidden;
      });
      document.addEventListener('click', e => { if (!execWrap.contains(e.target)) execMenu.hidden = true; });
      body.querySelectorAll('.mvmai-exec-menu input[name="mvmai-exec-mode"]').forEach(r => {
        r.addEventListener('change', e => { if (e.target.checked) _saveExecMode(e.target.value); });
      });
    }

    window.addEventListener('settings-changed', e => { if (e.detail?.app === 'mvmai') _loadCfg(); });
    window.mvmOS?.onLangChange?.(() => { /* keep current chat; labels update on reopen */ });
    mvmOS.initMobileSidebar?.(body);
    setTimeout(() => ta.focus(), 50);
  }

  return { mount };
})();
