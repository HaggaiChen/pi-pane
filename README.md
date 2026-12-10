# pi-pane

A zero-dependency pi extension that attaches a browser UI to the **same session** running in your terminal.

## Install

Clone or copy this repository into pi's extensions directory:

```bash
mkdir -p ~/.pi/agent/extensions
git clone <this-repo-url> ~/.pi/agent/extensions/pi-pane
```

Pi discovers `index.ts` in that directory. Restart pi, or run `/reload` if it is already open.

To try it without installing, from this directory:

```bash
pi -e ./index.ts
```

## Use

Web mode starts automatically when a pi session starts. The URL is published to the pi TUI status bar as a clickable `Web :<port>` link (printed to stderr in non-TUI modes):

```text
http://127.0.0.1:31415/#token=<random-token>
```

The `/pane` command toggles web mode off/on manually:

```text
/pane
```

Open that complete URL in your browser. The token is in the URL fragment and is sent only as an `Authorization` header by the local page. `/pane` turns web mode off; once turned off, it stays off for the rest of this pi process. Running `/pane` again re-enables it, starting a new server session with a fresh URL and token.

If port `31415` is occupied, the extension tries the next 19 ports.

## Features

- Web mode auto-starts with each session; `/pane` toggles it off/on manually
- One shared terminal/browser session
- Three-column workbench: session rail, centered conversation with a session overview header, and a right rail for usage, system notices, subagent hints, and tool activity
- Existing conversation history, with chat bubbles and an extended Markdown subset
- Streaming assistant messages, thinking blocks, and fenced code blocks
- Inline images from `data:` URLs (png/jpeg/gif/webp/avif) and embedded base64 image blocks; remote http(s) image URLs render as links
- Tool calls kept out of the transcript, with arguments, partial output, final output, and errors
- Send messages while idle; prompt templates are expanded on send
- Queue a follow-up or steer while the agent is running, via a Queue/Steer button group
- Slash-command autocomplete: type `/` for fuzzy matching, ↑/↓ to select, Tab/Enter to complete, Esc to dismiss; entries show their source, and `/onlychat` completes `on`/`off`/`status` arguments when `pi-onlychat` is installed
- Paste or drag-and-drop images (PNG/JPEG/GIF/WebP, up to 20 MB) into the composer; saved as `pi-clipboard-*` files (mode 0600) in the system temp directory with the path inserted into the input. On macOS, Ctrl+V reads the native clipboard, falling back to a Cmd+V hint when unavailable
- Optional chat-only mode via the separately installed `pi-onlychat` extension (private; its source repository is not publicly available). Without it, the chat-only header chip and composer toggle are hidden and `/onlychat` is unavailable. When installed: header chip, composer toggle, and `/onlychat [on|off|status]` (no argument toggles); disables `read`, `bash`, `powershell`, `edit`, `write`, `grep`, `find`, `ls` by default, extendable via the comma-separated `PI_ONLYCHAT_BLOCK` environment variable
- Right-rail system notice area (latest 5, dismissible individually or all at once) plus subagent hints
- Abort the current run
- Switch the current session's provider, model, and thinking level while idle; unavailable thinking levels stay visible but disabled
- Token totals, context occupancy, and latest-response cache hit rate
- Progress bars for context and cache usage, aligned with pi TUI footer semantics
- Automatic reconnect and localhost token authentication

Blocking dialogs from other extensions still appear in the terminal. The web page reports when terminal input is needed; it does not bridge those dialogs.

## Files

```text
index.ts          Extension, HTTP server, API, and SSE event forwarding
public/
├── index.html    Browser page
├── app.js        Browser state and event handling
└── style.css     Browser styles
```

Connection details stay in memory; the URL is published to the pi TUI status bar (or stderr outside the TUI). No discovery file is written.

## Notes

- Requires the pi extension runtime. No compilation or `npm install` is needed.
- Uses only Node.js built-ins on the server and native browser APIs on the client.
- Binds only to `127.0.0.1`. Do not expose it to a network.
- The browser renderer supports headings, nested and task lists (checkboxes), blockquotes, horizontal rules, GFM tables, fenced code blocks, bold/italic/strikethrough, inline code, and http/https/mailto links with bare-URL autolinking, plus inline `data:`-URL images. It is still not a full CommonMark implementation; remote images render as links.
