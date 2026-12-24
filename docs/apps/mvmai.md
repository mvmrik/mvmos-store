# mvmAI

The start screen groups recent chats by project and has a **New chat** button for each project and for chats without a project. With a project open, the start screen lists that project’s conversations.

Administrators can choose a supported reasoning level in the chat's model picker for Claude CLI and Codex CLI. The setting is saved with the conversation. Claude's picker shows the model versions reported by the CLI, and replies show the model that answered.

## Browser extension

Download the Chrome or Firefox build from the mvmAI window in mvmOS. Open the extension and connect your Apps Hub profile. To share a tab, open the extension on that tab and choose Browser → Connect this tab. The Browser panel lists shared tabs, shows when sharing is paused and lets you disconnect a tab. Review requested browser actions in the extension. You can enable **Without confirmation** for a shared tab on its current site. That setting applies only to the site you shared.

When the assistant looks at a shared tab, open dialogs and menus come first, then visible controls in the page's main area and then the rest. Disabled, hidden, password and file fields are left out. Each control is described with a short selector that points to exactly one element, so a click still lands on the right link or button when the page adds elements around it. Menu items in pop-up menus can be clicked after you approve them.

Pin a conversation to keep it first and prevent automatic archiving. Use right-click or long press for Pin, Unpin, Rename and Archive; on a phone, swipe left to reveal the action buttons. Unpin a chat before archiving it. Sending a new message moves its conversation to the top of the unpinned list. Opening an old conversation or receiving an answer does not change that order. Projects follow recent use, while automatic archiving follows the last sent message rather than merely viewing a conversation.

Administrators can click the provider and model above the composer to choose them for a new chat or change them in an existing conversation. A model change keeps the conversation history and adds a visible note; saved answers show their provider. A running reply must finish or be stopped before switching its model. Switching to another chat leaves its work running, and Send now on a queued message interrupts the current reply to send that message next. Usage bars show supported CLI subscription limits and reset countdowns as rounded squares progressing from green through yellow and orange to red, with readable labels and backgrounds that follow the theme. Tap the bar on a phone to cycle through available limits. A failed or slow refresh never empties the bars: the last good reading stays until a new one replaces it. A compact activity graph and elapsed timer appear while waiting for an answer; the graph rises when new CLI output arrives, with any burst lifting it well up and larger ones to the top so every CLI reads clearly, and settles to a faint pulse when no new output arrives. The same graph appears behind a working chat in the sidebar, without an extra status row or timer. Graph height reflects incoming activity, not reasoning complexity; API providers without activity events keep a flat line. New answers retain their response duration next to the date and time, including after reopening the chat.

With no project selected, the sidebar shows every conversation from every project, newest first, and each one says which project it belongs to or that it has none. The Projects list starts with No project, which shows only the conversations without a project; choosing a project shows only its own, as before, and choosing the same entry again returns to the full list. A new conversation started from the full list or from No project has no project; started inside a project it belongs to that project. The archive follows the same choice: its count and list cover everything on the full list, only the project's own inside a project, and only the conversations without a project under No project, and Delete all archived removes only what is listed. Under the conversations a single row shows the current branch on the left, with icons on the right to expand the project's files and the archive.

When the assistant offers a picture (PNG, JPEG, WebP or GIF) as a file, the chat shows it as a preview above the download button, and clicking it opens it larger. Opening a saved conversation scrolls to the newest messages after the view finishes loading.

Projects accept typed instructions and an optional instructions file when created or edited. Relative file paths resolve against the project folder, and the file is reread before every message. The current branch remains visible when View files is collapsed. Expanding View files displays the file tree once it is ready, without an intermediate loading layout, and reuses an already loaded tree. The Files gallery shows the current project’s files first and keeps other files in an expandable group.

Administrator downloads are copies in the profile’s dedicated chat-files folder. Deleting an archived conversation removes its attached files and download copies, retaining files still referenced by another chat and leaving project originals untouched. The deletion confirmation explains this cleanup. The desktop Premium terminal opens an interactive shell in the current project folder, or the signed-in Linux user’s home folder outside a project.

## Conversation compaction

When mvmAI summarizes older messages, the next reply starts a fresh CLI session with the summary and recent messages. The conversation keeps its identity and model in mvmAI. If summarization fails, the interface retains the visible history and reports the failure. Summary requests and regular messages for the same chat run in sequence, and an outdated summary request is rejected before making AI calls.

This maintenance uses the chat’s pinned provider and model and consumes provider usage, including the summary request. Gemini continues to use its existing automatic context management; this integration does not add manual Gemini compression. Providers without an mvmAI-managed persistent CLI session receive the summarized conversation on subsequent requests.

## Resting chats and session restart

A chat with a saved CLI session (Claude, Codex, Gemini and others) continues that same session while you keep writing, because the provider keeps the conversation cached for a limited time after each answer. When the time since the chat's last answer is longer than the restart time, continuing the old session would make the provider read everything again at full price. In that case mvmAI starts a new session instead and sends it the latest summary, the messages after it and the new message, with both your questions and the assistant's answers. Work the old session did only internally, such as files it read, is not carried over. Chats saved before this behaviour have no recorded answer time and keep continuing their session until their next answer. The default is 60 minutes for every provider. With Premium the administrator can change it under **History** in the mvmAI settings, from 1 to 1440 minutes, for both the desktop and the public page; without Premium it stays at 60.

## Desktop terminal

mvmAI’s Premium terminal is an interactive shell beside the desktop chat. It starts in the active project folder, or the signed-in Linux user’s home folder outside a project, and works with any AI provider. It can float over the chat, dock on the right or bottom, or stay pinned to a conversation. With `tmux` installed, hiding or reconnecting keeps the shell running; closing the terminal ends its shell session. The terminal is available only on the desktop.

## Live progress, code and Git diffs

CLI chats display supported public messages and tool activity directly in the conversation while a task runs, without a separate scrollable progress box. Received events appear one at a time with about 350 ms between them and a brief entrance animation; reduced-motion preferences disable the animation. New events scroll the conversation to the latest activity. Commands start collapsed as a single-line preview with a status label. Expanding a command reveals its highlighted code and output; a status update preserves a manually expanded command. When the turn finishes, progress collapses into **Live progress**, which can be reopened in the current view. Final answers are never delayed by the display queue: any remaining events are retained inside the collapsed archive. Progress previews are transient and do not enter model history; reopening a saved conversation retains the final answer rather than the live event panel. Private reasoning and CLI session metadata are excluded. The server retains at most 100 public activity events per turn and polling requests only events after the client's cursor. Provider support varies: Codex agent messages and tool events and Claude streamed public text, tool inputs and matching tool results are recognized; this does not add streaming to API providers.

Fenced code blocks in messages have local syntax coloring for supported programming languages. Unknown languages remain plain code. Code and diff content is escaped before display. These previews do not send additional AI requests or add AI tokens.

In an administrator's Git project, **Git changes** lists Git-changed files whose modification time is at or after the message's start time. This only filters the file list: green `+` and red `−` counters and the read-only diff continue to include all current changes in each selected file compared with HEAD, including earlier uncommitted work. Existing untracked files are selected by the same timestamp rule. Deleted paths have no file modification time and are omitted from the time-filtered list. Concurrent manual edits or work from another chat may also appear. Filtering uses local filesystem timestamps, without file snapshots, additional AI requests or additions to model history.

The list is absent outside Git repositories. Binary files and untracked files above 2 MB have no line counters. File previews are capped at 512 KB. The diff endpoint requires an authenticated administrator and confines paths to the selected project, including resolving symlinks. External diff commands and text conversions are disabled. The branch indicator continues to reflect the repository's branch independently of the filtered file list.

Run the isolated Python checks with `venv/bin/python -m unittest discover -s apps/mvmai/tests -v`. They cover event filtering, bounded storage, polling ownership, final event delivery, Git additions/deletions, new files, unborn repositories and path confinement. No live chat data is used. Timestamp-filter tests verify that older files are hidden while selected files retain their full counters and diff. Compaction checks cover session renewal, session ownership, outdated requests, failure handling and per-chat serialization. Run `node apps/mvmai/tests/test_compaction_client.cjs` to check that the interface waits for the summary and retains history on failure.

The isolated browser checks run with `node apps/mvmai/tests/test_live_browser.cjs` when Playwright and its Chromium browser are available. `MVMAI_PLAYWRIGHT_MODULE` and `MVMAI_CHROMIUM` can point to an external installation. They verify desktop and mobile pacing, inline scrolling, final collapse, queued event retention, compact command expansion, Git counters and diff navigation.

The browser extension check runs with `node apps/mvmai/tests/test_browser_extension.cjs [chromium|firefox]`. `MVMAI_PLAYWRIGHT_MODULE` and `MVMAI_BROWSER_EXECUTABLE` can point to an external installation. It verifies which controls the page snapshot lists, that their selectors stay unique, menu discovery and the approval step before a click.

## Pictures

mvmAI can make pictures, in its own chat and for other apps. Which generator makes them is a setting in mvmAI (Pictures, under the provider settings): Automatic takes the first that is ready, in this order — Codex's built-in image tool (run as the Linux account Codex is signed in with, so a picture costs no more than the subscription already does), then the OpenAI images API, then Google's Gemini image model, the last two with the key mvmAI already holds. The list in the settings shows which are ready; a generator can also be chosen by name, or pictures switched off. A new generator is one more entry in `backend/apps/mvmai/images.py`.

In the chat the assistant gets a "make a picture" tool whenever a generator is ready, for everyone except an administrator with full access on Codex, and for the others only when the administrator allows it (Let public users make pictures, off by default); with full access (command execution on and automatic) Codex keeps its own picture tool, so an administrator makes pictures as before; an administrator on Claude or Gemini CLI, or without full access, gets the tool like anyone else. The administrator can set a daily limit per public user, and a price in credits per picture under Apps Hub (Credit services, "AI picture"), charged first and given back when no picture is made. The picture appears in the chat with a download link and is kept with the chat; a person's pictures are deleted after 90 days. A picture takes a minute or more.


## AI connections

The collapsed default connection contains the desktop and public-chat provider and model, Linux accounts for the CLI providers, picture settings and separate credit toggles for text and images. A separate public-chat model is available on the standard connection without a subscription. Existing settings are read as the default connection.

With Premium, an administrator can save a connection for one or more Apps Hub profiles. Each profile can be assigned to one connection. A profile with no assignment uses the default connection. The AI requests made by integrated apps use the same assignment as the public chat. Each connection can use API or CLI providers, and a personal CLI connection requires an explicit non-root Linux account.

The text and image credit switches start enabled. Turning a switch off makes those AI operations free in Apps Hub for users of the connection. When enabled, the application’s configured price applies and the user confirms the displayed amount before execution.

## Services for other apps

Through the app API mvmAI answers two things for other apps: `ask` (a one-off question to the public-page AI; the prompt may be up to 200,000 characters when the asker requests it, 20,000 by default) and pictures.

`image_status` says whether a picture can be made, and `image` makes one for a profile (`aspect` is portrait, landscape or square). An asking app never learns which generator answered; the choice is the one made in the Pictures settings (stored as `image_backend`: `auto`, `codex-cli`, `openai`, `gemini` or `off`; `image_model_openai` and `image_model_gemini` change the model). Like `ask`, both functions work only after the administrator switches mvmAI's app API on, and they are marked internal so the assistant never offers them as tools. Pictures are not stored. Integrated apps use the shared mvmAI credit API for their configured price and confirmation.

## Conversations from other apps

mvmAI 0.23.0 requires an Apps Hub profile before its desktop window opens. Enabled app integrations can call the internal `start_chat` API with a title and user/assistant messages to create a saved conversation for the profile. No AI request or credit charge is made just by creating it. The desktop can open it through the one-shot `mvmai_open_chat` request and the `mvmai-open-chat` event; ordinary session authorization still applies.

AI review forms use the shared regional date and time picker.

## Sessions for other apps

An app that asks mvmAI a question through the App API can pass its own id and standing instructions. mvmAI then keeps one session per user and per asking app, like a chat: requests that arrive within the chat's cache time, an hour by default, continue the provider's session and send only the new text, and after that a new session starts and the standing instructions are sent again with it. This works for providers that run as a command line tool; for an API provider the question is asked the ordinary way with the instructions in front of it. Without an app id every question stands alone, as before. mvmAI 0.24.0 adds this, and apps that use it fall back to the earlier behaviour on an older mvmAI.

## Sections and chat branches in 0.26.0

A project can have several sections, such as Dev, Test and Production. The project itself is the main section, and a new chat starts there; the main section can be given a name of its own. Each added section has its own folder, description and instructions, and removing a section never touches its folder. An administrator can switch the section in any chat, and the AI is told which section the chat is in. When the AI works in another section, or returns to yours, the conversation shows a short note about it.

Every chat in a Git project remembers the branch it was started on, and the conversation list and the bar above the message box show it. A chat's branch can be changed or removed from its menu, with a search over the project's branches. When you open a chat of another branch than the one the folder is on, mvmAI asks whether to switch the folder or stay; in the chat menu an administrator can choose to ask, to switch automatically, or to do nothing. These features are shown only to administrators.

## SSH project folders

mvmAI 0.28.0 requires mvmOS 1.31.0 or later. In the new project dialog and in the project editor, **Browse…** opens the shared file picker. Choose **Shared folder** and pick a folder of an outgoing SSH connection to set the project's main folder to a directory on another server. The picker lists the outgoing connections configured for your Linux user in **Settings → SSH Access**. The chat shows the connection name and folder, and mvmAI uses them as the working location for project commands. A folder shared from another mvmOS server cannot be used as a project folder, because project commands run over SSH. Enable the connection and check its allowed hours before using the project. The file tree and branch controls remain available for local project folders.

When a project folder is on another server over SSH and the key of the connection can be read only by root, while the chat runs as another Linux user, the assistant first runs the ssh command as given and, if the key cannot be read, repeats it once with `sudo -n`. Without passwordless sudo it stops and explains that another Linux user or sudo rights are needed.

## Named SSH connections in 1.3.0

With mvmOS 1.34.0 or later, an administrator chat with server command execution enabled can act on a saved outgoing SSH connection by name. For example, ask “Check free disk space on `mvmssh vps2`” for a connection named **VPS 2**. The Linux account running the command must own the connection and the access schedule must allow it. Use the command shown in **Settings → SSH Access → Outgoing** to distinguish connections with similar names.

A local project's instructions can refer to a second server with the same syntax. Include the project path on that server and say when mvmAI should check both locations.

## Formatted answers and charts in 1.0.0

mvmAI 1.0.0 shows the answers of the assistant formatted instead of as plain text. Markdown tables are drawn as real tables that scroll sideways on a narrow screen, and bold and italic text, inline code, headings, lists, quotes, rules and web links are shown as they are meant. Everything is escaped before it is formatted, only `http` and `https` links are made clickable, and your own messages stay plain text. Confirmation cards for changes in other apps are separate and are not affected.

The assistant can also draw a chart. A fenced block labeled `chart` that contains JSON is shown as a picture in the chat, drawn from the numbers and in the colors of the current theme. A bar, hbar, line, area, pie or donut chart is chosen with `type`; `labels` and `series` carry the values (up to 60 labels and 8 series), `title` and `unit` are optional, and `"stacked": true` stacks bars and areas. Hover over a bar or a point to see its value. A block that is not valid JSON, or is not finished yet while the answer is still arriving, is shown as ordinary code. The assistant is told about this format in every new chat, so asking for a graph of some numbers is enough.

## Pictures in app questions

The `ask` app API accepts an optional `image` data URL for a stateless question, so another app can ask about a photo. It cannot be combined with an app session.

With the Premium assistant, an app can supply its own choices for a field of a confirmation form through `_confirmation_options(user_id, method, field, value, lang)` in `app_api.py`; returning `None` keeps the standard choices.

## Saved model configurations in 1.10.0

An administrator can save the provider, model and reasoning level chosen in the model picker under a name. A saved configuration can be chosen for a new chat or used to switch an existing one, and the chat then shows its name instead of the model. Configurations belong to the administrator who saved them and are listed and deleted from the same dialog. If a configuration no longer exists, or its provider cannot be used with the current AI connection, mvmAI says so and keeps the current model.

## MCP in 1.10.0

The MCP tab connects the assistant to outside MCP servers. A connection belongs to the Apps Hub profile that added it and is one of: a Streamable HTTP address, an older HTTP and SSE address, or, for administrators only, a local command (stdio). Its tools reach the assistant under the name `mcp__<connection>__<tool>`. Tools that only read run at once and every other tool waits for the user's approval, as a command does. What a server returns is marked as untrusted text. Private network addresses are refused for profiles that are not administrators. A profile can have up to 20 connections and 64 tools, and only tools are used, not resources or prompts. OAuth sign-in is not supported.

The MCP server tab goes the other way and needs the External APIs Premium module of mvmOS 1.42.0 or later. It creates connections for AI clients such as Claude Code, Claude Desktop and claude.ai. A new connection is an **OAuth invitation** by default: one address with a single-use code that is valid for 24 hours, which the client opens and approves, so no key has to be copied. **New invitation** ends the previous one. An **API token** is the second choice, for clients without OAuth. Each connection can have a validity period (none, a week, a month, three months, a year or a date), and **Edit** changes its name, access per app and period. The **New address** button is at the top and opens the form. `/pub/api/v1/mcp` offers the functions of every app opened in Settings → External APIs and `/pub/api/v1/mcp/<app>` those of one app. A tool is named `<app>__<function>`, comes from the app's `app_api.py` and carries its parameters and a read-only or destructive hint. The token goes in `Authorization: Bearer` or `X-Api-Key`.

An administrator can describe an own app, for example a Laravel project, at `/pub/api/v1/mcp/c/<name>`. It has an address, a sign-in (none, Bearer or an own header), notes that are sent to the outside AI as its instructions, and tools that are a web request or a command with typed parameters, each marked as reading or changing. **Generate from project** reads the routes of the project folder and proposes tools, and **Try** runs a tool before it is shared. A command runs without a shell with separate arguments, and **Run commands as Linux user** can run it as an ordinary user (never root) with `setpriv --no-new-privs`, so that a read-only account can protect the data. A web tool does not follow a redirect to another address. **Advanced settings** change the per-app limits for command time, web time, reply size, description and notes length, number of tools, parameters and parameter length. Give each person or computer its own token, so that one can be withdrawn without touching the others.

## AI model sign-in in 1.13.0

The plug button's **More** area has **AI model sign-in**. It shows whether Claude and Codex are signed in for the Linux account a profile runs as, and can install a missing CLI, sign in and sign out without a terminal: it shows an address to open in your own browser and, where needed, a one-time code to paste back. Gemini shows its state only and is signed in with its own terminal command. A profile on its own connection manages Claude and Codex under its own account; the administrator manages each CLI of the default connection. The credential files are never read or copied; the state is asked of the CLI itself.

A personal connection is now just the Linux account (an existing one, or a new user made from a searchable list), because the model, pictures and prices are decided by mvmAI. Such a profile can choose its own Codex for pictures or the server default. What its own account does costs no credits, and its own pictures have no daily limit.
