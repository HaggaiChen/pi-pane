"use strict";

const elements = {
	conversation: document.querySelector("#conversation"),
	messageList: document.querySelector("#message-list"),
	welcome: document.querySelector("#welcome"),
	composer: document.querySelector("#composer"),
	input: document.querySelector("#message-input"),
	slashMenu: document.querySelector("#slash-menu"),
	slashMenuTitle: document.querySelector("#slash-menu-title"),
	slashMenuList: document.querySelector("#slash-menu-list"),
	send: document.querySelector("#send-button"),
	sendLabel: document.querySelector("#send-label"),
	stop: document.querySelector("#stop-button"),
	delivery: document.querySelector("#delivery-mode"),
	connectionDot: document.querySelector("#connection-dot"),
	connectionText: document.querySelector("#connection-text"),
	onlychatChip: document.querySelector("#onlychat-chip"),
	model: document.querySelector("#model-name"),
	thinking: document.querySelector("#thinking-chip"),
	projectTree: document.querySelector("#project-tree"),
	projectTreeRoot: document.querySelector("#project-tree-root"),
	projectTreeEmpty: document.querySelector("#project-tree-empty"),
	projectTreeRefresh: document.querySelector("#project-tree-refresh"),
	state: document.querySelector("#session-state"),
	overviewName: document.querySelector("#overview-name"),
	overviewId: document.querySelector("#overview-id"),
	overviewCwd: document.querySelector("#overview-cwd"),
	refresh: document.querySelector("#refresh-button"),
	authOverlay: document.querySelector("#auth-overlay"),
	authForm: document.querySelector("#auth-form"),
	authDescription: document.querySelector("#auth-description"),
	tokenInput: document.querySelector("#token-input"),
	securityNote: document.querySelector(".security-note"),
	terminalBanner: document.querySelector("#terminal-banner"),
	terminalBannerText: document.querySelector("#terminal-banner-text"),
	onlychatToggle: document.querySelector("#onlychat-toggle"),
	railNotices: document.querySelector("#rail-notices"),
	railNoticeList: document.querySelector("#rail-notice-list"),
	railNoticeEmpty: document.querySelector("#rail-notice-empty"),
	railNoticesClear: document.querySelector("#rail-notices-clear"),
	usageTotal: document.querySelector("#usage-total"),
	usageInput: document.querySelector("#usage-input"),
	usageOutput: document.querySelector("#usage-output"),
	usageCacheRead: document.querySelector("#usage-cache-read"),
	usageCacheWrite: document.querySelector("#usage-cache-write"),
	usageContextPercent: document.querySelector("#usage-context-percent"),
	usageContextProgress: document.querySelector("#usage-context-progress"),
	usageContextBar: document.querySelector("#usage-context-bar"),
	usageContextDetail: document.querySelector("#usage-context-detail"),
	usageCachePercent: document.querySelector("#usage-cache-percent"),
	usageCacheProgress: document.querySelector("#usage-cache-progress"),
	usageCacheBar: document.querySelector("#usage-cache-bar"),
	usageCacheDetail: document.querySelector("#usage-cache-detail"),
	modelControls: document.querySelector("#model-controls"),
	modelScope: document.querySelector("#model-scope"),
	providerSelect: document.querySelector("#provider-select"),
	modelSelect: document.querySelector("#model-select"),
	thinkingLevels: document.querySelector("#thinking-levels"),
	modelEmpty: document.querySelector("#model-empty"),
	modelHint: document.querySelector("#model-hint"),
	toolList: document.querySelector("#tool-list"),
	toolCount: document.querySelector("#tool-count"),
	toolEmpty: document.querySelector("#tool-empty"),
};

const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const tokenNumber = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });
const thinkingLabels = {
	off: "关闭",
	minimal: "最低",
	low: "低",
	medium: "中",
	high: "高",
	xhigh: "极高",
	max: "最大",
};
const slashSourceLabels = {
	prompt: "模板",
	skill: "技能",
	extension: "扩展",
	argument: "参数",
};
const ONLYCHAT_ARG_COMPLETIONS = [
	{ name: "on", description: "启用纯对话模式：不读取本地文件、无编辑权限", source: "argument" },
	{ name: "off", description: "关闭纯对话模式：恢复正常 pi 模式", source: "argument" },
	{ name: "status", description: "查看 onlychat 当前状态与禁用的本地工具", source: "argument" },
];

const messages = new Map();
const messageElements = new Map();
const activeMessageKeys = new Map();
const pendingRenderKeys = new Set();
const sessionCopy = { name: "", id: "", cwd: "" };
let token = "";
let connected = false;
let idle = true;
let deliveryMode = "followUp";
let waitingForInput = false;
let promptTitle = "";
let generation = 0;
let liveMessageSeq = 0;
let renderFrame = 0;
let streamController;
let shouldAutoScroll = true;
let hydrating = false;
let modelSwitching = false;
let onlyChatSwitching = false;
let clipboardPasting = false;
let noticeSeq = 0;
const IS_MAC = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "");
const UPLOADABLE_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const MAX_RAIL_NOTICES = 5;
const railNotices = [];
let catalogLoaded = false;
let controlsSignature = "";
const modelState = { provider: "", id: "", thinkingLevel: "", catalog: { scoped: false, providers: [] } };
const onlyChatState = { available: false, enabled: false, blockedTools: [] };
const projectTreeState = {
	cwd: "",
	rootName: "",
	dirs: new Map(),
	expanded: new Set(),
	loading: new Set(),
	errors: new Map(),
	generation: 0,
};
let slashCommands = [];
let slashMatches = [];
let slashActiveIndex = 0;
let slashOpen = false;
let slashDismissedToken = null;
let autocompleteMode = null;
let activeFilePrefix = "";
let fileSuggestTimer = 0;
let fileSuggestController = null;
let fileSuggestSeq = 0;
const AT_PATH_DELIMITERS = new Set([" ", "\t", '"', "'", "="]);
const AT_PATH_WRAPPERS = { "(": ")", "[": "]", "{": "}", "<": ">", "`": "`" };
const AT_SEPARATOR_REGEX = /(?:\s|[，．：；！？（）［］｛｝“”‘’…—])/u;
const AT_BOUNDARY_END_REGEX = /(?:^|\s|[，．：；！？（）［］｛｝“”‘’…—])$/u;
const FILE_SUGGEST_DEBOUNCE_MS = 90;

function resolveMessageKey(message, options = {}) {
	if (message.role === "toolResult") return `tool:${message.toolCallId}`;
	if (message.role === "bashExecution") {
		const baseKey = `bash:${message.timestamp ?? options.entryId ?? "unknown"}`;
		if (options.entryId && messages.has(baseKey)) return `${baseKey}#${options.entryId}`;
		return baseKey;
	}
	const baseKey = `${message.role}:${message.timestamp ?? "none"}`;
	if (options.entryId) {
		return messages.has(baseKey) ? `${baseKey}#${options.entryId}` : baseKey;
	}
	if (options.phase === "update" || options.phase === "end") {
		const active = activeMessageKeys.get(message.role);
		if (active && active.timestamp === message.timestamp) {
			if (options.phase === "end") activeMessageKeys.delete(message.role);
			return active.key;
		}
	}
	if (options.phase === "start") {
		const existing = messages.get(baseKey);
		const key = existing && existing._final ? `${baseKey}#live-${++liveMessageSeq}` : baseKey;
		activeMessageKeys.set(message.role, { key, timestamp: message.timestamp });
		return key;
	}
	return baseKey;
}

function isToolMessage(message) {
	return message.role === "toolResult" || message.role === "bashExecution";
}

function formatTime(timestamp) {
	if (!timestamp || !Number.isFinite(timestamp)) return "";
	return new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

const SAFE_IMAGE_MIME = /^image\/(png|jpeg|jpg|gif|webp|avif)$/i;

function safeImageDataUrl(block) {
	if (!block || block.type !== "image") return null;
	if (typeof block.data !== "string" || !block.data.trim()) return null;
	const raw = block.data.trim();
	if (raw.startsWith("data:")) {
		return /^data:image\/(png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=\s]+$/i.test(raw) ? raw.replace(/\s+/g, "") : null;
	}
	const mime = typeof block.mimeType === "string" ? block.mimeType.trim() : "";
	if (!SAFE_IMAGE_MIME.test(mime)) return null;
	const cleaned = raw.replace(/\s+/g, "");
	if (!/^[A-Za-z0-9+/=]+$/.test(cleaned)) return null;
	return `data:${mime.toLowerCase()};base64,${cleaned}`;
}

function extractImagesFromContent(content) {
	if (!Array.isArray(content)) return [];
	const images = [];
	for (const block of content) {
		const src = safeImageDataUrl(block);
		if (src) images.push({ src, mimeType: block.mimeType || "image" });
	}
	return images;
}

function textFromContent(content) {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((block) => {
			if (block.type === "text") return block.text;
			if (block.type === "image") return safeImageDataUrl(block) ? "" : `[Image: ${block.mimeType || "unknown"}]`;
			return "";
		})
		.filter(Boolean)
		.join("\n");
}

function rawMarkdownFromAssistant(message) {
	if (!Array.isArray(message.content)) return "";
	return message.content
		.filter((block) => block.type === "text" && typeof block.text === "string" && block.text.trim().length > 0)
		.map((block) => block.text)
		.join("\n\n");
}

function clipped(value, limit = 16000) {
	const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
	if (!text) return "";
	return text.length > limit ? `${text.slice(0, limit)}\n\n… 显示已截断 …` : text;
}

function makeLabel(name, timestamp) {
	const label = document.createElement("div");
	label.className = "message-label";
	const nameNode = document.createElement("span");
	nameNode.className = "message-author";
	nameNode.textContent = name;
	label.append(nameNode);
	const time = document.createElement("span");
	time.className = "message-time";
	time.textContent = formatTime(timestamp);
	label.append(time);
	return label;
}

function copyText(value, button) {
	const label = button.dataset.label || "复制";
	if (button._copyTimer) {
		clearTimeout(button._copyTimer);
		button._copyTimer = 0;
	}
	return navigator.clipboard.writeText(value).then(
		() => {
			button.textContent = "已复制";
			button._copyTimer = setTimeout(() => {
				button.textContent = label;
				button._copyTimer = 0;
			}, 1200);
		},
		() => {
			button.textContent = "失败";
			button._copyTimer = setTimeout(() => {
				button.textContent = label;
				button._copyTimer = 0;
			}, 1200);
		},
	);
}

function createCodeBlock(code, language) {
	const wrapper = document.createElement("div");
	wrapper.className = "code-block";
	wrapper._codeLanguage = language || "";
	wrapper._codeValue = code;
	const header = document.createElement("div");
	header.className = "code-block-header";
	const label = document.createElement("span");
	label.textContent = language || "text";
	const copy = document.createElement("button");
	copy.type = "button";
	copy.className = "code-copy";
	copy.textContent = "复制";
	copy.addEventListener("click", () => void copyText(wrapper._codeValue, copy));
	header.append(label, copy);
	const pre = document.createElement("pre");
	const codeNode = document.createElement("code");
	codeNode.textContent = code;
	pre.append(codeNode);
	wrapper.append(header, pre);
	wrapper._codeNode = codeNode;
	return wrapper;
}

const MAX_MD_DEPTH = 12;
const ESCAPABLE_PUNCT = /^[\\`*_{}[\]()#+\-.!~|<>]/;
const WORD_CHAR = /[A-Za-z0-9_]/;

function isAllowedLinkUrl(url) {
	return /^(?:https?:\/\/|mailto:)/i.test(url);
}

function isSafeDataImageUrl(url) {
	return /^data:image\/(png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/i.test(url);
}

function findMatchingCodeEnd(text, start, tickLen) {
	let i = start;
	while (i < text.length) {
		if (text[i] === "`") {
			let j = i;
			while (j < text.length && text[j] === "`") j += 1;
			if (j - i === tickLen) return i;
			i = j;
			continue;
		}
		i += 1;
	}
	return -1;
}

function findBracketClose(text, openIndex) {
	let depth = 0;
	for (let i = openIndex; i < text.length; ) {
		const ch = text[i];
		if (ch === "\\" && i + 1 < text.length) {
			i += 2;
			continue;
		}
		if (ch === "`") {
			let j = i;
			while (j < text.length && text[j] === "`") j += 1;
			const close = findMatchingCodeEnd(text, j, j - i);
			i = close === -1 ? j : close + (j - i);
			continue;
		}
		if (ch === "[") depth += 1;
		else if (ch === "]") {
			depth -= 1;
			if (depth === 0) return i;
		}
		i += 1;
	}
	return -1;
}

function parseLinkDestination(text, openParenIndex) {
	let i = openParenIndex + 1;
	while (i < text.length && (text[i] === " " || text[i] === "\t")) i += 1;
	if (i >= text.length) return null;

	let url = "";
	if (text[i] === "<") {
		const endAngle = text.indexOf(">", i + 1);
		if (endAngle === -1 || text.slice(i + 1, endAngle).includes("\n")) return null;
		url = text.slice(i + 1, endAngle).trim();
		i = endAngle + 1;
	} else {
		const urlStart = i;
		let parenDepth = 0;
		while (i < text.length) {
			const ch = text[i];
			if (ch === "\\" && i + 1 < text.length) {
				i += 2;
				continue;
			}
			if (ch === "\n" || ch === " " || ch === "\t") break;
			if (ch === "(") {
				parenDepth += 1;
			} else if (ch === ")") {
				if (parenDepth === 0) break;
				parenDepth -= 1;
			}
			i += 1;
		}
		url = text.slice(urlStart, i);
	}

	if (!url) return null;
	while (i < text.length && (text[i] === " " || text[i] === "\t")) i += 1;

	let title = "";
	if (i < text.length && (text[i] === '"' || text[i] === "'")) {
		const quote = text[i];
		const titleStart = i + 1;
		i += 1;
		while (i < text.length && text[i] !== quote) {
			if (text[i] === "\\" && i + 1 < text.length) i += 2;
			else i += 1;
		}
		if (i >= text.length) return null;
		title = text.slice(titleStart, i);
		i += 1;
		while (i < text.length && (text[i] === " " || text[i] === "\t")) i += 1;
	}

	if (text[i] !== ")") return null;
	return { url, title, endIndex: i + 1 };
}

function findDelimiterClose(text, start, marker) {
	const len = marker.length;
	const ch = marker[0];
	let i = start;
	while (i < text.length) {
		const cur = text[i];
		if (cur === "\\" && i + 1 < text.length) {
			i += 2;
			continue;
		}
		if (cur === "`") {
			let j = i;
			while (j < text.length && text[j] === "`") j += 1;
			const close = findMatchingCodeEnd(text, j, j - i);
			i = close === -1 ? j : close + (j - i);
			continue;
		}
		if (cur === ch) {
			let run = i;
			while (run < text.length && text[run] === ch) run += 1;
			const runLen = run - i;
			const prevChar = i > start ? text[i - 1] : "";
			const nextChar = run < text.length ? text[run] : "";
			if (prevChar && !/\s/.test(prevChar)) {
				if (len === 1 && runLen === 1) {
					if (ch !== "_" || !WORD_CHAR.test(nextChar)) return i;
				} else if (len === 2 && runLen >= 2) {
					if (ch === "~") {
						if (runLen === 2) return i;
					} else if (ch !== "_" || !WORD_CHAR.test(nextChar)) {
						return run - 2;
					}
				} else if (len === 3 && runLen >= 3) {
					if (ch !== "_" || !WORD_CHAR.test(nextChar)) return run - 3;
				}
			}
			i = run;
			continue;
		}
		i += 1;
	}
	return -1;
}

function trimBareUrl(raw) {
	let url = raw;
	while (url.length > 0) {
		const last = url[url.length - 1];
		if (".,;:!?。，；：！？、\"'<>".includes(last)) {
			url = url.slice(0, -1);
			continue;
		}
		if (last === ")" || last === "]" || last === "}") {
			const open = last === ")" ? "(" : last === "]" ? "[" : "{";
			let balance = 0;
			for (const c of url) {
				if (c === open) balance += 1;
				else if (c === last) balance -= 1;
			}
			if (balance < 0) {
				url = url.slice(0, -1);
				continue;
			}
		}
		break;
	}
	return url;
}

function appendInline(parent, text, options = {}) {
	const inLink = Boolean(options.inLink);
	const preserveNewlines = Boolean(options.preserveNewlines);
	const depth = options.depth || 0;
	let buf = "";

	const flush = () => {
		if (!buf) return;
		if (preserveNewlines && buf.includes("\n")) {
			const parts = buf.split("\n");
			for (let idx = 0; idx < parts.length; idx += 1) {
				if (idx > 0) parent.append(document.createElement("br"));
				if (parts[idx]) parent.append(document.createTextNode(parts[idx]));
			}
		} else {
			parent.append(document.createTextNode(buf));
		}
		buf = "";
	};

	if (depth > MAX_MD_DEPTH) {
		buf = text;
		flush();
		return;
	}

	for (let i = 0; i < text.length; ) {
		const ch = text[i];

		if (ch === "\\" && i + 1 < text.length && ESCAPABLE_PUNCT.test(text[i + 1])) {
			buf += text[i + 1];
			i += 2;
			continue;
		}

		if (ch === "<") {
			const br = text.slice(i).match(/^<br\s*\/?>/i);
			if (br) {
				flush();
				parent.append(document.createElement("br"));
				i += br[0].length;
				continue;
			}
			if (!inLink) {
				const auto = text.slice(i).match(/^<(https?:\/\/[^\s<>]+|mailto:[^\s<>]+)>/i);
				if (auto) {
					flush();
					const link = document.createElement("a");
					link.href = auto[1];
					link.textContent = auto[1].replace(/^mailto:/i, "");
					link.target = "_blank";
					link.rel = "noreferrer noopener";
					parent.append(link);
					i += auto[0].length;
					continue;
				}
			}
		}

		if (ch === "`") {
			let j = i;
			while (j < text.length && text[j] === "`") j += 1;
			const tickLen = j - i;
			const close = findMatchingCodeEnd(text, j, tickLen);
			if (close !== -1) {
				flush();
				let raw = text.slice(j, close).replaceAll("\n", " ");
				if (raw.length >= 2 && raw.startsWith(" ") && raw.endsWith(" ") && raw.trim().length > 0) {
					raw = raw.slice(1, -1);
				}
				const code = document.createElement("code");
				code.textContent = raw;
				parent.append(code);
				i = close + tickLen;
				continue;
			}
			buf += text.slice(i, j);
			i = j;
			continue;
		}

		if (ch === "!" && text[i + 1] === "[") {
			const closeBracket = findBracketClose(text, i + 1);
			if (closeBracket !== -1 && text[closeBracket + 1] === "(") {
				const dest = parseLinkDestination(text, closeBracket + 1);
				if (dest && (isSafeDataImageUrl(dest.url) || isAllowedLinkUrl(dest.url))) {
					const alt = text.slice(i + 2, closeBracket);
					flush();
					if (isSafeDataImageUrl(dest.url)) {
						const img = document.createElement("img");
						img.className = "message-image";
						img.src = dest.url;
						img.alt = alt || "图片";
						img.loading = "lazy";
						if (dest.title) img.title = dest.title;
						parent.append(img);
					} else {
						const link = document.createElement("a");
						link.href = dest.url;
						link.textContent = alt || dest.url;
						link.target = "_blank";
						link.rel = "noreferrer noopener";
						if (dest.title) link.title = dest.title;
						parent.append(link);
					}
					i = dest.endIndex;
					continue;
				}
			}
		}

		if (ch === "[" && !inLink) {
			const closeBracket = findBracketClose(text, i);
			if (closeBracket !== -1 && text[closeBracket + 1] === "(") {
				const dest = parseLinkDestination(text, closeBracket + 1);
				if (dest && isAllowedLinkUrl(dest.url)) {
					const label = text.slice(i + 1, closeBracket);
					flush();
					const link = document.createElement("a");
					link.href = dest.url;
					link.target = "_blank";
					link.rel = "noreferrer noopener";
					if (dest.title) link.title = dest.title;
					appendInline(link, label, { inLink: true, preserveNewlines, depth: depth + 1 });
					parent.append(link);
					i = dest.endIndex;
					continue;
				}
			}
		}

		if (ch === "~" && text[i + 1] === "~" && text[i + 2] !== "~") {
			const next = text[i + 2];
			if (next && !/\s/.test(next)) {
				const close = findDelimiterClose(text, i + 2, "~~");
				if (close > i + 2) {
					flush();
					const del = document.createElement("del");
					appendInline(del, text.slice(i + 2, close), { inLink, preserveNewlines, depth: depth + 1 });
					parent.append(del);
					i = close + 2;
					continue;
				}
			}
		}

		if (ch === "*" || ch === "_") {
			const prevChar = i > 0 ? text[i - 1] : "";
			let runEnd = i;
			while (runEnd < text.length && text[runEnd] === ch) runEnd += 1;
			const runLen = runEnd - i;
			const nextChar = runEnd < text.length ? text[runEnd] : "";
			const canOpen = nextChar && !/\s/.test(nextChar) && (ch !== "_" || !WORD_CHAR.test(prevChar));
			if (canOpen) {
				if (runLen >= 3) {
					const close = findDelimiterClose(text, i + 3, ch.repeat(3));
					if (close > i + 3) {
						flush();
						const strong = document.createElement("strong");
						const em = document.createElement("em");
						appendInline(em, text.slice(i + 3, close), { inLink, preserveNewlines, depth: depth + 1 });
						strong.append(em);
						parent.append(strong);
						i = close + 3;
						continue;
					}
				}
				if (runLen >= 2) {
					const close = findDelimiterClose(text, i + 2, ch.repeat(2));
					if (close > i + 2) {
						flush();
						const strong = document.createElement("strong");
						appendInline(strong, text.slice(i + 2, close), { inLink, preserveNewlines, depth: depth + 1 });
						parent.append(strong);
						i = close + 2;
						continue;
					}
				}
				if (runLen === 1) {
					const close = findDelimiterClose(text, i + 1, ch);
					if (close > i + 1) {
						flush();
						const em = document.createElement("em");
						appendInline(em, text.slice(i + 1, close), { inLink, preserveNewlines, depth: depth + 1 });
						parent.append(em);
						i = close + 1;
						continue;
					}
				}
			}
			buf += text.slice(i, runEnd);
			i = runEnd;
			continue;
		}

		if (!inLink && (ch === "h" || ch === "H")) {
			const prevChar = i > 0 ? text[i - 1] : "";
			if (!prevChar || !/[A-Za-z0-9_='"\/]/.test(prevChar)) {
				const bare = text.slice(i).match(/^https?:\/\/[^\s<>]+/i);
				if (bare) {
					const url = trimBareUrl(bare[0]);
					if (url.length > 8) {
						flush();
						const link = document.createElement("a");
						link.href = url;
						link.textContent = url;
						link.target = "_blank";
						link.rel = "noreferrer noopener";
						parent.append(link);
						i += url.length;
						continue;
					}
				}
			}
		}

		buf += ch;
		i += 1;
	}
	flush();
}

function indentWidth(line) {
	let width = 0;
	for (let i = 0; i < line.length; i += 1) {
		if (line[i] === " ") width += 1;
		else if (line[i] === "\t") width += 4 - (width % 4);
		else break;
	}
	return width;
}

function stripIndent(line, cols) {
	let width = 0;
	let i = 0;
	while (i < line.length && width < cols) {
		if (line[i] === " ") {
			width += 1;
			i += 1;
		} else if (line[i] === "\t") {
			const step = 4 - (width % 4);
			width += step;
			i += 1;
			if (width > cols) {
				return " ".repeat(width - cols) + line.slice(i);
			}
		} else {
			break;
		}
	}
	return line.slice(i);
}

function matchFenceOpen(line) {
	const match = line.match(/^( {0,3})(`{3,}|~{3,})(.*)$/);
	if (!match) return null;
	const marker = match[2];
	const info = match[3];
	if (marker[0] === "`" && info.includes("`")) return null;
	return {
		char: marker[0],
		length: marker.length,
		language: info.trim().split(/\s+/)[0] || "",
	};
}

function isFenceClose(line, fence) {
	const match = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
	return Boolean(match && match[1][0] === fence.char && match[1].length >= fence.length);
}

function isHorizontalRule(line) {
	return /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line);
}

function matchHeading(line) {
	const match = line.match(/^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/);
	if (!match) return null;
	return { level: match[1].length, text: match[2] };
}

function matchListItem(line) {
	if (isHorizontalRule(line)) return null;
	const match = line.match(/^([ \t]*)(?:([-*+])|(\d{1,9})([.)]))[ \t]+(.*)$/);
	if (!match) return null;
	const indent = indentWidth(match[1]);
	const ordered = match[3] !== undefined;
	const marker = ordered ? match[4] : match[2];
	const markerPart = ordered ? `${match[3]}${match[4]}` : match[2];
	const afterMarker = line.slice(match[1].length + markerPart.length);
	const spaceMatch = afterMarker.match(/^[ \t]+/);
	const gap = spaceMatch ? Math.min(indentWidth(spaceMatch[0]), 4) : 1;
	return {
		indent,
		ordered,
		marker,
		start: ordered ? Number(match[3]) : 1,
		contentIndent: indent + markerPart.length + gap,
		rest: match[5],
	};
}

function isStructural(line) {
	const list = matchListItem(line);
	return (
		Boolean(matchFenceOpen(line)) ||
		Boolean(matchHeading(line)) ||
		Boolean(list && list.indent <= 3) ||
		/^ {0,3}>[ \t]?/.test(line) ||
		isHorizontalRule(line)
	);
}

function scanTableRow(line) {
	const text = line.replace(/^ {0,3}/, "").trim();
	const cells = [];
	let current = "";
	let inCode = false;
	let codeMarker = "";
	let hasPipe = false;
	let endedWithPipe = false;
	const startedWithPipe = text.startsWith("|");
	for (let i = 0; i < text.length; ) {
		if (!inCode && text[i] === "\\") {
			if (text[i + 1] === "|") current += "|";
			else if (text[i + 1]) current += text[i] + text[i + 1];
			else current += text[i];
			i += text[i + 1] ? 2 : 1;
			endedWithPipe = false;
			continue;
		}
		if (text[i] === "`") {
			const run = text.slice(i).match(/^`+/)[0];
			if (!inCode) {
				inCode = true;
				codeMarker = run;
			} else if (run === codeMarker) {
				inCode = false;
				codeMarker = "";
			}
			current += run;
			i += run.length;
			endedWithPipe = false;
			continue;
		}
		if (!inCode && text[i] === "|") {
			cells.push(current.trim());
			current = "";
			hasPipe = true;
			endedWithPipe = true;
			i += 1;
			continue;
		}
		current += text[i];
		endedWithPipe = false;
		i += 1;
	}
	cells.push(current.trim());
	if (startedWithPipe) cells.shift();
	if (endedWithPipe) cells.pop();
	return { cells, hasPipe };
}

function columnAlign(cell) {
	const left = cell.startsWith(":");
	const right = cell.endsWith(":");
	if (left && right) return "center";
	if (right) return "right";
	return "";
}

function isTableStart(lines, index) {
	if (index + 1 >= lines.length) return false;
	if (matchFenceOpen(lines[index]) || matchHeading(lines[index]) || isHorizontalRule(lines[index]) || /^ {0,3}>[ \t]?/.test(lines[index])) {
		return false;
	}
	const header = scanTableRow(lines[index]);
	const delimiterLine = lines[index + 1];
	const delimiter = scanTableRow(delimiterLine);
	if ((!header.hasPipe && !delimiter.hasPipe) || !/^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/.test(delimiterLine)) return false;
	return delimiter.cells.length > 0 && delimiter.cells.length === header.cells.length && delimiter.cells.every((cell) => /^:?-+:?$/.test(cell));
}

function isTableBodyRow(line, delimiterHasPipe) {
	if (!line.trim()) return false;
	if (matchFenceOpen(line) || matchHeading(line) || isHorizontalRule(line) || /^ {0,3}>[ \t]?/.test(line)) return false;
	if (scanTableRow(line).hasPipe) return true;
	return !delimiterHasPipe && !isStructural(line);
}

function createTableCell(tag, text, align) {
	const cell = document.createElement(tag);
	if (align) cell.style.textAlign = align;
	appendInline(cell, text);
	return cell;
}

function renderTableBlock(block) {
	const header = scanTableRow(block.lines[0]);
	const delimiter = scanTableRow(block.lines[1]);
	const count = delimiter.cells.length;
	const wrap = document.createElement("div");
	wrap.className = "table-wrap";
	const table = document.createElement("table");
	const head = document.createElement("thead");
	const headRow = document.createElement("tr");
	for (let column = 0; column < count; column += 1) {
		headRow.append(createTableCell("th", header.cells[column] || "", columnAlign(delimiter.cells[column])));
	}
	head.append(headRow);
	const body = document.createElement("tbody");
	for (let rowIndex = 2; rowIndex < block.lines.length; rowIndex += 1) {
		const rowCells = scanTableRow(block.lines[rowIndex]).cells;
		const row = document.createElement("tr");
		for (let column = 0; column < count; column += 1) {
			row.append(createTableCell("td", rowCells[column] || "", columnAlign(delimiter.cells[column])));
		}
		body.append(row);
	}
	table.append(head, body);
	wrap.append(table);
	return wrap;
}

function parseListBlock(lines, startIndex) {
	const first = matchListItem(lines[startIndex]);
	const ordered = first.ordered;
	const baseIndent = first.indent;
	const start = first.start;
	const items = [];
	let index = startIndex;

	while (index < lines.length) {
		const itemMatch = matchListItem(lines[index]);
		if (!itemMatch || itemMatch.ordered !== ordered || itemMatch.indent > baseIndent + 1 || itemMatch.indent < baseIndent) {
			break;
		}
		const contentIndent = itemMatch.contentIndent;
		const itemLines = [itemMatch.rest];
		let openFence = matchFenceOpen(itemMatch.rest);
		index += 1;

		let pendingBlanks = 0;
		while (index < lines.length) {
			const nextLine = lines[index];
			if (openFence) {
				const stripped = stripIndent(nextLine, contentIndent);
				itemLines.push(stripped);
				if (isFenceClose(stripped, openFence)) openFence = null;
				index += 1;
				continue;
			}
			if (!nextLine.trim()) {
				pendingBlanks += 1;
				index += 1;
				continue;
			}
			const nextIndent = indentWidth(nextLine);
			const nextList = matchListItem(nextLine);

			if (nextIndent >= contentIndent || (nextList && nextList.indent >= baseIndent + 2)) {
				while (pendingBlanks > 0) {
					itemLines.push("");
					pendingBlanks -= 1;
				}
				const stripCols = nextIndent >= contentIndent ? contentIndent : Math.min(nextIndent, baseIndent + 2);
				const stripped = stripIndent(nextLine, stripCols);
				openFence = matchFenceOpen(stripped);
				itemLines.push(stripped);
				index += 1;
				continue;
			}

			if (nextList && nextList.ordered === ordered && nextList.indent >= baseIndent && nextList.indent <= baseIndent + 1) {
				// Next sibling item in same list (allow blank lines between items).
				break;
			}

			if (pendingBlanks > 0) {
				// Blank line followed by non-indented non-sibling line ends the list.
				index -= pendingBlanks;
				pendingBlanks = 0;
				break;
			}

			if (isStructural(nextLine) || isTableStart(lines, index)) {
				break;
			}

			// Lazy continuation line directly following list item text.
			itemLines.push(nextLine.trimStart());
			index += 1;
		}

		items.push(itemLines);

		// Look ahead across blank lines to see if another sibling item follows.
		let lookahead = index;
		while (lookahead < lines.length && !lines[lookahead].trim()) lookahead += 1;
		if (lookahead < lines.length) {
			const sibling = matchListItem(lines[lookahead]);
			if (sibling && sibling.ordered === ordered && sibling.indent >= baseIndent && sibling.indent <= baseIndent + 1) {
				index = lookahead;
				continue;
			}
		}
		break;
	}

	return {
		block: {
			type: "list",
			ordered,
			start,
			items,
			raw: lines.slice(startIndex, index).join("\n"),
		},
		index,
	};
}

function parseMarkdownBlocks(source) {
	const lines = String(source).replaceAll("\r\n", "\n").split("\n");
	const blocks = [];
	let index = 0;

	while (index < lines.length) {
		const line = lines[index];
		const fence = matchFenceOpen(line);
		if (fence) {
			const startIndex = index;
			const code = [];
			index += 1;
			while (index < lines.length && !isFenceClose(lines[index], fence)) {
				code.push(lines[index]);
				index += 1;
			}
			if (index < lines.length) index += 1;
			blocks.push({
				type: "code",
				language: fence.language,
				code: code.join("\n"),
				raw: lines.slice(startIndex, index).join("\n"),
			});
			continue;
		}

		if (!line.trim()) {
			index += 1;
			continue;
		}

		if (isHorizontalRule(line)) {
			blocks.push({ type: "hr", raw: line });
			index += 1;
			continue;
		}

		const heading = matchHeading(line);
		if (heading) {
			blocks.push({ type: "heading", level: heading.level, text: heading.text, raw: line });
			index += 1;
			continue;
		}

		const listStart = matchListItem(line);
		if (listStart && listStart.indent <= 3) {
			const parsed = parseListBlock(lines, index);
			blocks.push(parsed.block);
			index = parsed.index;
			continue;
		}

		if (/^ {0,3}>[ \t]?/.test(line)) {
			const startIndex = index;
			const inner = [];
			while (index < lines.length && /^ {0,3}>[ \t]?/.test(lines[index])) {
				inner.push(lines[index].replace(/^ {0,3}>[ \t]?/, ""));
				index += 1;
			}
			blocks.push({
				type: "blockquote",
				content: inner.join("\n"),
				raw: lines.slice(startIndex, index).join("\n"),
			});
			continue;
		}

		if (isTableStart(lines, index)) {
			const startIndex = index;
			const delimiter = scanTableRow(lines[index + 1]);
			index += 2;
			while (index < lines.length && isTableBodyRow(lines[index], delimiter.hasPipe)) {
				index += 1;
			}
			const tableLines = lines.slice(startIndex, index);
			blocks.push({
				type: "table",
				lines: tableLines,
				raw: tableLines.join("\n"),
			});
			continue;
		}

		const startIndex = index;
		const parts = [line];
		index += 1;
		while (index < lines.length && lines[index].trim() && !isStructural(lines[index]) && !isTableStart(lines, index)) {
			parts.push(lines[index]);
			index += 1;
		}
		const text = parts.join("\n");
		blocks.push({ type: "paragraph", text, raw: text });
	}

	return blocks;
}

function renderListItemNode(itemLines, depth) {
	const li = document.createElement("li");
	const lines = itemLines.slice();
	let taskState = null;
	const taskMatch = lines[0]?.match(/^\[([ xX])\][ \t]+(.*)$/);
	if (taskMatch) {
		taskState = taskMatch[1].toLowerCase() === "x";
		lines[0] = taskMatch[2];
		li.classList.add("task-list-item");
	}

	const subBlocks = depth < MAX_MD_DEPTH ? parseMarkdownBlocks(lines.join("\n")) : [{ type: "paragraph", text: lines.join("\n") }];
	const makeCheckbox = () => {
		const box = document.createElement("input");
		box.type = "checkbox";
		box.className = "task-checkbox";
		box.checked = taskState;
		box.disabled = true;
		box.setAttribute("aria-label", taskState ? "已完成" : "待办");
		return box;
	};

	if (subBlocks.length === 0) {
		if (taskState !== null) li.append(makeCheckbox());
		return li;
	}

	if (subBlocks.length === 1 && subBlocks[0].type === "paragraph") {
		if (taskState !== null) {
			li.append(makeCheckbox());
			const span = document.createElement("span");
			span.className = "task-text";
			appendInline(span, subBlocks[0].text, { preserveNewlines: true });
			li.append(span);
		} else {
			appendInline(li, subBlocks[0].text, { preserveNewlines: true });
		}
		return li;
	}

	for (let i = 0; i < subBlocks.length; i += 1) {
		const sub = subBlocks[i];
		if (i === 0 && sub.type === "paragraph" && taskState !== null) {
			const row = document.createElement("div");
			row.className = "task-row";
			row.append(makeCheckbox());
			const span = document.createElement("span");
			span.className = "task-text";
			appendInline(span, sub.text, { preserveNewlines: true });
			row.append(span);
			li.append(row);
		} else if (i === 0 && sub.type === "paragraph" && subBlocks[1]?.type === "list") {
			const lead = document.createElement("div");
			lead.className = "list-item-lead";
			appendInline(lead, sub.text, { preserveNewlines: true });
			li.append(lead);
		} else {
			li.append(renderMarkdownBlock(sub, depth + 1));
		}
	}
	return li;
}

function renderMarkdownBlock(block, depth = 0) {
	if (block.type === "code") {
		return createCodeBlock(block.code, block.language);
	}
	if (block.type === "hr") {
		return document.createElement("hr");
	}
	if (block.type === "heading") {
		const tag = block.level <= 1 ? "h3" : block.level === 2 ? "h4" : block.level === 3 ? "h5" : "h6";
		const headingNode = document.createElement(tag);
		headingNode.className = `md-h${block.level}`;
		appendInline(headingNode, block.text);
		return headingNode;
	}
	if (block.type === "list") {
		const list = document.createElement(block.ordered ? "ol" : "ul");
		if (block.ordered && block.start !== 1) list.start = block.start;
		for (const itemLines of block.items) {
			list.append(renderListItemNode(itemLines, depth));
		}
		return list;
	}
	if (block.type === "blockquote") {
		const quote = document.createElement("blockquote");
		if (depth < MAX_MD_DEPTH) {
			const innerBlocks = parseMarkdownBlocks(block.content);
			if (innerBlocks.length > 0) {
				for (const inner of innerBlocks) quote.append(renderMarkdownBlock(inner, depth + 1));
			} else {
				appendInline(quote, block.content, { preserveNewlines: true });
			}
		} else {
			appendInline(quote, block.content, { preserveNewlines: true });
		}
		return quote;
	}
	if (block.type === "table") {
		return renderTableBlock(block);
	}
	const paragraph = document.createElement("p");
	appendInline(paragraph, block.text);
	return paragraph;
}

function patchMarkdown(container, source) {
	const blocks = parseMarkdownBlocks(source);
	const children = container.children;

	for (let i = 0; i < blocks.length; i += 1) {
		const block = blocks[i];
		const sig = `${block.type}\0${block.raw}`;
		const existing = children[i];
		if (existing && existing._mdSig === sig) {
			continue;
		}
		if (
			existing &&
			block.type === "code" &&
			existing._mdType === "code" &&
			existing._codeLanguage === (block.language || "") &&
			existing._codeNode
		) {
			existing._codeValue = block.code;
			existing._codeNode.textContent = block.code;
			existing._mdSig = sig;
			continue;
		}
		const node = renderMarkdownBlock(block, 0);
		node._mdSig = sig;
		node._mdType = block.type;
		if (existing) existing.replaceWith(node);
		else container.append(node);
	}

	while (container.children.length > blocks.length) {
		container.lastElementChild.remove();
	}
}

function renderMarkdown(container, source) {
	patchMarkdown(container, source);
}

function createImageNode(src, mimeType) {
	const img = document.createElement("img");
	img.className = "message-image";
	img.src = src;
	img.alt = mimeType ? `图片 (${mimeType})` : "图片";
	img.loading = "lazy";
	return img;
}

function renderUser(element, message) {
	element.classList.add("message-user");
	element.replaceChildren();
	element.append(makeLabel("你", message.timestamp));
	const bubble = document.createElement("div");
	bubble.className = "message-body";
	const text = textFromContent(message.content);
	if (text) {
		const textNode = document.createElement("div");
		textNode.className = "message-plain";
		textNode.textContent = text;
		bubble.append(textNode);
	}
	for (const image of extractImagesFromContent(message.content)) {
		bubble.append(createImageNode(image.src, image.mimeType));
	}
	element.append(bubble);
}

function createThinkingNode() {
	const details = document.createElement("details");
	details.className = "thinking-block";
	const summary = document.createElement("summary");
	summary.className = "thinking-summary";
	const chevron = document.createElement("span");
	chevron.className = "thinking-chevron";
	chevron.setAttribute("aria-hidden", "true");
	const title = document.createElement("span");
	title.className = "thinking-title";
	const toggle = document.createElement("span");
	toggle.className = "thinking-toggle";
	toggle.setAttribute("aria-hidden", "true");
	summary.append(chevron, title, toggle);
	const content = document.createElement("div");
	content.className = "thinking-content";
	details.append(summary, content);
	details._blockType = "thinking";
	details._titleNode = title;
	details._contentNode = content;
	return details;
}

function updateThinkingNode(details, block, isStreaming) {
	const titleText = block.redacted ? "思考已隐藏" : isStreaming ? "思考中…" : "思考";
	if (details._titleNode.textContent !== titleText) details._titleNode.textContent = titleText;
	const bodyText = block.thinking || (isStreaming ? "正在思考…" : "没有可显示的思考内容");
	if (details._contentNode.textContent !== bodyText) details._contentNode.textContent = bodyText;
}

function assistantVisibleBlocks(message) {
	const blocks = Array.isArray(message.content) ? message.content : [];
	const visible = [];
	const isPending = message.stopReason === "pending";
	for (let i = 0; i < blocks.length; i += 1) {
		const block = blocks[i];
		if (block.type === "thinking") {
			if (block.redacted || (typeof block.thinking === "string" && block.thinking.length > 0) || isPending) {
				visible.push({ kind: "thinking", block, isStreaming: isPending && i === blocks.length - 1 });
			}
		} else if (block.type === "text" && typeof block.text === "string" && block.text.trim().length > 0) {
			visible.push({ kind: "text", text: block.text });
		} else if (block.type === "image") {
			const src = safeImageDataUrl(block);
			if (src) visible.push({ kind: "image", src, mimeType: block.mimeType || "image" });
		}
	}
	return visible;
}

function assistantHasVisibleContent(message) {
	return assistantVisibleBlocks(message).length > 0 || Boolean(message.errorMessage) || message.stopReason === "aborted";
}

function ensureAssistantScaffold(element) {
	if (element._assistantScaffold) return element._assistantScaffold;
	element.replaceChildren();
	const label = makeLabel("pi", 0);

	const blocksContainer = document.createElement("div");
	blocksContainer.className = "message-blocks";

	const pendingWrap = document.createElement("div");
	pendingWrap.className = "message-body";
	pendingWrap.hidden = true;
	const pending = document.createElement("div");
	pending.className = "pending-response";
	pending.textContent = "正在工作";
	pendingWrap.append(pending);

	const abortedNode = document.createElement("div");
	abortedNode.className = "message-aborted";
	abortedNode.textContent = "已中断生成";
	abortedNode.hidden = true;

	const copyButton = document.createElement("button");
	copyButton.type = "button";
	copyButton.className = "message-copy";
	copyButton.textContent = "复制";
	copyButton.title = "复制完整 Markdown 原文";
	copyButton.hidden = true;
	copyButton.addEventListener("click", () => {
		if (copyButton._copyValue) void copyText(copyButton._copyValue, copyButton);
	});

	const actionsRow = document.createElement("div");
	actionsRow.className = "message-actions";
	actionsRow.hidden = true;
	actionsRow.append(abortedNode, copyButton);

	const errorNode = document.createElement("div");
	errorNode.className = "message-error";
	errorNode.hidden = true;

	element.append(label, blocksContainer, pendingWrap, actionsRow, errorNode);
	const scaffold = {
		authorNode: label.querySelector(".message-author"),
		timeNode: label.querySelector(".message-time"),
		copyButton,
		actionsRow,
		blocksContainer,
		pendingWrap,
		abortedNode,
		errorNode,
	};
	element._assistantScaffold = scaffold;
	return scaffold;
}

function renderAssistant(element, message) {
	element.classList.add("message-assistant");
	const scaffold = ensureAssistantScaffold(element);
	const author = message.model ? `pi · ${message.model}` : "pi";
	if (scaffold.authorNode.textContent !== author) scaffold.authorNode.textContent = author;
	const timeText = formatTime(message.timestamp);
	if (scaffold.timeNode.textContent !== timeText) scaffold.timeNode.textContent = timeText;

	const rawMarkdown = rawMarkdownFromAssistant(message);
	scaffold.copyButton._copyValue = rawMarkdown;
	scaffold.copyButton.hidden = !rawMarkdown;

	const visibleBlocks = assistantVisibleBlocks(message);
	const container = scaffold.blocksContainer;
	let hasText = false;

	for (let i = 0; i < visibleBlocks.length; i += 1) {
		const item = visibleBlocks[i];
		const existing = container.children[i];
		if (item.kind === "thinking") {
			let node = existing;
			if (!node || node._blockType !== "thinking") {
				node = createThinkingNode();
				if (existing) existing.replaceWith(node);
				else container.append(node);
			}
			updateThinkingNode(node, item.block, item.isStreaming);
		} else if (item.kind === "text") {
			hasText = true;
			let node = existing;
			if (!node || node._blockType !== "text") {
				node = document.createElement("div");
				node.className = "message-body";
				node._blockType = "text";
				if (existing) existing.replaceWith(node);
				else container.append(node);
			}
			if (node._rawText !== item.text) {
				patchMarkdown(node, item.text);
				node._rawText = item.text;
			}
		} else if (item.kind === "image") {
			const imgSig = `${item.mimeType}:${item.src.length}:${item.src.slice(-24)}`;
			let node = existing;
			if (!node || node._blockType !== "image" || node._imgSig !== imgSig) {
				node = document.createElement("div");
				node.className = "message-body message-image-wrap";
				node._blockType = "image";
				node._imgSig = imgSig;
				node.append(createImageNode(item.src, item.mimeType));
				if (existing) existing.replaceWith(node);
				else container.append(node);
			}
		}
	}

	while (container.children.length > visibleBlocks.length) {
		container.lastElementChild.remove();
	}

	scaffold.pendingWrap.hidden = hasText || message.stopReason !== "pending";
	scaffold.abortedNode.hidden = !(message.stopReason === "aborted" && !message.errorMessage);
	scaffold.actionsRow.hidden = scaffold.abortedNode.hidden && scaffold.copyButton.hidden;
	if (message.errorMessage) {
		if (scaffold.errorNode.textContent !== message.errorMessage) scaffold.errorNode.textContent = message.errorMessage;
		scaffold.errorNode.hidden = false;
	} else {
		scaffold.errorNode.hidden = true;
	}

	element.hidden = !assistantHasVisibleContent(message) && message.stopReason !== "pending";
}

function findHistoricalToolArgs(toolCallId) {
	for (const item of messages.values()) {
		if (item.role !== "assistant" || !Array.isArray(item.content)) continue;
		const call = item.content.find((block) => block.type === "toolCall" && block.id === toolCallId);
		if (call) return call.arguments;
	}
	return undefined;
}

function toolPreview(message) {
	if (message.role === "bashExecution") return message.command || "";
	const args = message.args ?? findHistoricalToolArgs(message.toolCallId);
	if (!args || typeof args !== "object") return typeof args === "string" ? args : "";
	const interesting = args.command || args.path || args.file_path || args.filePath || args.pattern || args.query || args.url;
	return typeof interesting === "string" ? interesting : "";
}

function addToolSection(body, title, value) {
	if (value === undefined || value === null || value === "") return;
	const section = document.createElement("div");
	section.className = "tool-section";
	const heading = document.createElement("div");
	heading.className = "tool-section-title";
	heading.textContent = title;
	const pre = document.createElement("pre");
	pre.textContent = clipped(value);
	section.append(heading, pre);
	body.append(section);
}

function renderTool(element, message, wasOpen) {
	const isBash = message.role === "bashExecution";
	const toolName = isBash ? "bash" : message.toolName || "tool";
	const isError = Boolean(message.isError || (isBash && message.exitCode));
	element.replaceChildren();
	const details = document.createElement("details");
	details.className = `tool-card${message.pending ? " pending" : ""}${isError ? " error" : ""}`;
	details.open = wasOpen !== undefined ? wasOpen : Boolean(isError);

	const summary = document.createElement("summary");
	summary.className = "tool-summary";
	const dot = document.createElement("span");
	dot.className = "tool-dot";
	const name = document.createElement("span");
	name.className = "tool-name";
	name.textContent = toolName;
	summary.append(dot, name);
	const preview = toolPreview(message).replaceAll("\n", " ").trim();
	if (preview) {
		const previewNode = document.createElement("span");
		previewNode.className = "tool-preview";
		previewNode.textContent = preview.length > 90 ? `${preview.slice(0, 90)}…` : preview;
		summary.append(previewNode);
	}
	const state = document.createElement("span");
	state.className = "tool-state";
	state.textContent = message.pending ? "运行中" : isError ? "失败" : message.durationMs !== undefined ? `${Math.round(message.durationMs)} ms` : "完成";
	summary.append(state);

	const body = document.createElement("div");
	body.className = "tool-body";
	const args = message.args ?? findHistoricalToolArgs(message.toolCallId);
	if (isBash) {
		addToolSection(body, "命令", message.command);
		addToolSection(body, "输出", message.output || "没有输出");
	} else {
		addToolSection(body, "输入", args);
		const outputText = textFromContent(message.content);
		const images = extractImagesFromContent(message.content);
		if (outputText || images.length === 0) {
			addToolSection(body, "输出", outputText || (message.pending ? "等待输出…" : "没有输出"));
		}
		if (images.length > 0) {
			const section = document.createElement("div");
			section.className = "tool-section";
			const heading = document.createElement("div");
			heading.className = "tool-section-title";
			heading.textContent = "图片";
			section.append(heading);
			for (const image of images) section.append(createImageNode(image.src, image.mimeType));
			body.append(section);
		}
	}
	details.append(summary, body);
	element.append(details);
}

function renderCustom(element, message) {
	element.classList.add("message-custom");
	element.replaceChildren();
	element.append(makeLabel(message.customType || "扩展", message.timestamp));
	const card = document.createElement("div");
	card.className = "message-body";
	const text = textFromContent(message.content);
	if (text.trim()) {
		renderMarkdown(card, text);
	} else if (text) {
		card.textContent = text;
	}
	for (const image of extractImagesFromContent(message.content)) {
		card.append(createImageNode(image.src, image.mimeType));
	}
	element.append(card);
}

function renderMessage(key, message) {
	const tool = isToolMessage(message);
	let element = messageElements.get(key);
	if (!element) {
		element = document.createElement(tool ? "div" : "article");
		element.className = tool ? "tool-item" : `message${hydrating ? " is-snapshot" : ""}`;
		messageElements.set(key, element);
		(tool ? elements.toolList : elements.messageList).append(element);
	}
	const toolCard = tool ? element.querySelector(".tool-card") : null;
	const toolOpen = toolCard ? toolCard.open : undefined;
	if (!tool) {
		element.hidden = false;
		element.classList.add("message");
	}

	if (message.role === "user") renderUser(element, message);
	else if (message.role === "assistant") renderAssistant(element, message);
	else if (tool) renderTool(element, message, toolOpen);
	else renderCustom(element, message);

	updateChrome();
	if (shouldAutoScroll && !tool) scrollToBottom();
}

function flushPendingRenders() {
	renderFrame = 0;
	if (pendingRenderKeys.size === 0) return;
	const keys = [...pendingRenderKeys];
	pendingRenderKeys.clear();
	for (const key of keys) {
		const message = messages.get(key);
		if (message) renderMessage(key, message);
	}
}

function scheduleRender(key) {
	pendingRenderKeys.add(key);
	if (!renderFrame) {
		renderFrame = requestAnimationFrame(flushPendingRenders);
	}
}

function renderMessageNow(key, message) {
	pendingRenderKeys.delete(key);
	renderMessage(key, message);
}

function conversationHasMessages() {
	for (const message of messages.values()) {
		if (isToolMessage(message)) continue;
		if (message.role === "assistant") {
			if (assistantHasVisibleContent(message) || message.stopReason === "pending") return true;
			continue;
		}
		return true;
	}
	return false;
}

function updateChrome() {
	elements.welcome.hidden = conversationHasMessages();
	const tools = [...messages.values()].filter(isToolMessage);
	const running = tools.filter((item) => item.pending).length;
	elements.toolCount.textContent = running ? `${tools.length} · ${running} 运行中` : String(tools.length);
	elements.toolEmpty.hidden = tools.length > 0;
	elements.toolEmpty.textContent =
		onlyChatState.available && onlyChatState.enabled
			? "纯对话模式已开启，本地文件与命令工具已禁用；其余工具调用会记在这里。"
			: "工具调用会记在这里，不混进对话。";
}

function upsertMessage(message, final = false, options = {}) {
	if (message.role === "system") return;
	if (message.role === "custom" && !message.display) return;
	const key = resolveMessageKey(message, options);
	const previous = messages.get(key);
	const merged = previous ? { ...previous, ...message } : { ...message };
	if (final) merged._final = true;
	if (final && merged.role === "toolResult") merged.pending = false;
	messages.set(key, merged);
	if (options.phase === "update" && !hydrating) {
		scheduleRender(key);
	} else {
		renderMessageNow(key, merged);
	}
}

function updateTool(event, phase) {
	const key = `tool:${event.toolCallId}`;
	const previous = messages.get(key) || {
		role: "toolResult",
		toolCallId: event.toolCallId,
		toolName: event.toolName,
		timestamp: Date.now(),
		isError: false,
		content: [],
	};
	if (phase === "start") {
		Object.assign(previous, { toolName: event.toolName, args: event.args, pending: true });
	} else if (phase === "update") {
		Object.assign(previous, {
			toolName: event.toolName,
			args: event.args,
			content: event.partialResult?.content || previous.content,
			pending: true,
		});
	} else {
		Object.assign(previous, {
			toolName: event.toolName,
			content: event.result?.content || [],
			isError: event.isError,
			durationMs: event.durationMs,
			pending: false,
		});
	}
	messages.set(key, previous);
	if (phase === "update") scheduleRender(key);
	else renderMessageNow(key, previous);
}

function setConnection(status, text) {
	elements.connectionDot.className = `status-dot ${status}`;
	elements.connectionText.textContent = text;
	elements.connectionDot.parentElement.title = text;
	elements.connectionDot.parentElement.setAttribute("aria-label", text);
	if (status === "disconnected") {
		elements.state.classList.remove("busy", "waiting");
		elements.state.textContent = "未连接";
	}
}

function setMeter(progress, bar, percent) {
	const valid = typeof percent === "number" && Number.isFinite(percent);
	const value = valid ? Math.min(100, Math.max(0, percent)) : 0;
	bar.style.width = `${value}%`;
	progress.setAttribute("aria-valuenow", value.toFixed(1));
	progress.classList.toggle("warning", valid && percent > 70 && percent <= 90);
	progress.classList.toggle("danger", valid && percent > 90);
}

function setCopyField(key, value, node, emptyLabel) {
	sessionCopy[key] = value || "";
	node.textContent = value || emptyLabel;
	node.title = value || "";
	for (const button of document.querySelectorAll(`[data-copy="${key}"]`)) button.disabled = !value;
}

function updateUsage(usage) {
	if (!usage) return;
	const tokens = usage.tokens;
	elements.usageTotal.textContent = tokenNumber.format(tokens.total);
	elements.usageInput.textContent = tokenNumber.format(tokens.input);
	elements.usageOutput.textContent = tokenNumber.format(tokens.output);
	elements.usageCacheRead.textContent = tokenNumber.format(tokens.cacheRead);
	elements.usageCacheWrite.textContent = tokenNumber.format(tokens.cacheWrite);

	const context = usage.context;
	if (context.tokens !== null && context.contextWindow > 0) {
		elements.usageContextPercent.textContent = `${context.percent.toFixed(1)}%`;
		elements.usageContextDetail.textContent = `${tokenNumber.format(context.tokens)} / ${tokenNumber.format(context.contextWindow)} tokens`;
		elements.usageContextDetail.hidden = false;
		setMeter(elements.usageContextProgress, elements.usageContextBar, context.percent);
	} else {
		elements.usageContextPercent.textContent = context.contextWindow > 0 ? "未知" : "暂无数据";
		elements.usageContextDetail.textContent = context.contextWindow > 0
			? `窗口上限 ${tokenNumber.format(context.contextWindow)} tokens`
			: "";
		elements.usageContextDetail.hidden = context.contextWindow <= 0;
		setMeter(elements.usageContextProgress, elements.usageContextBar, null);
	}

	// Cache hit rate = latest response cacheRead / (input + cacheRead + cacheWrite).
	if (typeof usage.cacheHitRate === "number" && usage.latestPrompt) {
		elements.usageCachePercent.textContent = `${usage.cacheHitRate.toFixed(1)}%`;
		elements.usageCacheDetail.textContent = `缓存读取 ${tokenNumber.format(usage.latestPrompt.cacheRead)} / 当次总输入 ${tokenNumber.format(usage.latestPrompt.total)} tokens · 写入 ${tokenNumber.format(usage.latestPrompt.cacheWrite)}`;
		elements.usageCacheDetail.hidden = false;
		setMeter(elements.usageCacheProgress, elements.usageCacheBar, usage.cacheHitRate);
	} else {
		elements.usageCachePercent.textContent = "暂无数据";
		elements.usageCacheDetail.textContent = "";
		elements.usageCacheDetail.hidden = true;
		setMeter(elements.usageCacheProgress, elements.usageCacheBar, null);
	}
}

function updateStatus(status) {
	if (status.idle !== undefined) idle = status.idle;
	if (status.waitingForInput !== undefined) waitingForInput = Boolean(status.waitingForInput);
	if (status.promptTitle !== undefined) promptTitle = status.promptTitle || "";
	if (status.waitingForInput === false) promptTitle = "";

	const sessionName = status.sessionName || "";
	setCopyField("name", sessionName, elements.overviewName, "未命名");
	setCopyField("id", status.sessionId || "", elements.overviewId, "—");
	setCopyField("cwd", status.cwd || "", elements.overviewCwd, "—");
	if (status.cwd !== undefined) {
		syncProjectTreeForCwd(status.cwd || "");
	}
	if (status.model !== undefined) {
		modelState.provider = status.model?.provider || "";
		modelState.id = status.model?.id || "";
		elements.model.textContent = status.model ? `${status.model.provider}/${status.model.id}` : "未选择模型";
		elements.model.title = elements.model.textContent;
	}
	if (status.thinkingLevel !== undefined) {
		modelState.thinkingLevel = status.thinkingLevel || "";
		elements.thinking.hidden = !status.thinkingLevel;
		elements.thinking.textContent = status.thinkingLevel ? `思考 · ${thinkingLabels[status.thinkingLevel] || status.thinkingLevel}` : "";
	}
	if (status.onlychat) {
		onlyChatState.available = Boolean(status.onlychat.available);
		onlyChatState.enabled = Boolean(status.onlychat.enabled);
		onlyChatState.blockedTools = Array.isArray(status.onlychat.blockedTools) ? status.onlychat.blockedTools : [];
		renderOnlyChat();
		updateChrome();
	}
	if (status.models) {
		modelState.catalog = status.models;
		catalogLoaded = true;
	}
	if (status.models || status.model !== undefined || status.thinkingLevel !== undefined) renderModelControls();
	updateUsage(status.usage);

	elements.state.classList.toggle("busy", !idle && !waitingForInput);
	elements.state.classList.toggle("waiting", waitingForInput);
	elements.state.textContent = waitingForInput ? "等待终端输入" : idle ? "空闲" : "正在工作";
	elements.terminalBanner.hidden = !waitingForInput;
	elements.terminalBannerText.textContent = promptTitle ? `需要在终端完成输入：${promptTitle}` : "需要在终端完成输入";
	updateComposer();
}

function setDeliveryMode(mode) {
	if (mode !== "followUp" && mode !== "steer") return;
	deliveryMode = mode;
	for (const button of elements.delivery.querySelectorAll("button.delivery-option")) {
		const active = button.dataset.delivery === deliveryMode;
		button.classList.toggle("is-active", active);
		button.setAttribute("aria-pressed", active ? "true" : "false");
	}
	updateComposer();
}

function updateComposer() {
	const hasText = Boolean(elements.input.value.trim());
	elements.send.disabled = !connected || !hasText;
	elements.refresh.disabled = !connected;
	if (elements.projectTreeRefresh) {
		elements.projectTreeRefresh.disabled = !connected || projectTreeState.loading.has("");
	}
	elements.stop.hidden = idle;
	elements.delivery.hidden = idle;
	elements.sendLabel.textContent = idle ? "发送" : deliveryMode === "steer" ? "转向" : "排队";
	elements.input.placeholder = idle
		? onlyChatState.available && onlyChatState.enabled
			? "纯对话模式：给 pi 发消息（不读取本地文件）…"
			: "给 pi 发消息…"
		: deliveryMode === "steer"
			? "当前为转向模式：发送后将介入当前运行…"
			: "当前为排队模式：发送后将在本次运行结束后追加…";
	setOnlyChatControlsDisabled();
	setModelControlsDisabled();
}

function renderOnlyChat() {
	const active = onlyChatState.available && onlyChatState.enabled;
	const blockedText = onlyChatState.blockedTools.length
		? `禁用的本地工具：${onlyChatState.blockedTools.join(", ")}`
		: "";
	elements.onlychatChip.hidden = !active;
	elements.onlychatChip.title = blockedText ? `纯对话模式已开启（点击关闭）· ${blockedText}` : "纯对话模式已开启，点击关闭";
	elements.onlychatToggle.hidden = !onlyChatState.available;
	elements.onlychatToggle.classList.toggle("is-active", active);
	elements.onlychatToggle.setAttribute("aria-pressed", active ? "true" : "false");
	elements.onlychatToggle.title = active
		? `纯对话模式已开启（点击关闭）${blockedText ? ` · ${blockedText}` : ""}`
		: "切换纯对话模式 (/onlychat)：不读取本地文件、无编辑权限";
	setOnlyChatControlsDisabled();
}

function setOnlyChatControlsDisabled() {
	const disabled = !connected || onlyChatSwitching;
	elements.onlychatToggle.disabled = disabled;
	elements.onlychatChip.disabled = disabled;
}

function renderRailNotices() {
	elements.railNoticeList.replaceChildren();
	const empty = railNotices.length === 0;
	elements.railNotices.classList.toggle("is-empty", empty);
	elements.railNoticeEmpty.hidden = !empty;
	elements.railNoticesClear.hidden = empty;
	for (const notice of railNotices) {
		const item = document.createElement("div");
		item.className = `rail-notice-item${notice.tone === "warning" ? " is-warning" : notice.tone === "error" ? " is-error" : ""}`;
		const body = document.createElement("div");
		body.className = "rail-notice-body";
		const textNode = document.createElement("span");
		textNode.className = "rail-notice-text";
		textNode.textContent = notice.text;
		body.append(textNode);
		const timeText = formatTime(notice.timestamp);
		if (timeText) {
			const timeNode = document.createElement("span");
			timeNode.className = "rail-notice-time";
			timeNode.textContent = timeText;
			body.append(timeNode);
		}
		const close = document.createElement("button");
		close.type = "button";
		close.className = "rail-notice-close";
		close.setAttribute("aria-label", "关闭提示");
		close.textContent = "×";
		close.addEventListener("click", () => removeRailNotice(notice.id));
		item.append(body, close);
		elements.railNoticeList.append(item);
	}
}

function removeRailNotice(id) {
	const index = railNotices.findIndex((item) => item.id === id);
	if (index === -1) return;
	railNotices.splice(index, 1);
	renderRailNotices();
}

function showComposerNotice(text, tone = "info") {
	if (!text) return;
	railNotices.unshift({ id: ++noticeSeq, text, tone, timestamp: Date.now() });
	if (railNotices.length > MAX_RAIL_NOTICES) railNotices.length = MAX_RAIL_NOTICES;
	renderRailNotices();
}

function clearComposerNotice() {
	if (railNotices.length === 0) return;
	railNotices.length = 0;
	renderRailNotices();
}

async function setOnlyChatEnabled(targetEnabled) {
	if (!connected || !onlyChatState.available || onlyChatSwitching) return;
	onlyChatSwitching = true;
	setOnlyChatControlsDisabled();
	try {
		const result = await api("/api/onlychat", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ enabled: Boolean(targetEnabled) }),
		});
		updateStatus(result);
		clearComposerError();
		if (result.notice?.text) {
			showComposerNotice(result.notice.text, result.notice.tone || "info");
		}
	} catch (error) {
		showComposerError(error.message);
	} finally {
		onlyChatSwitching = false;
		setOnlyChatControlsDisabled();
	}
}

function modelsOf(providerId) {
	return modelState.catalog.providers.find((provider) => provider.id === providerId)?.models || [];
}

function fillSelect(select, options, selected) {
	select.replaceChildren();
	for (const option of options) {
		const node = document.createElement("option");
		node.value = option.value;
		node.textContent = option.label;
		node.title = option.title || option.label;
		select.append(node);
	}
	if (selected) select.value = selected;
}

function renderThinkingButtons(provider = modelState.provider, id = modelState.id) {
	const supported = new Set(modelsOf(provider).find((model) => model.id === id)?.thinkingLevels || []);
	elements.thinkingLevels.replaceChildren();
	for (const level of THINKING_LEVELS) {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "thinking-level";
		button.dataset.level = level;
		button.dataset.supported = supported.has(level) ? "true" : "false";
		button.textContent = level;
		button.title = supported.has(level) ? thinkingLabels[level] || level : "当前模型不可用";
		button.classList.toggle("is-selected", provider === modelState.provider && id === modelState.id && level === modelState.thinkingLevel);
		button.classList.toggle("is-unavailable", !supported.has(level));
		elements.thinkingLevels.append(button);
	}
}

function renderModelControls(force = false) {
	const signature = JSON.stringify({
		catalog: modelState.catalog,
		provider: modelState.provider,
		id: modelState.id,
		thinkingLevel: modelState.thinkingLevel,
	});
	if (!force && signature === controlsSignature) {
		setModelControlsDisabled();
		return;
	}
	controlsSignature = signature;
	const providers = modelState.catalog.providers;
	elements.modelScope.hidden = !modelState.catalog.scoped;
	elements.modelEmpty.hidden = !catalogLoaded || providers.length > 0;
	fillSelect(
		elements.providerSelect,
		providers.map((provider) => ({ value: provider.id, label: provider.name, title: provider.id })),
		modelState.provider,
	);
	const providerId = elements.providerSelect.value || modelState.provider;
	fillSelect(
		elements.modelSelect,
		modelsOf(providerId).map((model) => ({ value: model.id, label: model.name, title: model.id })),
		modelState.id,
	);
	renderThinkingButtons();
	setModelControlsDisabled();
}

function setModelControlsDisabled() {
	const disabled = !connected || !idle || modelSwitching;
	elements.modelControls.title = !idle ? "运行结束后才能切换" : "";
	elements.modelHint.hidden = idle;
	elements.providerSelect.disabled = disabled || modelState.catalog.providers.length === 0;
	elements.modelSelect.disabled = disabled || elements.modelSelect.options.length === 0;
	for (const button of elements.thinkingLevels.querySelectorAll("button")) {
		button.disabled = disabled || button.dataset.supported !== "true";
	}
}

async function applyModel(provider, id) {
	if (!connected || !idle || modelSwitching || !provider || !id) return;
	if (provider === modelState.provider && id === modelState.id) return;
	modelSwitching = true;
	setModelControlsDisabled();
	try {
		updateStatus(await api("/api/model", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ provider, id }),
		}));
		clearComposerError();
	} catch (error) {
		showComposerError(error.message);
		renderModelControls(true);
	} finally {
		modelSwitching = false;
		setModelControlsDisabled();
	}
}

async function applyThinking(level) {
	if (!connected || !idle || modelSwitching || !level || level === modelState.thinkingLevel) return;
	modelSwitching = true;
	setModelControlsDisabled();
	try {
		updateStatus(await api("/api/thinking", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ level }),
		}));
		clearComposerError();
	} catch (error) {
		showComposerError(error.message);
		renderModelControls(true);
	} finally {
		modelSwitching = false;
		setModelControlsDisabled();
	}
}

function createTreeIcon(kind) {
	const ns = "http://www.w3.org/2000/svg";
	const svg = document.createElementNS(ns, "svg");
	svg.setAttribute("viewBox", "0 0 16 16");
	svg.setAttribute("fill", "none");
	svg.setAttribute("aria-hidden", "true");
	svg.classList.add("tree-icon");
	const path = document.createElementNS(ns, "path");
	path.setAttribute("stroke", "currentColor");
	path.setAttribute("stroke-width", "1.35");
	path.setAttribute("stroke-linecap", "round");
	path.setAttribute("stroke-linejoin", "round");
	if (kind === "dir-open") {
		path.setAttribute("d", "M1.75 4.25A1.25 1.25 0 0 1 3 3h2.9l1.35 1.5H13A1.25 1.25 0 0 1 14.25 5.75V6.5H3.6l-1.35 6H2.1A1.25 1.25 0 0 1 1.75 11.6V4.25Zm1.85 2.25h10.85l-1.15 5.15a1.1 1.1 0 0 1-1.08.85H2.45l1.15-6Z");
	} else if (kind === "dir") {
		path.setAttribute("d", "M1.75 4.25A1.25 1.25 0 0 1 3 3h2.9l1.35 1.5H13A1.25 1.25 0 0 1 14.25 5.75v5.5A1.25 1.25 0 0 1 13 12.5H3a1.25 1.25 0 0 1-1.25-1.25v-7Z");
	} else {
		path.setAttribute("d", "M4 2.25h5.2L12.5 5.5v8.25A1 1 0 0 1 11.5 14.75h-7.5a1 1 0 0 1-1-1V3.25a1 1 0 0 1 1-1Zm5 0V5.5h3.5");
	}
	svg.append(path);
	return svg;
}

function appendTreeMeta(fragment, text, depth, isError = false) {
	const meta = document.createElement("div");
	meta.className = isError ? "tree-meta is-error" : "tree-meta";
	meta.style.setProperty("--depth", String(depth));
	meta.textContent = text;
	fragment.append(meta);
}

function appendProjectTreeEntries(fragment, dirPath, depth) {
	const listing = projectTreeState.dirs.get(dirPath);
	if (!listing) return;
	for (const entry of listing.entries) {
		const ignored = Boolean(entry.ignored);
		const ignoredHint = ignored ? "（已被 .gitignore 忽略）" : "";
		if (entry.isDirectory) {
			const isOpen = projectTreeState.expanded.has(entry.path);
			const item = document.createElement("div");
			item.className = ignored ? "tree-item is-dir is-ignored" : "tree-item is-dir";
			item.setAttribute("role", "treeitem");
			item.setAttribute("aria-expanded", isOpen ? "true" : "false");

			const row = document.createElement("button");
			row.type = "button";
			row.className = isOpen ? "tree-row is-dir is-open" : "tree-row is-dir";
			row.dataset.treeDir = entry.path;
			row.style.setProperty("--depth", String(depth));
			row.title = `${entry.path}/${ignoredHint}`;

			const caret = document.createElement("span");
			caret.className = "tree-caret";
			caret.setAttribute("aria-hidden", "true");
			const name = document.createElement("span");
			name.className = "tree-name";
			name.textContent = entry.name;
			row.append(caret, createTreeIcon(isOpen ? "dir-open" : "dir"), name);

			const insertBtn = document.createElement("button");
			insertBtn.type = "button";
			insertBtn.className = "tree-insert";
			insertBtn.dataset.treeInsert = entry.path;
			insertBtn.dataset.treeIsDir = "true";
			insertBtn.textContent = "@";
			insertBtn.title = `追加 ${formatAtReference(entry.path, true)} 到输入框`;
			insertBtn.setAttribute("aria-label", `追加 ${entry.path}/ 到输入框`);

			item.append(row, insertBtn);
			fragment.append(item);

			if (isOpen) {
				if (projectTreeState.loading.has(entry.path) && !projectTreeState.dirs.has(entry.path)) {
					appendTreeMeta(fragment, "正在加载…", depth + 1);
				} else if (projectTreeState.errors.has(entry.path)) {
					appendTreeMeta(fragment, projectTreeState.errors.get(entry.path), depth + 1, true);
				} else {
					const childListing = projectTreeState.dirs.get(entry.path);
					if (childListing && childListing.entries.length === 0) {
						appendTreeMeta(fragment, "空目录", depth + 1);
					} else {
						appendProjectTreeEntries(fragment, entry.path, depth + 1);
						if (childListing?.truncated) {
							appendTreeMeta(fragment, "仅展示前 500 项", depth + 1);
						}
					}
				}
			}
		} else {
			const item = document.createElement("div");
			item.className = ignored ? "tree-item is-file is-ignored" : "tree-item is-file";
			item.setAttribute("role", "treeitem");

			const row = document.createElement("button");
			row.type = "button";
			row.className = "tree-row is-file";
			row.dataset.treeInsert = entry.path;
			row.style.setProperty("--depth", String(depth));
			row.title = `点击追加 ${formatAtReference(entry.path, false)} 到输入框${ignoredHint}`;

			const spacer = document.createElement("span");
			spacer.className = "tree-caret-spacer";
			spacer.setAttribute("aria-hidden", "true");
			const name = document.createElement("span");
			name.className = "tree-name";
			name.textContent = entry.name;
			row.append(spacer, createTreeIcon("file"), name);

			const hint = document.createElement("span");
			hint.className = "tree-insert";
			hint.setAttribute("aria-hidden", "true");
			hint.textContent = "@";

			item.append(row, hint);
			fragment.append(item);
		}
	}
}

function renderProjectTree() {
	if (!elements.projectTree || !elements.projectTreeEmpty) return;
	const rootLabel = projectTreeState.rootName || (projectTreeState.cwd ? projectTreeState.cwd.split(/[\\/]/).filter(Boolean).pop() || projectTreeState.cwd : "");
	if (elements.projectTreeRoot) {
		elements.projectTreeRoot.textContent = rootLabel;
		elements.projectTreeRoot.title = projectTreeState.cwd || "";
	}
	if (elements.projectTreeRefresh) {
		elements.projectTreeRefresh.disabled = !connected || projectTreeState.loading.has("");
	}

	const rootListing = projectTreeState.dirs.get("");
	if (!rootListing) {
		elements.projectTree.replaceChildren();
		elements.projectTreeEmpty.hidden = false;
		if (projectTreeState.errors.has("")) {
			elements.projectTreeEmpty.textContent = `加载失败：${projectTreeState.errors.get("")}`;
		} else if (projectTreeState.loading.has("")) {
			elements.projectTreeEmpty.textContent = "正在加载项目目录…";
		} else if (!connected) {
			elements.projectTreeEmpty.textContent = "连接后加载项目目录…";
		} else {
			elements.projectTreeEmpty.textContent = "暂无项目目录信息";
		}
		return;
	}

	if (rootListing.entries.length === 0) {
		elements.projectTree.replaceChildren();
		elements.projectTreeEmpty.hidden = false;
		elements.projectTreeEmpty.textContent = "当前目录为空";
		return;
	}

	elements.projectTreeEmpty.hidden = true;
	const fragment = document.createDocumentFragment();
	appendProjectTreeEntries(fragment, "", 0);
	if (rootListing.truncated) {
		appendTreeMeta(fragment, "仅展示前 500 项", 0);
	}
	elements.projectTree.replaceChildren(fragment);
}

async function fetchProjectDirectory(dirPath = "", options = {}) {
	if (!connected) return;
	if (!options.force && projectTreeState.dirs.has(dirPath)) return;
	if (!options.force && projectTreeState.loading.has(dirPath)) return;
	const gen = options.generation ?? projectTreeState.generation;
	projectTreeState.loading.add(dirPath);
	projectTreeState.errors.delete(dirPath);
	renderProjectTree();
	try {
		const query = dirPath ? `?path=${encodeURIComponent(dirPath)}` : "";
		const listing = await api(`/api/files${query}`);
		if (gen !== projectTreeState.generation) return;
		if (typeof listing?.rootName === "string" && listing.rootName) {
			projectTreeState.rootName = listing.rootName;
		}
		projectTreeState.dirs.set(dirPath, {
			entries: Array.isArray(listing?.entries) ? listing.entries : [],
			truncated: Boolean(listing?.truncated),
		});
	} catch (error) {
		if (gen !== projectTreeState.generation) return;
		if (options.pruneMissing && dirPath) {
			projectTreeState.expanded.delete(dirPath);
		} else {
			projectTreeState.errors.set(dirPath, error?.message || "读取目录失败");
		}
	} finally {
		if (gen === projectTreeState.generation) {
			projectTreeState.loading.delete(dirPath);
			renderProjectTree();
		}
	}
}

function syncProjectTreeForCwd(nextCwd) {
	if (nextCwd !== projectTreeState.cwd) {
		projectTreeState.cwd = nextCwd;
		projectTreeState.rootName = "";
		projectTreeState.generation += 1;
		projectTreeState.dirs.clear();
		projectTreeState.expanded.clear();
		projectTreeState.loading.clear();
		projectTreeState.errors.clear();
		renderProjectTree();
		if (connected && nextCwd) {
			void fetchProjectDirectory("", { force: true, generation: projectTreeState.generation });
		}
		return;
	}
	if (connected && nextCwd && !projectTreeState.dirs.has("") && !projectTreeState.loading.has("")) {
		void fetchProjectDirectory("", { generation: projectTreeState.generation });
	}
}

async function refreshProjectTree() {
	if (!connected) return;
	const expandedPaths = [...projectTreeState.expanded];
	const gen = ++projectTreeState.generation;
	projectTreeState.dirs.clear();
	projectTreeState.loading.clear();
	projectTreeState.errors.clear();
	renderProjectTree();
	await fetchProjectDirectory("", { force: true, generation: gen });
	if (gen !== projectTreeState.generation) return;
	if (expandedPaths.length > 0) {
		await Promise.all(
			expandedPaths.map((dirPath) => fetchProjectDirectory(dirPath, { force: true, generation: gen, pruneMissing: true })),
		);
	}
}

function formatAtReference(relativePath, isDirectory) {
	const normalized = relativePath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
	const withSlash = isDirectory ? `${normalized}/` : normalized;
	const needsQuotes = AT_SEPARATOR_REGEX.test(withSlash) || /["']/.test(withSlash);
	return needsQuotes ? `@"${withSlash}"` : `@${withSlash}`;
}

function flashTreeInsertBadge(itemEl) {
	const badge = itemEl?.querySelector(".tree-insert");
	if (!badge) return;
	if (badge._addedTimer) {
		clearTimeout(badge._addedTimer);
		badge._addedTimer = 0;
	}
	badge.textContent = "✓";
	badge.classList.add("is-added");
	badge._addedTimer = setTimeout(() => {
		badge.textContent = "@";
		badge.classList.remove("is-added");
		badge._addedTimer = 0;
	}, 750);
}

function insertProjectTreeReference(relativePath, isDirectory, itemEl) {
	if (!relativePath) return;
	const ref = formatAtReference(relativePath, isDirectory);
	insertTextAtCursor(ref, { padSpaces: true, trailingSpace: true, suppressAutocomplete: true });
	flashTreeInsertBadge(itemEl);
}

function toggleProjectDirectory(dirPath) {
	if (!dirPath) return;
	if (projectTreeState.expanded.has(dirPath)) {
		projectTreeState.expanded.delete(dirPath);
		renderProjectTree();
		return;
	}
	projectTreeState.expanded.add(dirPath);
	if (projectTreeState.dirs.has(dirPath)) {
		renderProjectTree();
	} else {
		void fetchProjectDirectory(dirPath);
	}
}

function showComposerError(error) {
	elements.securityNote.hidden = false;
	elements.securityNote.classList.add("is-error");
	elements.securityNote.textContent = error;
	elements.securityNote.style.color = "var(--red)";
}

function clearComposerError() {
	elements.securityNote.classList.remove("is-error");
	elements.securityNote.textContent = "仅绑定本机 · 当前链接已鉴权";
	elements.securityNote.style.color = "";
}

async function api(path, options = {}) {
	const response = await fetch(path, {
		...options,
		headers: { ...options.headers, Authorization: `Bearer ${token}` },
	});
	const body = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
	return body;
}

function insertTextAtCursor(text, options = {}) {
	if (!text) return;
	const input = elements.input;
	const value = input.value;
	const start = input.selectionStart ?? value.length;
	const end = input.selectionEnd ?? value.length;
	let insertion = text;
	let advancePastSpace = 0;
	if (options.padSpaces) {
		const charBefore = start > 0 ? value[start - 1] : "";
		const charAfter = end < value.length ? value[end] : "";
		const leading = charBefore && !/\s/.test(charBefore) ? " " : "";
		const trailing = (charAfter && !/\s/.test(charAfter)) || (options.trailingSpace && !charAfter) ? " " : "";
		if (options.trailingSpace && !trailing && (charAfter === " " || charAfter === "\t")) {
			advancePastSpace = 1;
		}
		insertion = `${leading}${text}${trailing}`;
	}
	const next = `${value.slice(0, start)}${insertion}${value.slice(end)}`;
	if (next.length > input.maxLength) {
		showComposerNotice("粘贴内容超出输入框长度限制", "warning");
		return;
	}
	const caret = start + insertion.length + advancePastSpace;
	input.value = next;
	input.focus();
	input.setSelectionRange(caret, caret);
	clearComposerError();
	if (options.suppressAutocomplete) {
		closeSlashMenu();
	} else {
		updateSlashMenu();
	}
	updateComposer();
}

function extractImageFiles(dataTransfer) {
	if (!dataTransfer) return [];
	const files = [];
	if (dataTransfer.items) {
		for (const item of dataTransfer.items) {
			if (item.kind === "file" && item.type && item.type.toLowerCase().startsWith("image/")) {
				const file = item.getAsFile();
				if (file) files.push(file);
			}
		}
	}
	if (files.length === 0 && dataTransfer.files) {
		for (const file of dataTransfer.files) {
			if (file.type && file.type.toLowerCase().startsWith("image/")) {
				files.push(file);
			}
		}
	}
	return files;
}

function isFilenameOnlyPlainText(plainText, files) {
	const lines = plainText
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	if (lines.length === 0 || files.length === 0) return false;
	const names = new Set(files.map((file) => (file.name || "").trim()).filter(Boolean));
	if (names.size === 0) return false;
	return lines.every((line) => names.has(line));
}

async function normalizeImageBlobForUpload(file) {
	const mime = (file.type || "").split(";")[0].trim().toLowerCase();
	if (UPLOADABLE_IMAGE_MIMES.has(mime)) return file;
	if (typeof createImageBitmap !== "function") return file;
	const bitmap = await createImageBitmap(file);
	try {
		const canvas = document.createElement("canvas");
		canvas.width = bitmap.width;
		canvas.height = bitmap.height;
		const ctx = canvas.getContext("2d");
		if (!ctx) return file;
		ctx.drawImage(bitmap, 0, 0);
		const converted = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
		return converted || file;
	} finally {
		bitmap.close();
	}
}

async function uploadClipboardImage(file) {
	const blob = await normalizeImageBlobForUpload(file);
	const result = await api("/api/clipboard-image", {
		method: "POST",
		headers: { "Content-Type": blob.type || "application/octet-stream" },
		body: blob,
	});
	return result.path;
}

async function requestNativeClipboardPaste(options = {}) {
	return api("/api/clipboard-paste", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ preferFilePathsOnly: Boolean(options.preferFilePathsOnly) }),
	});
}

async function pasteImagesFromFiles(files, options = {}) {
	if (!connected) {
		showComposerNotice("当前未连接到 pi，无法粘贴图片", "warning");
		return;
	}
	if (clipboardPasting) return;
	clipboardPasting = true;
	try {
		if (options.tryNativeFilePaths) {
			const nativeResult = await requestNativeClipboardPaste({ preferFilePathsOnly: true }).catch(() => null);
			if (nativeResult?.kind === "paths" && nativeResult.text) {
				insertTextAtCursor(nativeResult.text, { padSpaces: true });
				return;
			}
		}
		const savedPaths = [];
		for (const file of files) {
			const savedPath = await uploadClipboardImage(file);
			if (savedPath) savedPaths.push(savedPath);
		}
		if (savedPaths.length > 0) {
			insertTextAtCursor(savedPaths.join("\n"), { padSpaces: true });
		}
	} catch (error) {
		showComposerNotice(`粘贴图片失败：${error.message}`, "error");
	} finally {
		clipboardPasting = false;
	}
}

async function pasteFromNativeClipboard(options = {}) {
	if (!connected) {
		showComposerNotice("当前未连接到 pi，无法读取剪贴板", "warning");
		return;
	}
	if (clipboardPasting) return;
	clipboardPasting = true;
	try {
		const result = await requestNativeClipboardPaste();
		if ((result.kind === "paths" || result.kind === "image") && result.text) {
			insertTextAtCursor(result.text, { padSpaces: true });
			return;
		}
		if (result.kind === "text" && result.text) {
			insertTextAtCursor(result.text);
			return;
		}
		if (result.kind === "unavailable" && options.notifyUnavailable) {
			showComposerNotice("当前环境不支持 Ctrl+V 直接读取本机剪贴板，请使用 Cmd+V 粘贴", "warning");
		}
	} catch (error) {
		showComposerNotice(`读取剪贴板失败：${error.message}`, "error");
	} finally {
		clipboardPasting = false;
	}
}

async function sendMessage() {
	const text = elements.input.value.trim();
	if (!text || !connected) return;
	elements.send.disabled = true;
	try {
		const result = await api("/api/messages", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ text, delivery: idle ? undefined : deliveryMode }),
		});
		elements.input.value = "";
		closeSlashMenu();
		clearComposerError();
		if (result?.status) updateStatus(result.status);
		if (result?.notice?.text) {
			showComposerNotice(result.notice.text, result.notice.tone || "info");
		}
		if (result?.delivery !== "command") shouldAutoScroll = true;
	} catch (error) {
		showComposerError(error.message);
	}
	updateComposer();
	elements.input.focus();
}

function scrollToBottom() {
	elements.conversation.scrollTop = elements.conversation.scrollHeight;
}

function resetTranscript() {
	if (renderFrame) {
		cancelAnimationFrame(renderFrame);
		renderFrame = 0;
	}
	pendingRenderKeys.clear();
	activeMessageKeys.clear();
	messages.clear();
	messageElements.clear();
	elements.messageList.replaceChildren();
	elements.toolList.replaceChildren();
}

function handleEvent(eventName, data) {
	if (eventName === "ready") {
		hydrating = true;
		shouldAutoScroll = true;
		resetTranscript();
		if (Array.isArray(data.commands)) {
			slashCommands = data.commands;
		}
		for (const item of data.messages || []) upsertMessage(item.message, true, { entryId: item.id });
		hydrating = false;
		updateStatus(data);
		updateChrome();
		if (document.activeElement === elements.input) updateSlashMenu();
		scrollToBottom();
	} else if (eventName === "message_start" || eventName === "message_update" || eventName === "message_end") {
		if (data.message.role === "toolResult" && eventName === "message_start") return;
		const phase = eventName === "message_start" ? "start" : eventName === "message_update" ? "update" : "end";
		upsertMessage(data.message, eventName === "message_end", { phase });
	} else if (eventName === "tool_execution_start") {
		updateTool(data, "start");
	} else if (eventName === "tool_execution_update") {
		updateTool(data, "update");
	} else if (eventName === "tool_execution_end") {
		updateTool(data, "end");
	} else if (eventName === "status") {
		updateStatus(data);
	} else if (eventName === "usage") {
		updateUsage(data);
	}
}

function parseFrame(frame) {
	let eventName = "message";
	const dataLines = [];
	for (const line of frame.split("\n")) {
		if (line.startsWith("event:")) eventName = line.slice(6).trim();
		else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
	}
	if (!dataLines.length) return;
	try {
		handleEvent(eventName, JSON.parse(dataLines.join("\n")));
	} catch (error) {
		console.error("Failed to handle pi-pane event", error);
	}
}

async function connect() {
	const ownGeneration = ++generation;
	streamController?.abort();
	if (!token) {
		elements.authOverlay.hidden = false;
		setConnection("disconnected", "需要令牌");
		return;
	}
	elements.authOverlay.hidden = true;

	while (ownGeneration === generation) {
		streamController = new AbortController();
		try {
			setConnection("", "连接中");
			const response = await fetch("/api/events", {
				headers: { Authorization: `Bearer ${token}` },
				signal: streamController.signal,
			});
			if (response.status === 401) {
				setConnection("disconnected", "未授权");
				elements.authDescription.textContent = "令牌缺失或无效。粘贴终端里打印的令牌。";
				elements.authOverlay.hidden = false;
				connected = false;
				updateComposer();
				return;
			}
			if (!response.ok || !response.body) throw new Error(`Event stream failed (${response.status})`);
			connected = true;
			setConnection("connected", "已连接");
			updateComposer();

			const reader = response.body.getReader();
			const decoder = new TextDecoder();
			let buffer = "";
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				buffer += decoder.decode(value, { stream: true });
				buffer = buffer.replaceAll("\r\n", "\n");
				let boundary;
				while ((boundary = buffer.indexOf("\n\n")) !== -1) {
					parseFrame(buffer.slice(0, boundary));
					buffer = buffer.slice(boundary + 2);
				}
			}
			throw new Error("Event stream closed");
		} catch (error) {
			if (ownGeneration !== generation) return;
			connected = false;
			setConnection("disconnected", "重新连接");
			if (autocompleteMode === "file") closeSlashMenu();
			updateComposer();
			await new Promise((resolve) => setTimeout(resolve, 1200));
		}
	}
}

function getSlashContext() {
	const value = elements.input.value;
	if (!value.startsWith("/")) return null;
	const start = elements.input.selectionStart ?? value.length;
	const end = elements.input.selectionEnd ?? value.length;
	if (start !== end || start < 1) return null;
	const beforeCaret = value.slice(0, start);
	if (onlyChatState.available && /^\/onlychat\s+\S*$/i.test(beforeCaret) && !beforeCaret.includes("\n")) {
		const argMatch = beforeCaret.match(/^(\/onlychat\s+)(\S*)$/i);
		if (argMatch) {
			const argStart = argMatch[1].length;
			const restAfterArg = value.slice(argStart);
			const nextWs = restAfterArg.search(/\s/);
			const argEnd = nextWs === -1 ? value.length : argStart + nextWs;
			return {
				mode: "onlychat-arg",
				query: argMatch[2],
				token: value.slice(0, argEnd),
				replaceStart: argStart,
				commandEnd: argEnd,
			};
		}
	}
	if (/\s/.test(beforeCaret)) return null;
	const tokenEnd = value.search(/\s/);
	const commandEnd = tokenEnd === -1 ? value.length : tokenEnd;
	return {
		mode: "command",
		query: beforeCaret.slice(1),
		token: value.slice(0, commandEnd),
		replaceStart: 0,
		commandEnd,
	};
}

function fuzzyMatch(text, query) {
	let qi = 0;
	for (let i = 0; i < text.length && qi < query.length; i += 1) {
		if (text[i] === query[qi]) qi += 1;
	}
	return qi === query.length;
}

function matchSlashCommands(query, list = slashCommands) {
	const normalized = query.toLowerCase();
	if (!normalized) return list.slice();
	const scored = [];
	for (const cmd of list) {
		const name = cmd.name.toLowerCase();
		const desc = (cmd.description || "").toLowerCase();
		let rank = 99;
		if (name === normalized) rank = 0;
		else if (name.startsWith(normalized)) rank = 1;
		else if (name.includes(normalized)) rank = 2;
		else if (fuzzyMatch(name, normalized)) rank = 3;
		else if (desc.includes(normalized)) rank = 4;
		else continue;
		scored.push({ cmd, rank });
	}
	scored.sort((a, b) => a.rank - b.rank || a.cmd.name.localeCompare(b.cmd.name));
	return scored.map((item) => item.cmd);
}

function findLastAtDelimiter(text) {
	let lastDelimiter = -1;
	let index = 0;
	for (const ch of text) {
		index += ch.length;
		if (AT_PATH_DELIMITERS.has(ch) || AT_SEPARATOR_REGEX.test(ch)) {
			lastDelimiter = index - 1;
		}
	}
	return lastDelimiter;
}

function stripLeadingAtWrappers(token) {
	let result = token;
	while (result.length > 0) {
		const closer = AT_PATH_WRAPPERS[result[0]];
		if (!closer || result.includes(closer, 1)) break;
		result = result.slice(1);
	}
	return result;
}

function isAtTokenStart(text, index) {
	let start = index;
	while (start > 0 && AT_PATH_WRAPPERS[text[start - 1]]) {
		start -= 1;
	}
	return AT_PATH_DELIMITERS.has(text[start - 1] ?? "") || AT_BOUNDARY_END_REGEX.test(text.slice(0, start));
}

function extractAtPrefixFromLine(textBeforeCursor) {
	let inQuotes = false;
	let quoteStart = -1;
	for (let i = 0; i < textBeforeCursor.length; i += 1) {
		if (textBeforeCursor[i] === '"') {
			inQuotes = !inQuotes;
			if (inQuotes) quoteStart = i;
		}
	}
	if (inQuotes && quoteStart > 0 && textBeforeCursor[quoteStart - 1] === "@") {
		if (isAtTokenStart(textBeforeCursor, quoteStart - 1)) {
			return textBeforeCursor.slice(quoteStart - 1);
		}
	}
	const lastDelimiterIndex = findLastAtDelimiter(textBeforeCursor);
	const rawToken = lastDelimiterIndex === -1 ? textBeforeCursor : textBeforeCursor.slice(lastDelimiterIndex + 1);
	const token = stripLeadingAtWrappers(rawToken);
	return token.startsWith("@") ? token : null;
}

function getAtContext() {
	const value = elements.input.value;
	const start = elements.input.selectionStart ?? value.length;
	const end = elements.input.selectionEnd ?? value.length;
	if (start !== end || start < 1) return null;
	const lineStart = value.lastIndexOf("\n", start - 1) + 1;
	const lineEndRaw = value.indexOf("\n", start);
	const lineEnd = lineEndRaw === -1 ? value.length : lineEndRaw;
	const line = value.slice(lineStart, lineEnd);
	const cursorCol = start - lineStart;
	const prefix = extractAtPrefixFromLine(line.slice(0, cursorCol));
	if (!prefix) return null;
	const prefixStart = lineStart + cursorCol - prefix.length;
	return {
		mode: "file",
		line,
		cursorCol,
		lineStart,
		prefix,
		token: `file:${prefixStart}:${prefix}`,
	};
}

function cancelPendingFileSuggestions() {
	if (fileSuggestTimer) {
		clearTimeout(fileSuggestTimer);
		fileSuggestTimer = 0;
	}
	if (fileSuggestController) {
		fileSuggestController.abort();
		fileSuggestController = null;
	}
	fileSuggestSeq += 1;
}

function closeSlashMenu(options = {}) {
	if (options.cancelPending !== false) {
		cancelPendingFileSuggestions();
	}
	slashOpen = false;
	autocompleteMode = null;
	activeFilePrefix = "";
	slashMatches = [];
	slashActiveIndex = 0;
	elements.slashMenu.hidden = true;
	elements.input.setAttribute("aria-expanded", "false");
	elements.input.removeAttribute("aria-activedescendant");
}

function setSlashActive(index, scroll = true) {
	if (!slashMatches.length) return;
	slashActiveIndex = (index + slashMatches.length) % slashMatches.length;
	const items = elements.slashMenuList.children;
	for (let i = 0; i < items.length; i += 1) {
		const active = i === slashActiveIndex;
		items[i].classList.toggle("is-active", active);
		items[i].setAttribute("aria-selected", active ? "true" : "false");
	}
	const activeItem = items[slashActiveIndex];
	if (activeItem) {
		elements.input.setAttribute("aria-activedescendant", activeItem.id);
		if (scroll) activeItem.scrollIntoView({ block: "nearest" });
	}
}

function renderSlashMenu(prefix = "/") {
	if (elements.slashMenuTitle) {
		elements.slashMenuTitle.textContent = "斜杠命令";
	}
	elements.slashMenuList.replaceChildren();
	for (let i = 0; i < slashMatches.length; i += 1) {
		const cmd = slashMatches[i];
		const button = document.createElement("button");
		button.type = "button";
		button.className = "slash-item";
		button.id = `slash-item-${i}`;
		button.setAttribute("role", "option");
		button.dataset.index = String(i);

		const name = document.createElement("span");
		name.className = "slash-name";
		name.textContent = `${prefix}${cmd.name}`;
		button.append(name);

		if (cmd.description) {
			const desc = document.createElement("span");
			desc.className = "slash-desc";
			desc.textContent = cmd.description;
			desc.title = cmd.description;
			button.append(desc);
		}

		const sourceLabel = slashSourceLabels[cmd.source] || cmd.source;
		if (sourceLabel) {
			const source = document.createElement("span");
			source.className = "slash-source";
			source.textContent = sourceLabel;
			button.append(source);
		}

		elements.slashMenuList.append(button);
	}
	slashOpen = true;
	elements.slashMenu.hidden = false;
	elements.input.setAttribute("aria-expanded", "true");
	setSlashActive(slashActiveIndex);
}

function renderFileMenu() {
	if (elements.slashMenuTitle) {
		elements.slashMenuTitle.textContent = "工作目录文件";
	}
	elements.slashMenuList.replaceChildren();
	for (let i = 0; i < slashMatches.length; i += 1) {
		const item = slashMatches[i];
		const isDirectory = Boolean(item.isDirectory || item.label?.endsWith("/"));
		const button = document.createElement("button");
		button.type = "button";
		button.className = isDirectory ? "slash-item is-directory" : "slash-item";
		button.id = `slash-item-${i}`;
		button.setAttribute("role", "option");
		button.dataset.index = String(i);

		const name = document.createElement("span");
		name.className = "slash-name";
		name.textContent = item.label || item.value;
		button.append(name);

		const plainLabel = (item.label || "").replace(/\/$/, "");
		if (item.description && item.description !== plainLabel) {
			const desc = document.createElement("span");
			desc.className = "slash-desc";
			desc.textContent = item.description;
			desc.title = item.description;
			button.append(desc);
		}

		const source = document.createElement("span");
		source.className = "slash-source";
		source.textContent = isDirectory ? "目录" : "文件";
		button.append(source);

		elements.slashMenuList.append(button);
	}
	slashOpen = true;
	elements.slashMenu.hidden = false;
	elements.input.setAttribute("aria-expanded", "true");
	setSlashActive(slashActiveIndex);
}

function scheduleFileSuggestions(atCtx, options = {}) {
	cancelPendingFileSuggestions();
	if (autocompleteMode && autocompleteMode !== "file") {
		closeSlashMenu({ cancelPending: false });
	}
	const seq = fileSuggestSeq;
	const immediate =
		Boolean(options.immediate) ||
		atCtx.prefix === "@" ||
		atCtx.prefix === '@"' ||
		atCtx.prefix.endsWith("/");
	const run = async () => {
		fileSuggestTimer = 0;
		const controller = new AbortController();
		fileSuggestController = controller;
		try {
			const result = await api("/api/autocomplete", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ line: atCtx.line, cursorCol: atCtx.cursorCol }),
				signal: controller.signal,
			});
			if (seq !== fileSuggestSeq || document.activeElement !== elements.input) return;
			const currentAt = getAtContext();
			if (!currentAt || currentAt.line !== atCtx.line || currentAt.cursorCol !== atCtx.cursorCol) return;
			if (slashDismissedToken !== null && slashDismissedToken === currentAt.token) return;
			const items = Array.isArray(result?.items) ? result.items : [];
			const prefix = typeof result?.prefix === "string" ? result.prefix : "";
			if (!prefix || items.length === 0) {
				closeSlashMenu({ cancelPending: false });
				return;
			}
			const previousValue = autocompleteMode === "file" ? slashMatches[slashActiveIndex]?.value : null;
			autocompleteMode = "file";
			activeFilePrefix = prefix;
			slashMatches = items;
			const preservedIndex = previousValue ? items.findIndex((item) => item.value === previousValue) : -1;
			slashActiveIndex = preservedIndex >= 0 ? preservedIndex : 0;
			renderFileMenu();
		} catch (error) {
			if (error?.name === "AbortError") return;
			if (seq === fileSuggestSeq && autocompleteMode === "file") {
				closeSlashMenu({ cancelPending: false });
			}
		} finally {
			if (fileSuggestController === controller) {
				fileSuggestController = null;
			}
		}
	};
	if (immediate) {
		void run();
	} else {
		fileSuggestTimer = setTimeout(() => void run(), FILE_SUGGEST_DEBOUNCE_MS);
	}
}

function updateSlashMenu(options = {}) {
	const ctx = getSlashContext();
	const sourceList = ctx?.mode === "onlychat-arg" ? ONLYCHAT_ARG_COMPLETIONS : slashCommands;
	if (ctx && sourceList.length) {
		cancelPendingFileSuggestions();
		if (slashDismissedToken !== null && slashDismissedToken === ctx.token) {
			closeSlashMenu();
			return;
		}
		slashDismissedToken = null;
		const previousName = autocompleteMode === ctx.mode ? slashMatches[slashActiveIndex]?.name : null;
		const nextMatches = matchSlashCommands(ctx.query, sourceList);
		if (!nextMatches.length) {
			closeSlashMenu();
			return;
		}
		autocompleteMode = ctx.mode;
		activeFilePrefix = "";
		slashMatches = nextMatches;
		const preservedIndex = previousName ? nextMatches.findIndex((item) => item.name === previousName) : -1;
		slashActiveIndex = preservedIndex >= 0 ? preservedIndex : 0;
		renderSlashMenu(ctx.mode === "onlychat-arg" ? "/onlychat " : "/");
		return;
	}

	const atCtx = connected ? getAtContext() : null;
	if (!atCtx) {
		if (!ctx) slashDismissedToken = null;
		closeSlashMenu();
		return;
	}
	if (slashDismissedToken !== null && slashDismissedToken === atCtx.token) {
		closeSlashMenu();
		return;
	}
	slashDismissedToken = null;
	scheduleFileSuggestions(atCtx, options);
}

function applyFileCompletion(index = slashActiveIndex) {
	const item = slashMatches[index];
	const atCtx = getAtContext();
	if (!item || !atCtx) return false;
	const current = elements.input.value;
	const cursorPos = atCtx.lineStart + atCtx.cursorCol;
	let prefix = activeFilePrefix || atCtx.prefix;
	let replaceStart = cursorPos - prefix.length;
	if (replaceStart < atCtx.lineStart || current.slice(replaceStart, cursorPos) !== prefix) {
		prefix = atCtx.prefix;
		replaceStart = cursorPos - prefix.length;
	}
	if (replaceStart < atCtx.lineStart) return false;

	const before = current.slice(0, replaceStart);
	const afterCursor = current.slice(cursorPos);
	const isQuotedPrefix = prefix.startsWith('@"');
	const hasTrailingQuote = item.value.endsWith('"');
	const adjustedAfter = isQuotedPrefix && hasTrailingQuote && afterCursor.startsWith('"') ? afterCursor.slice(1) : afterCursor;
	const isDirectory = Boolean(item.isDirectory || item.label?.endsWith("/"));
	const hasFollowingSpace = !isDirectory && (adjustedAfter.startsWith(" ") || adjustedAfter.startsWith("\t"));
	const suffix = isDirectory || hasFollowingSpace ? "" : " ";
	const next = `${before}${item.value}${suffix}${adjustedAfter}`;
	if (next.length > elements.input.maxLength) return false;

	const cursorOffset = isDirectory && hasTrailingQuote ? item.value.length - 1 : item.value.length;
	const caret = before.length + cursorOffset + (isDirectory ? 0 : 1);
	elements.input.value = next;
	elements.input.focus();
	elements.input.setSelectionRange(caret, caret);
	slashDismissedToken = null;
	closeSlashMenu();
	updateComposer();
	if (isDirectory) {
		updateSlashMenu({ immediate: true });
	}
	return true;
}

function applySlashCommand(index = slashActiveIndex) {
	if (autocompleteMode === "file") {
		return applyFileCompletion(index);
	}
	const command = slashMatches[index];
	const ctx = getSlashContext();
	if (!command || !ctx) return false;
	const current = elements.input.value;
	const prefix = current.slice(0, ctx.replaceStart);
	const suffix = current.slice(ctx.commandEnd);
	const isArg = ctx.mode === "onlychat-arg";
	const hasLeadingSpace = suffix.startsWith(" ") || suffix.startsWith("\t");
	const inserted = isArg ? command.name : `/${command.name}${hasLeadingSpace ? "" : " "}`;
	const next = `${prefix}${inserted}${suffix}`;
	if (next.length > elements.input.maxLength) return false;
	const caret = prefix.length + inserted.length + (!isArg && hasLeadingSpace ? 1 : 0);
	elements.input.value = next;
	elements.input.focus();
	elements.input.setSelectionRange(caret, caret);
	slashDismissedToken = !isArg && command.name === "onlychat" ? next : isArg ? next : null;
	closeSlashMenu();
	updateComposer();
	return true;
}

elements.input.addEventListener("input", (event) => {
	clearComposerError();
	if (!event.isComposing) updateSlashMenu();
	updateComposer();
});
elements.input.addEventListener("compositionend", () => {
	updateSlashMenu();
	updateComposer();
});
elements.input.addEventListener("click", () => updateSlashMenu());
elements.input.addEventListener("keyup", (event) => {
	if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
		updateSlashMenu();
	}
});
elements.input.addEventListener("blur", () => closeSlashMenu());
elements.input.addEventListener("keydown", (event) => {
	if (!event.isComposing && slashOpen && slashMatches.length > 0) {
		if (event.key === "ArrowDown") {
			event.preventDefault();
			setSlashActive(slashActiveIndex + 1);
			return;
		}
		if (event.key === "ArrowUp") {
			event.preventDefault();
			setSlashActive(slashActiveIndex - 1);
			return;
		}
		if (event.key === "Tab") {
			event.preventDefault();
			applySlashCommand();
			return;
		}
		if (event.key === "Enter" && !event.shiftKey) {
			event.preventDefault();
			applySlashCommand();
			return;
		}
		if (event.key === "Escape") {
			event.preventDefault();
			slashDismissedToken = autocompleteMode === "file" ? getAtContext()?.token ?? null : getSlashContext()?.token ?? null;
			closeSlashMenu();
			return;
		}
	}
	if (IS_MAC && event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !event.isComposing && event.key.toLowerCase() === "v") {
		event.preventDefault();
		void pasteFromNativeClipboard({ notifyUnavailable: true });
		return;
	}
	if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
		event.preventDefault();
		void sendMessage();
	}
});
elements.input.addEventListener("paste", (event) => {
	const clipboardData = event.clipboardData;
	if (!clipboardData) return;
	const plainText = clipboardData.getData("text/plain") || "";
	const uriList = clipboardData.getData("text/uri-list") || "";
	const imageFiles = extractImageFiles(clipboardData);
	if (imageFiles.length > 0 && (!plainText.trim() || isFilenameOnlyPlainText(plainText, imageFiles))) {
		event.preventDefault();
		void pasteImagesFromFiles(imageFiles, { tryNativeFilePaths: true });
		return;
	}
	if (imageFiles.length === 0 && !plainText && !uriList) {
		event.preventDefault();
		void pasteFromNativeClipboard({ notifyUnavailable: false });
	}
});
elements.composer.addEventListener("dragover", (event) => {
	const types = event.dataTransfer?.types;
	if (!types || !Array.from(types).includes("Files")) return;
	event.preventDefault();
	elements.composer.classList.add("is-dragover");
});
elements.composer.addEventListener("dragleave", (event) => {
	if (event.relatedTarget && elements.composer.contains(event.relatedTarget)) return;
	elements.composer.classList.remove("is-dragover");
});
elements.composer.addEventListener("drop", (event) => {
	elements.composer.classList.remove("is-dragover");
	const imageFiles = extractImageFiles(event.dataTransfer);
	if (imageFiles.length === 0) return;
	event.preventDefault();
	void pasteImagesFromFiles(imageFiles, { tryNativeFilePaths: false });
});
elements.slashMenuList.addEventListener("mousemove", (event) => {
	const button = event.target.closest("button.slash-item");
	if (!button) return;
	const index = Number(button.dataset.index);
	if (Number.isInteger(index) && index !== slashActiveIndex) setSlashActive(index, false);
});
elements.slashMenuList.addEventListener("mousedown", (event) => {
	const button = event.target.closest("button.slash-item");
	if (!button) return;
	event.preventDefault();
	const index = Number(button.dataset.index);
	if (Number.isInteger(index)) applySlashCommand(index);
});
elements.send.addEventListener("click", () => void sendMessage());
elements.stop.addEventListener("click", async () => {
	elements.stop.disabled = true;
	try {
		await api("/api/abort", { method: "POST" });
	} catch (error) {
		showComposerError(error.message);
	} finally {
		elements.stop.disabled = false;
	}
});
elements.refresh.addEventListener("click", async () => {
	elements.refresh.disabled = true;
	try {
		handleEvent("ready", await api("/api/state"));
		clearComposerError();
	} catch (error) {
		showComposerError(error.message);
	} finally {
		elements.refresh.disabled = !connected;
	}
});
elements.delivery.addEventListener("click", (event) => {
	const button = event.target.closest("button.delivery-option");
	if (!button || !elements.delivery.contains(button)) return;
	setDeliveryMode(button.dataset.delivery);
	elements.input.focus();
});
elements.onlychatToggle.addEventListener("click", () => void setOnlyChatEnabled(!onlyChatState.enabled));
elements.onlychatChip.addEventListener("click", () => void setOnlyChatEnabled(false));
elements.railNoticesClear.addEventListener("click", () => clearComposerNotice());
elements.projectTree?.addEventListener("click", (event) => {
	const insertTarget = event.target.closest("[data-tree-insert]");
	if (insertTarget && elements.projectTree.contains(insertTarget)) {
		insertProjectTreeReference(
			insertTarget.dataset.treeInsert,
			insertTarget.dataset.treeIsDir === "true",
			insertTarget.closest(".tree-item"),
		);
		return;
	}
	const dirButton = event.target.closest("button[data-tree-dir]");
	if (!dirButton || !elements.projectTree.contains(dirButton)) return;
	toggleProjectDirectory(dirButton.dataset.treeDir);
});
elements.projectTreeRefresh?.addEventListener("click", () => void refreshProjectTree());
elements.providerSelect.addEventListener("change", () => {
	const provider = elements.providerSelect.value;
	const models = modelsOf(provider);
	const nextId = models.some((model) => model.id === modelState.id) ? modelState.id : models[0]?.id || "";
	fillSelect(
		elements.modelSelect,
		models.map((model) => ({ value: model.id, label: model.name, title: model.id })),
		nextId,
	);
	renderThinkingButtons(provider, nextId);
	setModelControlsDisabled();
	if (nextId) void applyModel(provider, nextId);
});
elements.modelSelect.addEventListener("change", () => {
	renderThinkingButtons(elements.providerSelect.value, elements.modelSelect.value);
	setModelControlsDisabled();
	void applyModel(elements.providerSelect.value, elements.modelSelect.value);
});
elements.thinkingLevels.addEventListener("click", (event) => {
	const button = event.target.closest("[data-level]");
	if (!button || button.disabled) return;
	void applyThinking(button.dataset.level);
});
elements.conversation.addEventListener("scroll", () => {
	const distance = elements.conversation.scrollHeight - elements.conversation.scrollTop - elements.conversation.clientHeight;
	shouldAutoScroll = distance < 100;
});
document.addEventListener("click", (event) => {
	const button = event.target.closest("[data-copy]");
	if (!button || button.disabled) return;
	const value = sessionCopy[button.dataset.copy];
	if (value) void copyText(value, button);
});
elements.authForm.addEventListener("submit", (event) => {
	event.preventDefault();
	const supplied = elements.tokenInput.value.trim();
	token = supplied.includes("#token=") ? supplied.split("#token=")[1] : supplied;
	location.hash = `token=${token}`;
	elements.tokenInput.value = "";
	void connect();
});

const initialToken = new URLSearchParams(location.hash.slice(1)).get("token");
if (initialToken) token = initialToken;
renderModelControls();
renderOnlyChat();
renderRailNotices();
renderProjectTree();
updateComposer();
void connect();
