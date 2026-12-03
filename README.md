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

Web mode is off by default. In the pi TUI, run:

```text
/pane
```

Pi prints a notification containing a URL like:

```text
http://127.0.0.1:31415/#token=<random-token>
```

Open that complete URL in your browser. The token is in the URL fragment and is sent only as an `Authorization` header by the local page. Run `/pane` again to disable web mode. Each enable starts a new server session and prints a fresh URL.

If port `31415` is occupied, the extension tries the next 19 ports.

## Features

- Manual `/pane` on/off toggle; web mode is off by default
- One shared terminal/browser session
- Three-column workbench: session identity, centered conversation, and a right rail for usage plus tool activity
- Existing conversation history, with chat bubbles and limited Markdown
- Streaming assistant messages, thinking blocks, and fenced code blocks
- Tool calls kept out of the transcript, with arguments, partial output, final output, and errors
- Send messages while idle
- Queue a follow-up or steer while the agent is running
- Abort the current run
- Switch the current session's provider, model, and thinking level while idle; unavailable thinking levels stay visible but disabled
- Token totals, estimated cost, subscription status, context occupancy, and latest-response cache hit rate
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

Connection details stay in memory and are delivered through the `/pane` terminal notification. No discovery file is written.

## Notes

- Requires the pi extension runtime. No compilation or `npm install` is needed.
- Uses only Node.js built-ins on the server and native browser APIs on the client.
- Binds only to `127.0.0.1`. Do not expose it to a network.
- The browser renderer supports a limited Markdown subset, GFM tables, and fenced code blocks. Images and full CommonMark are not rendered.
