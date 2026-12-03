"use strict";

const elements = {
	conversation: document.querySelector("#conversation"),
	messageList: document.querySelector("#message-list"),
	welcome: document.querySelector("#welcome"),
	input: document.querySelector("#message-input"),
	send: document.querySelector("#send-button"),
	sendLabel: document.querySelector("#send-label"),
	stop: document.querySelector("#stop-button"),
	delivery: document.querySelector("#delivery-mode"),
	connectionDot: document.querySelector("#connection-dot"),
	connectionText: document.querySelector("#connection-text"),
	model: document.querySelector("#model-name"),
	thinking: document.querySelector("#thinking-chip"),
	sessionTitle: document.querySelector("#session-title"),
	topbarCwd: document.querySelector("#topbar-cwd"),
	railName: document.querySelector("#rail-session-name"),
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
	usageTotal: document.querySelector("#usage-total"),
	usageInput: document.querySelector("#usage-input"),
	usageOutput: document.querySelector("#usage-output"),
	usageCacheRead: document.querySelector("#usage-cache-read"),
	usageCacheWrite: document.querySelector("#usage-cache-write"),
	usageCost: document.querySelector("#usage-cost"),
	usagePlan: document.querySelector("#usage-plan"),
	usageContextPercent: document.querySelector("#usage-context-percent"),
	usageContextProgress: document.querySelector("#usage-context-progress"),
	usageContextBar: document.querySelector("#usage-context-bar"),
	usageContextDetail: document.querySelector("#usage-context-detail"),
	usageCachePercent: document.querySelector("#usage-cache-percent"),
	usageCacheProgress: document.querySelector("#usage-cache-progress"),
	usageCacheBar: document.querySelector("#usage-cache-bar"),
	usageCacheDetail: document.querySelector("#usage-cache-detail"),
	usageNote: document.querySelector("#usage-note"),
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

const messages = new Map();
const messageElements = new Map();
const sessionCopy = { name: "", id: "", cwd: "" };
let token = "";
let connected = false;
let idle = true;
let waitingForInput = false;
let promptTitle = "";
let generation = 0;
let streamController;
let shouldAutoScroll = true;
let hydrating = false;
let modelSwitching = false;
let catalogLoaded = false;
let controlsSignature = "";
const modelState = { provider: "", id: "", thinkingLevel: "", catalog: { scoped: false, providers: [] } };

function messageKey(message) {
	if (message.role === "toolResult") return `tool:${message.toolCallId}`;
	if (message.role === "bashExecution") return `bash:${message.timestamp}`;
	return `${message.role}:${message.timestamp}`;
}

function isToolMessage(message) {
	return message.role === "toolResult" || message.role === "bashExecution";
}

function formatTime(timestamp) {
	if (!timestamp || !Number.isFinite(timestamp)) return "";
	return new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function textFromContent(content) {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((block) => {
			if (block.type === "text") return block.text;
			if (block.type === "image") return `[Image: ${block.mimeType}]`;
			return "";
		})
		.filter(Boolean)
		.join("\n");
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
	return navigator.clipboard.writeText(value).then(
		() => {
			button.textContent = "已复制";
			setTimeout(() => {
				button.textContent = label;
			}, 1200);
		},
		() => {
			button.textContent = "失败";
			setTimeout(() => {
				button.textContent = label;
			}, 1200);
		},
	);
}

function createCodeBlock(code, language) {
	const wrapper = document.createElement("div");
	wrapper.className = "code-block";
	const header = document.createElement("div");
	header.className = "code-block-header";
	const label = document.createElement("span");
	label.textContent = language || "text";
	const copy = document.createElement("button");
	copy.type = "button";
	copy.className = "code-copy";
	copy.textContent = "复制";
	copy.addEventListener("click", () => void copyText(code, copy));
	header.append(label, copy);
	const pre = document.createElement("pre");
	const codeNode = document.createElement("code");
	codeNode.textContent = code;
	pre.append(codeNode);
	wrapper.append(header, pre);
	return wrapper;
}

function appendInline(parent, text) {
	const pattern = /(`+)([^\n]+?)\1|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
	let last = 0;
	for (const match of text.matchAll(pattern)) {
		if (match.index > last) parent.append(document.createTextNode(text.slice(last, match.index)));
		if (match[2] !== undefined) {
			const code = document.createElement("code");
			code.textContent = match[2];
			parent.append(code);
		} else if (match[3] !== undefined) {
			const strong = document.createElement("strong");
			strong.textContent = match[3];
			parent.append(strong);
		} else {
			const link = document.createElement("a");
			link.textContent = match[4];
			link.href = match[5];
			link.target = "_blank";
			link.rel = "noreferrer noopener";
			parent.append(link);
		}
		last = match.index + match[0].length;
	}
	if (last < text.length) parent.append(document.createTextNode(text.slice(last)));
}

function isStructural(line) {
	return (
		/^ {0,3}```/.test(line) ||
		/^#{1,3}[ \t]+\S/.test(line) ||
		/^ {0,3}[-*][ \t]+\S/.test(line) ||
		/^ {0,3}\d+[.)][ \t]+\S/.test(line) ||
		/^ {0,3}>[ \t]?/.test(line) ||
		/^ {0,3}(?:---|\*\*\*|___)\s*$/.test(line)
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
	const header = scanTableRow(lines[index]);
	const delimiterLine = lines[index + 1];
	const delimiter = scanTableRow(delimiterLine);
	if ((!header.hasPipe && !delimiter.hasPipe) || !/^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/.test(delimiterLine)) return false;
	return delimiter.cells.length > 0 && delimiter.cells.length === header.cells.length && delimiter.cells.every((cell) => /^:?-+:?$/.test(cell));
}

function isTableBodyRow(line, delimiterHasPipe) {
	if (!line.trim() || isStructural(line)) return false;
	return !delimiterHasPipe || scanTableRow(line).hasPipe;
}

function createTableCell(tag, text, align) {
	const cell = document.createElement(tag);
	if (align) cell.style.textAlign = align;
	appendInline(cell, text);
	return cell;
}

function renderTable(lines, index) {
	const header = scanTableRow(lines[index]);
	const delimiter = scanTableRow(lines[index + 1]);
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
	index += 2;
	while (index < lines.length && isTableBodyRow(lines[index], delimiter.hasPipe)) {
		const rowCells = scanTableRow(lines[index]).cells;
		const row = document.createElement("tr");
		for (let column = 0; column < count; column += 1) {
			row.append(createTableCell("td", rowCells[column] || "", columnAlign(delimiter.cells[column])));
		}
		body.append(row);
		index += 1;
	}
	table.append(head, body);
	wrap.append(table);
	return { node: wrap, index };
}

function renderMarkdown(container, source) {
	const lines = String(source).replaceAll("\r\n", "\n").split("\n");
	let index = 0;
	while (index < lines.length) {
		const line = lines[index];
		const fence = line.match(/^ {0,3}```([^`]*)\s*$/);
		if (fence) {
			const language = fence[1].trim().split(/\s+/)[0] || "";
			const code = [];
			index += 1;
			while (index < lines.length && !/^ {0,3}```\s*$/.test(lines[index])) {
				code.push(lines[index]);
				index += 1;
			}
			if (index < lines.length) index += 1;
			container.append(createCodeBlock(code.join("\n"), language));
			continue;
		}
		if (!line.trim()) {
			index += 1;
			continue;
		}
		if (/^ {0,3}(?:---|\*\*\*|___)\s*$/.test(line)) {
			container.append(document.createElement("hr"));
			index += 1;
			continue;
		}
		const heading = line.match(/^(#{1,3})[ \t]+(.+?)\s*#*\s*$/);
		if (heading) {
			const headingNode = document.createElement(heading[1].length === 1 ? "h3" : heading[1].length === 2 ? "h4" : "h5");
			appendInline(headingNode, heading[2]);
			container.append(headingNode);
			index += 1;
			continue;
		}
		if (/^ {0,3}[-*][ \t]+\S/.test(line)) {
			const list = document.createElement("ul");
			while (index < lines.length && /^ {0,3}[-*][ \t]+\S/.test(lines[index])) {
				const item = document.createElement("li");
				appendInline(item, lines[index].replace(/^ {0,3}[-*][ \t]+/, ""));
				list.append(item);
				index += 1;
			}
			container.append(list);
			continue;
		}
		const ordered = line.match(/^ {0,3}(\d+)[.)][ \t]+\S/);
		if (ordered) {
			const list = document.createElement("ol");
			if (ordered[1] !== "1") list.start = Number(ordered[1]);
			while (index < lines.length && /^ {0,3}\d+[.)][ \t]+\S/.test(lines[index])) {
				const item = document.createElement("li");
				appendInline(item, lines[index].replace(/^ {0,3}\d+[.)][ \t]+/, ""));
				list.append(item);
				index += 1;
			}
			container.append(list);
			continue;
		}
		if (/^ {0,3}>[ \t]?/.test(line)) {
			const quote = document.createElement("blockquote");
			const parts = [];
			while (index < lines.length && /^ {0,3}>[ \t]?/.test(lines[index])) {
				parts.push(lines[index].replace(/^ {0,3}>[ \t]?/, ""));
				index += 1;
			}
			appendInline(quote, parts.join("\n"));
			container.append(quote);
			continue;
		}
		if (isTableStart(lines, index)) {
			const table = renderTable(lines, index);
			container.append(table.node);
			index = table.index;
			continue;
		}
		const parts = [line];
		index += 1;
		while (index < lines.length && lines[index].trim() && !isStructural(lines[index]) && !isTableStart(lines, index)) {
			parts.push(lines[index]);
			index += 1;
		}
		const paragraph = document.createElement("p");
		appendInline(paragraph, parts.join("\n"));
		container.append(paragraph);
	}
}

function renderUser(element, message) {
	element.classList.add("message-user");
	element.append(makeLabel("你", message.timestamp));
	const bubble = document.createElement("div");
	bubble.className = "message-body";
	bubble.textContent = textFromContent(message.content);
	element.append(bubble);
}

function renderThinking(block, wasOpen) {
	const details = document.createElement("details");
	details.className = "thinking-block";
	details.open = wasOpen;
	const summary = document.createElement("summary");
	summary.textContent = block.redacted ? "思考已隐藏" : "思考";
	const content = document.createElement("div");
	content.className = "thinking-content";
	content.textContent = block.thinking || "没有可显示的思考内容";
	details.append(summary, content);
	return details;
}

function assistantHasVisibleContent(message) {
	const blocks = Array.isArray(message.content) ? message.content : [];
	return blocks.some((block) => block.type === "thinking" || (block.type === "text" && block.text)) || Boolean(message.errorMessage);
}

function renderAssistant(element, message, thinkingOpen) {
	element.classList.add("message-assistant");
	element.append(makeLabel(message.model ? `pi · ${message.model}` : "pi", message.timestamp));
	const blocks = Array.isArray(message.content) ? message.content : [];
	let hasText = false;

	for (const block of blocks) {
		if (block.type === "thinking") {
			element.append(renderThinking(block, thinkingOpen));
		} else if (block.type === "text" && block.text) {
			const body = document.createElement("div");
			body.className = "message-body";
			renderMarkdown(body, block.text);
			element.append(body);
			hasText = true;
		}
	}

	if (!hasText && message.stopReason === "pending") {
		const body = document.createElement("div");
		body.className = "message-body";
		const pending = document.createElement("div");
		pending.className = "pending-response";
		pending.textContent = "正在工作";
		body.append(pending);
		element.append(body);
	}
	element.hidden = !assistantHasVisibleContent(message) && message.stopReason !== "pending";

	if (message.errorMessage) {
		const error = document.createElement("div");
		error.className = "message-error";
		error.textContent = message.errorMessage;
		element.append(error);
		element.hidden = false;
	}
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
		addToolSection(body, "输出", textFromContent(message.content) || (message.pending ? "等待输出…" : "没有输出"));
	}
	details.append(summary, body);
	element.append(details);
}

function renderCustom(element, message) {
	element.classList.add("message-custom");
	element.append(makeLabel(message.customType || "扩展", message.timestamp));
	const card = document.createElement("div");
	card.className = "message-body";
	card.textContent = textFromContent(message.content);
	element.append(card);
}

function renderMessage(message) {
	const key = messageKey(message);
	const tool = isToolMessage(message);
	const existing = messageElements.get(key);
	let element = existing;
	if (!element) {
		element = document.createElement(tool ? "div" : "article");
		element.className = tool ? "tool-item" : `message${hydrating ? " is-snapshot" : ""}`;
		messageElements.set(key, element);
		(tool ? elements.toolList : elements.messageList).append(element);
	}
	const thinkingOpen = Boolean(element.querySelector(".thinking-block")?.open);
	const toolCard = element.querySelector(".tool-card");
	const toolOpen = toolCard ? toolCard.open : undefined;
	element.replaceChildren();
	if (!tool) {
		element.hidden = false;
		element.classList.add("message");
	}

	if (message.role === "user") renderUser(element, message);
	else if (message.role === "assistant") renderAssistant(element, message, thinkingOpen);
	else if (tool) renderTool(element, message, toolOpen);
	else renderCustom(element, message);

	updateChrome();
	if (shouldAutoScroll && !tool) scrollToBottom();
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
}

function upsertMessage(message, final = false) {
	if (message.role === "system") return;
	const key = messageKey(message);
	const previous = messages.get(key);
	const merged = previous ? { ...previous, ...message } : message;
	if (final && merged.role === "toolResult") merged.pending = false;
	messages.set(key, merged);
	renderMessage(merged);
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
	renderMessage(previous);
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
	elements.usageCost.textContent = `$${usage.cost.toFixed(3)}`;
	elements.usagePlan.textContent = usage.subscription ? "订阅估值" : "按量估值";
	elements.usageNote.textContent = usage.subscription
		? "统计包含助手、工具内部模型调用、压缩与分支摘要。订阅费用是 token 等价估值，不代表额外 API 扣费。"
		: "统计包含助手、工具内部模型调用、压缩与分支摘要。费用是 pi 按模型价格计算的估值。";

	const context = usage.context;
	if (context.tokens !== null && context.contextWindow > 0) {
		elements.usageContextPercent.textContent = `${context.percent.toFixed(1)}%`;
		elements.usageContextDetail.textContent = `${tokenNumber.format(context.tokens)} / ${tokenNumber.format(context.contextWindow)} tokens`;
		setMeter(elements.usageContextProgress, elements.usageContextBar, context.percent);
	} else {
		elements.usageContextPercent.textContent = context.contextWindow > 0 ? "未知" : "暂无数据";
		elements.usageContextDetail.textContent = context.contextWindow > 0
			? `压缩后等待下一次模型响应 · 窗口上限 ${tokenNumber.format(context.contextWindow)} tokens`
			: "当前模型未提供上下文窗口信息";
		setMeter(elements.usageContextProgress, elements.usageContextBar, null);
	}

	if (typeof usage.cacheHitRate === "number" && usage.latestPrompt) {
		elements.usageCachePercent.textContent = `${usage.cacheHitRate.toFixed(1)}%`;
		elements.usageCacheDetail.textContent = `缓存读取 ${tokenNumber.format(usage.latestPrompt.cacheRead)} / 当次总输入 ${tokenNumber.format(usage.latestPrompt.total)} tokens · 写入 ${tokenNumber.format(usage.latestPrompt.cacheWrite)}`;
		setMeter(elements.usageCacheProgress, elements.usageCacheBar, usage.cacheHitRate);
	} else {
		elements.usageCachePercent.textContent = "暂无数据";
		elements.usageCacheDetail.textContent = "缓存读取 ÷ 当次总输入；等待包含缓存统计的模型响应";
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
	elements.sessionTitle.textContent = sessionName || "未命名会话";
	elements.railName.textContent = sessionName || "未命名";
	elements.topbarCwd.textContent = status.cwd || "";
	elements.topbarCwd.title = status.cwd || "";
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

function updateComposer() {
	const hasText = Boolean(elements.input.value.trim());
	elements.send.disabled = !connected || !hasText;
	elements.refresh.disabled = !connected;
	elements.stop.hidden = idle;
	elements.delivery.hidden = idle;
	elements.sendLabel.textContent = idle ? "发送" : elements.delivery.value === "steer" ? "Steer" : "排队";
	elements.input.placeholder = idle ? "给 pi 发消息…" : "排队一条跟进，或 Steer 当前运行…";
	setModelControlsDisabled();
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

async function sendMessage() {
	const text = elements.input.value.trim();
	if (!text || !connected) return;
	elements.send.disabled = true;
	try {
		await api("/api/messages", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ text, delivery: idle ? undefined : elements.delivery.value }),
		});
		elements.input.value = "";
		autoResizeInput();
		clearComposerError();
		shouldAutoScroll = true;
	} catch (error) {
		showComposerError(error.message);
	}
	updateComposer();
	elements.input.focus();
}

function scrollToBottom() {
	elements.conversation.scrollTop = elements.conversation.scrollHeight;
}

function autoResizeInput() {
	elements.input.style.height = "auto";
	elements.input.style.height = `${Math.min(elements.input.scrollHeight, 180)}px`;
}

function resetTranscript() {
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
		for (const item of data.messages || []) upsertMessage(item.message, true);
		hydrating = false;
		updateStatus(data);
		updateChrome();
		scrollToBottom();
	} else if (eventName === "message_start" || eventName === "message_update" || eventName === "message_end") {
		if (data.message.role === "toolResult" && eventName === "message_start") return;
		upsertMessage(data.message, eventName === "message_end");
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
			updateComposer();
			await new Promise((resolve) => setTimeout(resolve, 1200));
		}
	}
}

elements.input.addEventListener("input", () => {
	autoResizeInput();
	clearComposerError();
	updateComposer();
});
elements.input.addEventListener("keydown", (event) => {
	if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
		event.preventDefault();
		void sendMessage();
	}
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
elements.delivery.addEventListener("change", updateComposer);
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
updateComposer();
void connect();
