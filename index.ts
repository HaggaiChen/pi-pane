import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { platform, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { CombinedAutocompleteProvider, getNativeClipboard, hyperlink } from "@earendil-works/pi-tui";

const HOST = "127.0.0.1";
const BASE_PORT = 31415;
const MAX_PORT_ATTEMPTS = 20;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const ONLYCHAT_STATE_ENTRY = "onlychat-state";
const ONLYCHAT_LOCAL_TOOLS = ["read", "bash", "powershell", "edit", "write", "grep", "find", "ls"] as const;
const ONLYCHAT_SYNC_INTERVAL_MS = 500;
const AUTOCOMPLETE_TIMEOUT_MS = 5_000;
const PROJECT_FILES_TIMEOUT_MS = 5_000;
const MAX_DIR_ENTRIES = 500;
const baseDir = dirname(fileURLToPath(import.meta.url));
const publicDir = join(baseDir, "public");
const promptState = { waiting: false, title: "" };

const staticFiles = new Map([
	["/", ["index.html", "text/html; charset=utf-8"]],
	["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
	["/style.css", ["style.css", "text/css; charset=utf-8"]],
] as const);

class HttpError extends Error {
	constructor(readonly status: number, message: string) {
		super(message);
	}
}

function json(res: ServerResponse, status: number, data: unknown) {
	res.writeHead(status, {
		"Content-Type": "application/json; charset=utf-8",
		"Cache-Control": "no-store",
	});
	res.end(JSON.stringify(data));
}

function writeSse(res: ServerResponse, event: string, data: unknown) {
	if (res.writableEnded || res.destroyed) return;
	res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
type ThinkingLevelName = (typeof THINKING_LEVELS)[number];

function isThinkingLevel(value: string): value is ThinkingLevelName {
	return (THINKING_LEVELS as readonly string[]).includes(value);
}

function supportedThinkingLevels(model: { reasoning?: boolean; thinkingLevelMap?: object | null }): ThinkingLevelName[] {
	if (!model.reasoning) return ["off"];
	const map = model.thinkingLevelMap as Record<string, unknown> | null | undefined;
	return THINKING_LEVELS.filter((level) => {
		const mapped = map?.[level];
		if (mapped === null) return false;
		if (level === "xhigh" || level === "max") return mapped !== undefined;
		return true;
	});
}

function getModelCatalog(ctx: ExtensionContext) {
	const available = ctx.modelRegistry.getAvailable();
	const availableKeys = new Set(available.map((model) => `${model.provider}\0${model.id}`));
	const scoped = ctx.scopedModels.length > 0;
	let models = scoped
		? ctx.scopedModels.map((item) => item.model).filter((model) => availableKeys.has(`${model.provider}\0${model.id}`))
		: available;
	if (ctx.model && !models.some((model) => model.provider === ctx.model?.provider && model.id === ctx.model?.id)) {
		models = [ctx.model, ...models];
	}

	const groups = new Map<string, { id: string; name: string; models: Array<{ id: string; name: string; thinkingLevels: ThinkingLevelName[] }> }>();
	for (const model of models) {
		let group = groups.get(model.provider);
		if (!group) {
			group = {
				id: model.provider,
				name: ctx.modelRegistry.getProviderDisplayName(model.provider) || model.provider,
				models: [],
			};
			groups.set(model.provider, group);
		}
		group.models.push({
			id: model.id,
			name: model.name || model.id,
			thinkingLevels: supportedThinkingLevels(model),
		});
	}

	const providers = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
	for (const provider of providers) provider.models.sort((a, b) => a.name.localeCompare(b.name));
	return { scoped, providers };
}

async function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
	let size = 0;
	const chunks: Buffer[] = [];
	for await (const chunk of req) {
		const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		size += buffer.length;
		if (size > maxBytes) throw new HttpError(413, "Request body is too large");
		chunks.push(buffer);
	}
	return Buffer.concat(chunks);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
	const raw = await readRawBody(req, MAX_BODY_BYTES);
	try {
		const parsed: unknown = JSON.parse(raw.toString("utf8"));
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new HttpError(400, "Invalid JSON body");
		return parsed as Record<string, unknown>;
	} catch (error) {
		if (error instanceof HttpError) throw error;
		throw new HttpError(400, "Invalid JSON body");
	}
}

async function readOptionalJson(req: IncomingMessage): Promise<Record<string, unknown>> {
	const raw = await readRawBody(req, MAX_BODY_BYTES);
	if (!raw.toString("utf8").trim()) return {};
	try {
		const parsed: unknown = JSON.parse(raw.toString("utf8"));
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new HttpError(400, "Invalid JSON body");
		return parsed as Record<string, unknown>;
	} catch (error) {
		if (error instanceof HttpError) throw error;
		throw new HttpError(400, "Invalid JSON body");
	}
}

function detectImageExtension(bytes: Uint8Array): "png" | "jpg" | "gif" | "webp" | null {
	if (
		bytes.length >= 8 &&
		bytes[0] === 0x89 &&
		bytes[1] === 0x50 &&
		bytes[2] === 0x4e &&
		bytes[3] === 0x47 &&
		bytes[4] === 0x0d &&
		bytes[5] === 0x0a &&
		bytes[6] === 0x1a &&
		bytes[7] === 0x0a
	) {
		return "png";
	}
	if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
		return "jpg";
	}
	if (
		bytes.length >= 6 &&
		bytes[0] === 0x47 &&
		bytes[1] === 0x49 &&
		bytes[2] === 0x46 &&
		bytes[3] === 0x38 &&
		(bytes[4] === 0x37 || bytes[4] === 0x39) &&
		bytes[5] === 0x61
	) {
		return "gif";
	}
	if (
		bytes.length >= 12 &&
		bytes[0] === 0x52 &&
		bytes[1] === 0x49 &&
		bytes[2] === 0x46 &&
		bytes[3] === 0x46 &&
		bytes[8] === 0x57 &&
		bytes[9] === 0x45 &&
		bytes[10] === 0x42 &&
		bytes[11] === 0x50
	) {
		return "webp";
	}
	return null;
}

async function saveClipboardImage(bytes: Uint8Array, ext: "png" | "jpg" | "gif" | "webp"): Promise<string> {
	const fileName = `pi-clipboard-${randomUUID()}.${ext}`;
	const filePath = join(tmpdir(), fileName);
	await writeFile(filePath, bytes, { mode: 0o600 });
	return filePath;
}

function hasValidToken(req: IncomingMessage, token: string) {
	const authorization = req.headers.authorization;
	if (!authorization?.startsWith("Bearer ")) return false;
	const supplied = Buffer.from(authorization.slice(7));
	const expected = Buffer.from(token);
	return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

type UsageLike = {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
};

// Aggregates token usage across assistant responses, tool-internal model calls,
// standalone usage entries, compactions, and branch summaries.
// Latest-response cache hit rate is cacheRead / (input + cacheRead + cacheWrite).
function getUsageStats(ctx: ExtensionContext) {
	const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
	let latestCacheHitRate: number | undefined;
	let latestPrompt: { input: number; cacheRead: number; cacheWrite: number; total: number } | undefined;
	const addUsage = (usage: UsageLike) => {
		totals.input += usage.input;
		totals.output += usage.output;
		totals.cacheRead += usage.cacheRead;
		totals.cacheWrite += usage.cacheWrite;
	};

	for (const entry of ctx.sessionManager.getEntries()) {
		if (entry.type === "usage") {
			addUsage(entry.usage);
		} else if (entry.type === "message" && entry.message.role === "assistant") {
			const usage = entry.message.usage;
			addUsage(usage);
			const promptTotal = usage.input + usage.cacheRead + usage.cacheWrite;
			latestCacheHitRate = promptTotal > 0 ? (usage.cacheRead / promptTotal) * 100 : undefined;
			latestPrompt = {
				input: usage.input,
				cacheRead: usage.cacheRead,
				cacheWrite: usage.cacheWrite,
				total: promptTotal,
			};
		} else if (entry.type === "message" && entry.message.role === "toolResult" && entry.message.usage) {
			addUsage(entry.message.usage);
		} else if ((entry.type === "branch_summary" || entry.type === "compaction") && entry.usage) {
			addUsage(entry.usage);
		}
	}

	const contextUsage = ctx.getContextUsage();
	return {
		tokens: {
			input: totals.input,
			output: totals.output,
			cacheRead: totals.cacheRead,
			cacheWrite: totals.cacheWrite,
			total: totals.input + totals.output + totals.cacheRead + totals.cacheWrite,
		},
		cacheHitRate: totals.cacheRead > 0 || totals.cacheWrite > 0 ? latestCacheHitRate ?? null : null,
		latestPrompt,
		context: {
			tokens: contextUsage?.tokens ?? null,
			contextWindow: contextUsage?.contextWindow ?? ctx.model?.contextWindow ?? 0,
			percent: contextUsage?.percent ?? null,
		},
	};
}

type OnlyChatStatus = {
	available: boolean;
	enabled: boolean;
	blockedTools: string[];
};

function getOnlyChatBlockedTools(): string[] {
	const extra = (process.env.PI_ONLYCHAT_BLOCK ?? "")
		.split(",")
		.map((item) => item.trim())
		.filter(Boolean);
	return [...new Set([...ONLYCHAT_LOCAL_TOOLS, ...extra])];
}

function hasOnlyChatExtension(pi: ExtensionAPI): boolean {
	return getSlashCommands(pi).some((command) => command.name === "onlychat" && command.source === "extension");
}

function readOnlyChatEnabled(ctx: ExtensionContext): boolean {
	let enabled = false;
	for (const entry of ctx.sessionManager.getBranch()) {
		if (
			entry.type === "custom" &&
			entry.customType === ONLYCHAT_STATE_ENTRY &&
			entry.data &&
			typeof entry.data === "object"
		) {
			enabled = Boolean((entry.data as { enabled?: unknown }).enabled);
		}
	}
	return enabled;
}

function getOnlyChatStatus(pi: ExtensionAPI, ctx: ExtensionContext): OnlyChatStatus {
	const available = hasOnlyChatExtension(pi);
	return {
		available,
		enabled: available ? readOnlyChatEnabled(ctx) : false,
		blockedTools: available ? getOnlyChatBlockedTools() : [],
	};
}

function parseOnlyChatCommand(text: string): { rawArg: string; arg: string } | null {
	const match = text.trim().match(/^\/onlychat(?:\s+(.*))?$/i);
	if (!match) return null;
	const rawArg = (match[1] ?? "").trim();
	return { rawArg, arg: rawArg.toLowerCase() };
}

function buildOnlyChatNotice(
	arg: string,
	rawArg: string,
	prevEnabled: boolean,
	status: OnlyChatStatus,
	idle: boolean,
): { text: string; tone: "info" | "warning" } {
	const suffix = idle ? "" : "（当前回复结束后完全生效）";
	if (arg === "status") {
		const blocked = status.blockedTools.join(", ");
		return {
			text: `onlychat: ${status.enabled ? "启用" : "关闭"} · 禁用的本地工具: ${blocked}`,
			tone: "info",
		};
	}
	if (arg === "" || arg === "toggle" || arg === "on" || arg === "off") {
		if (prevEnabled === status.enabled) {
			return {
				text: `onlychat 已经是${status.enabled ? "启用" : "关闭"}状态`,
				tone: "info",
			};
		}
		return {
			text: status.enabled
				? `onlychat 已启用：仅对话，不读取本地文件、无编辑权限${suffix}`
				: `onlychat 已关闭：恢复正常 pi 模式${suffix}`,
			tone: "info",
		};
	}
	return {
		text: `未知参数: ${rawArg}。用法: /onlychat [on|off|status]`,
		tone: "warning",
	};
}

function shouldForwardMessage(message: unknown): boolean {
	if (!message || typeof message !== "object") return false;
	const record = message as { role?: unknown; display?: unknown };
	if (record.role === "system") return false;
	if (record.role === "custom" && !record.display) return false;
	return true;
}

function getStatus(pi: ExtensionAPI, ctx: ExtensionContext) {
	return {
		idle: ctx.isIdle(),
		waitingForInput: promptState.waiting,
		promptTitle: promptState.waiting ? promptState.title || undefined : undefined,
		sessionId: ctx.sessionManager.getSessionId(),
		sessionName: ctx.sessionManager.getSessionName(),
		cwd: ctx.cwd,
		model: ctx.model ? { provider: ctx.model.provider, id: ctx.model.id } : null,
		thinkingLevel: ctx.thinkingLevel ?? null,
		onlychat: getOnlyChatStatus(pi, ctx),
		models: getModelCatalog(ctx),
		usage: getUsageStats(ctx),
	};
}

type SlashCommandRecord = {
	name: string;
	description: string;
	source: string;
};

type FileAutocompleteItem = {
	value: string;
	label: string;
	description: string;
	isDirectory: boolean;
};

type ProjectTreeEntry = {
	name: string;
	path: string;
	isDirectory: boolean;
	ignored: boolean;
};

type ProjectDirectoryListing = {
	rootName: string;
	path: string;
	entries: ProjectTreeEntry[];
	truncated: boolean;
};

let resolvedFdPath: string | null = null;
let checkedSystemFd = false;

function resolveFdPath(): string | null {
	if (resolvedFdPath) {
		const isPath = resolvedFdPath.includes("/") || resolvedFdPath.includes("\\");
		if (!isPath || existsSync(resolvedFdPath)) return resolvedFdPath;
		resolvedFdPath = null;
	}
	const localFd = join(getAgentDir(), "bin", platform() === "win32" ? "fd.exe" : "fd");
	if (existsSync(localFd)) {
		resolvedFdPath = localFd;
		return localFd;
	}
	if (!checkedSystemFd) {
		checkedSystemFd = true;
		for (const candidate of ["fd", "fdfind"]) {
			try {
				const result = spawnSync(candidate, ["--version"], { stdio: "pipe" });
				if (!result.error) {
					resolvedFdPath = candidate;
					return candidate;
				}
			} catch {
				// Ignore missing executable and try next candidate.
			}
		}
	}
	return null;
}

function extractAtPrefixFallback(textBeforeCursor: string): string | null {
	let inQuotes = false;
	let quoteStart = -1;
	for (let i = 0; i < textBeforeCursor.length; i += 1) {
		if (textBeforeCursor[i] === '"') {
			inQuotes = !inQuotes;
			if (inQuotes) quoteStart = i;
		}
	}
	if (inQuotes && quoteStart > 0 && textBeforeCursor[quoteStart - 1] === "@") {
		const beforeAt = textBeforeCursor.slice(0, quoteStart - 1);
		if (!beforeAt || /[\s"'=([<{`]$/.test(beforeAt)) {
			return textBeforeCursor.slice(quoteStart - 1);
		}
	}
	const match = textBeforeCursor.match(/(?:^|[\s"'=([<{`，．：；！？（）［］｛｝“”‘’…—])(@[^\s"'=]*)$/);
	return match ? match[1] : null;
}

async function getAtFileSuggestions(
	cwd: string,
	line: string,
	cursorCol: number,
	signal: AbortSignal,
): Promise<{ prefix: string; items: FileAutocompleteItem[] }> {
	const textBeforeCursor = line.slice(0, cursorCol);
	if (!textBeforeCursor.includes("@")) {
		return { prefix: "", items: [] };
	}

	const fdPath = resolveFdPath();
	const provider = new CombinedAutocompleteProvider([], cwd, fdPath);

	if (fdPath) {
		const suggestions = await provider.getSuggestions([line], 0, cursorCol, { signal });
		if (!suggestions || !suggestions.prefix.startsWith("@")) {
			return { prefix: "", items: [] };
		}
		return {
			prefix: suggestions.prefix,
			items: suggestions.items.map((item) => ({
				value: item.value,
				label: item.label,
				description: item.description ?? "",
				isDirectory: item.label.endsWith("/"),
			})),
		};
	}

	// Fallback when fd is unavailable: list the matching directory level via CombinedAutocompleteProvider.
	const atPrefix = extractAtPrefixFallback(textBeforeCursor);
	if (!atPrefix) return { prefix: "", items: [] };
	const isQuoted = atPrefix.startsWith('@"');
	const rawPath = isQuoted ? atPrefix.slice(2) : atPrefix.slice(1);
	const fallbackInput = isQuoted ? `"${rawPath}` : rawPath;
	const suggestions = await provider.getSuggestions([fallbackInput], 0, fallbackInput.length, { signal, force: true });
	if (!suggestions) return { prefix: atPrefix, items: [] };
	return {
		prefix: atPrefix,
		items: suggestions.items.slice(0, 20).map((item) => {
			const isDirectory = item.label.endsWith("/");
			const stripped = item.value.startsWith('"') && item.value.endsWith('"') ? item.value.slice(1, -1) : item.value;
			const displayPath = isDirectory ? stripped.slice(0, -1) : stripped;
			const value = item.value.startsWith('"') ? `@${item.value}` : `@${item.value}`;
			return {
				value,
				label: item.label,
				description: displayPath,
				isDirectory,
			};
		}),
	};
}

function normalizeRelativeDirPath(raw: string): string {
	const cleaned = raw.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
	if (!cleaned || cleaned === ".") return "";
	if (/\0/.test(cleaned) || isAbsolute(raw)) {
		throw new HttpError(400, "Invalid directory path");
	}
	const segments = cleaned.split("/").filter(Boolean);
	if (segments.some((segment) => segment === "." || segment === "..")) {
		throw new HttpError(400, "Invalid directory path");
	}
	return segments.join("/");
}

async function resolveSafeDirectory(cwd: string, rawPath: string): Promise<{ relPath: string; targetDir: string }> {
	const relPath = normalizeRelativeDirPath(rawPath);
	const rootDir = resolve(cwd);
	const candidate = relPath ? resolve(rootDir, relPath) : rootDir;
	const candidateRel = relative(rootDir, candidate);
	if (candidateRel.startsWith("..") || isAbsolute(candidateRel)) {
		throw new HttpError(403, "Path is outside workspace");
	}
	let realRoot: string;
	let realTarget: string;
	try {
		[realRoot, realTarget] = await Promise.all([realpath(rootDir), realpath(candidate)]);
	} catch {
		throw new HttpError(404, "Directory not found");
	}
	const realRel = relative(realRoot, realTarget);
	if (realRel.startsWith("..") || isAbsolute(realRel)) {
		throw new HttpError(403, "Path is outside workspace");
	}
	let info;
	try {
		info = await stat(realTarget);
	} catch {
		throw new HttpError(404, "Directory not found");
	}
	if (!info.isDirectory()) {
		throw new HttpError(400, "Path is not a directory");
	}
	return { relPath, targetDir: realTarget };
}

function sortProjectEntries(entries: ProjectTreeEntry[]): ProjectTreeEntry[] {
	return entries.sort((a, b) => {
		if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
		return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
	});
}

async function detectIgnoredPathsWithGit(
	cwd: string,
	entries: Array<{ path: string; isDirectory: boolean }>,
	signal: AbortSignal,
): Promise<Set<string> | null> {
	if (entries.length === 0 || signal.aborted) return new Set();
	return await new Promise((resolvePromise) => {
		const child = spawn("git", ["check-ignore", "--stdin", "-z"], {
			cwd,
			stdio: ["pipe", "pipe", "ignore"],
		});
		let stdout = "";
		let settled = false;
		const finish = (value: Set<string> | null) => {
			if (settled) return;
			settled = true;
			signal.removeEventListener("abort", onAbort);
			resolvePromise(value);
		};
		const onAbort = () => {
			if (child.exitCode === null) child.kill("SIGKILL");
		};
		signal.addEventListener("abort", onAbort, { once: true });
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			stdout += chunk;
		});
		child.stdin.on("error", () => {
			// Ignore EPIPE when git exits early (e.g. outside a git repository).
		});
		child.on("error", () => finish(null));
		child.on("close", (code) => {
			if (signal.aborted) {
				finish(new Set());
				return;
			}
			if (code === 1) {
				finish(new Set());
				return;
			}
			if (code !== 0) {
				finish(null);
				return;
			}
			const ignored = new Set<string>();
			for (const raw of stdout.split("\0")) {
				if (!raw) continue;
				const normalized = raw.replace(/\\/g, "/").replace(/\/+$/, "");
				if (normalized) ignored.add(normalized);
			}
			finish(ignored);
		});
		const payload = entries.map((entry) => (entry.isDirectory ? `${entry.path}/` : entry.path)).join("\0") + "\0";
		child.stdin.end(payload);
	});
}

async function detectIgnoredNamesWithFd(
	targetDir: string,
	fdPath: string,
	names: string[],
	signal: AbortSignal,
): Promise<Set<string> | null> {
	if (names.length === 0 || signal.aborted) return new Set();
	const args = [
		"--base-directory",
		targetDir,
		"--max-depth",
		"1",
		"--no-require-git",
		"--hidden",
		"--exclude",
		".git",
	];
	return await new Promise((resolvePromise) => {
		const child = spawn(fdPath, args, { stdio: ["ignore", "pipe", "ignore"] });
		let stdout = "";
		let settled = false;
		const finish = (value: Set<string> | null) => {
			if (settled) return;
			settled = true;
			signal.removeEventListener("abort", onAbort);
			resolvePromise(value);
		};
		const onAbort = () => {
			if (child.exitCode === null) child.kill("SIGKILL");
		};
		signal.addEventListener("abort", onAbort, { once: true });
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			stdout += chunk;
		});
		child.on("error", () => finish(null));
		child.on("close", (code) => {
			if (signal.aborted || code !== 0) {
				finish(null);
				return;
			}
			const visible = new Set<string>();
			for (const line of stdout.split(/\r?\n/)) {
				const trimmed = line.trim();
				if (!trimmed) continue;
				const name = trimmed.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
				if (name && !name.includes("/")) visible.add(name);
			}
			const ignored = new Set<string>();
			for (const name of names) {
				if (!visible.has(name)) ignored.add(name);
			}
			finish(ignored);
		});
	});
}

async function listProjectDirectory(cwd: string, rawPath: string, signal: AbortSignal): Promise<ProjectDirectoryListing> {
	const { relPath, targetDir } = await resolveSafeDirectory(cwd, rawPath);
	const rootDir = resolve(cwd);
	const rootName = basename(rootDir) || cwd;

	const dirEntries = await readdir(targetDir, { withFileTypes: true });
	const rawEntries: ProjectTreeEntry[] = [];
	for (const entry of dirEntries) {
		if (entry.name === ".git") continue;
		let isDirectory = entry.isDirectory();
		if (!isDirectory && entry.isSymbolicLink()) {
			try {
				isDirectory = (await stat(join(targetDir, entry.name))).isDirectory();
			} catch {
				// Treat broken symlinks as files.
			}
		}
		rawEntries.push({
			name: entry.name,
			path: relPath ? `${relPath}/${entry.name}` : entry.name,
			isDirectory,
			ignored: false,
		});
	}

	sortProjectEntries(rawEntries);
	const truncated = rawEntries.length > MAX_DIR_ENTRIES;
	const entries = truncated ? rawEntries.slice(0, MAX_DIR_ENTRIES) : rawEntries;

	const gitIgnored = await detectIgnoredPathsWithGit(rootDir, entries, signal);
	if (gitIgnored !== null) {
		for (const entry of entries) {
			entry.ignored = gitIgnored.has(entry.path);
		}
	} else {
		const fdPath = resolveFdPath();
		if (fdPath) {
			const fdIgnoredNames = await detectIgnoredNamesWithFd(
				targetDir,
				fdPath,
				entries.map((entry) => entry.name),
				signal,
			);
			if (fdIgnoredNames !== null) {
				for (const entry of entries) {
					entry.ignored = fdIgnoredNames.has(entry.name);
				}
			}
		}
	}

	return {
		rootName,
		path: relPath,
		entries,
		truncated,
	};
}

function getSlashCommands(pi: ExtensionAPI): SlashCommandRecord[] {
	const raw = typeof pi.getCommands === "function" ? pi.getCommands() : [];
	if (!Array.isArray(raw)) return [];
	const seen = new Map<string, SlashCommandRecord>();
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const name = typeof item.name === "string" ? item.name.trim().replace(/^\/+/, "") : "";
		if (!name || seen.has(name)) continue;
		seen.set(name, {
			name,
			description: typeof item.description === "string" ? item.description.trim() : "",
			source: typeof item.source === "string" ? item.source : "command",
		});
	}
	return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function getSnapshot(pi: ExtensionAPI, ctx: ExtensionContext) {
	const messages: Array<{ id: string; message: unknown }> = [];
	for (const entry of ctx.sessionManager.getBranch()) {
		if (entry.type === "message") {
			if (entry.message.role === "system") continue;
			if (entry.message.role === "custom" && !entry.message.display) continue;
			messages.push({ id: entry.id, message: entry.message });
		} else if (entry.type === "custom_message" && entry.display) {
			messages.push({
				id: entry.id,
				message: {
					role: "custom",
					customType: entry.customType,
					content: entry.content,
					display: true,
					timestamp: Date.parse(entry.timestamp),
				},
			});
		}
	}
	return { ...getStatus(pi, ctx), commands: getSlashCommands(pi), messages };
}

async function listen(server: Server) {
	for (let attempt = 0; attempt < MAX_PORT_ATTEMPTS; attempt++) {
		const port = BASE_PORT + attempt;
		try {
			await new Promise<void>((resolve, reject) => {
				const onError = (error: Error) => reject(error);
				server.once("error", onError);
				server.listen(port, HOST, () => {
					server.off("error", onError);
					resolve();
				});
			});
			return port;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
		}
	}
	throw new Error(`No available port in ${BASE_PORT}-${BASE_PORT + MAX_PORT_ATTEMPTS - 1}`);
}

export default function (pi: ExtensionAPI) {
	promptState.waiting = false;
	promptState.title = "";
	let currentCtx: ExtensionContext | undefined;
	let server: Server | undefined;
	let startPromise: Promise<boolean> | undefined;
	let lifecycleEpoch = 0;
	let manuallyDisabled = false;
	let token = "";
	let publicUrl = "";
	let heartbeat: NodeJS.Timeout | undefined;
	let onlyChatWatcher: NodeJS.Timeout | undefined;
	let lastSyncedLeafId: string | null | undefined;
	let lastSyncedOnlyChatKey = "";
	const clients = new Set<ServerResponse>();

	const broadcast = (event: string, data: unknown) => {
		for (const client of clients) writeSse(client, event, data);
	};

	const syncOnlyChatTracking = (ctx: ExtensionContext, onlychat: OnlyChatStatus) => {
		lastSyncedLeafId = ctx.sessionManager.getLeafId();
		lastSyncedOnlyChatKey = `${onlychat.available}:${onlychat.enabled}`;
	};

	const broadcastStatus = (ctx: ExtensionContext, overrides?: Record<string, unknown>) => {
		const status = getStatus(pi, ctx);
		syncOnlyChatTracking(ctx, status.onlychat);
		broadcast("status", overrides ? { ...status, ...overrides } : status);
		return status;
	};

	const stopOnlyChatWatcher = () => {
		if (onlyChatWatcher) clearInterval(onlyChatWatcher);
		onlyChatWatcher = undefined;
	};

	const ensureOnlyChatWatcher = () => {
		if (onlyChatWatcher || clients.size === 0) return;
		onlyChatWatcher = setInterval(() => {
			const ctx = currentCtx;
			if (!ctx || clients.size === 0) {
				stopOnlyChatWatcher();
				return;
			}
			const leafId = ctx.sessionManager.getLeafId();
			if (leafId === lastSyncedLeafId) return;
			lastSyncedLeafId = leafId;
			const nextOnlyChat = getOnlyChatStatus(pi, ctx);
			const nextKey = `${nextOnlyChat.available}:${nextOnlyChat.enabled}`;
			if (nextKey !== lastSyncedOnlyChatKey) {
				lastSyncedOnlyChatKey = nextKey;
				broadcastStatus(ctx);
			}
		}, ONLYCHAT_SYNC_INTERVAL_MS);
		onlyChatWatcher.unref();
	};

	const handleRequest = async (req: IncomingMessage, res: ServerResponse) => {
		const url = new URL(req.url ?? "/", `http://${HOST}`);
		const pathname = url.pathname;

		if (!pathname.startsWith("/api/")) {
			const file = staticFiles.get(pathname as "/" | "/app.js" | "/style.css");
			if (!file || (req.method !== "GET" && req.method !== "HEAD")) {
				json(res, 404, { error: "Not found" });
				return;
			}
			const body = await readFile(join(publicDir, file[0]));
			res.writeHead(200, {
				"Content-Type": file[1],
				"Cache-Control": "no-cache",
				"X-Content-Type-Options": "nosniff",
				"Content-Security-Policy": "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'",
			});
			res.end(req.method === "HEAD" ? undefined : body);
			return;
		}

		if (!hasValidToken(req, token)) {
			json(res, 401, { error: "Unauthorized" });
			return;
		}

		const ctx = currentCtx;
		if (!ctx) {
			json(res, 503, { error: "Session is not available" });
			return;
		}

		if (pathname === "/api/events" && req.method === "GET") {
			res.writeHead(200, {
				"Content-Type": "text/event-stream; charset=utf-8",
				"Cache-Control": "no-cache, no-transform",
				Connection: "keep-alive",
				"X-Accel-Buffering": "no",
			});
			res.flushHeaders();
			clients.add(res);
			ensureOnlyChatWatcher();
			req.on("close", () => {
				clients.delete(res);
				if (clients.size === 0) stopOnlyChatWatcher();
			});
			const snapshot = getSnapshot(pi, ctx);
			syncOnlyChatTracking(ctx, snapshot.onlychat);
			writeSse(res, "ready", snapshot);
			return;
		}

		if (pathname === "/api/state" && req.method === "GET") {
			json(res, 200, getSnapshot(pi, ctx));
			return;
		}

		if (pathname === "/api/commands" && req.method === "GET") {
			json(res, 200, { commands: getSlashCommands(pi) });
			return;
		}

		if (pathname === "/api/files" && req.method === "GET") {
			const rawPath = url.searchParams.get("path") ?? "";
			const controller = new AbortController();
			const timeout = setTimeout(() => controller.abort(), PROJECT_FILES_TIMEOUT_MS);
			timeout.unref();
			const onClose = () => {
				if (!res.writableEnded) controller.abort();
			};
			res.on("close", onClose);
			try {
				const listing = await listProjectDirectory(ctx.cwd, rawPath, controller.signal);
				if (controller.signal.aborted || res.writableEnded || res.destroyed) return;
				json(res, 200, listing);
			} finally {
				clearTimeout(timeout);
				res.off("close", onClose);
			}
			return;
		}

		if (pathname === "/api/autocomplete" && req.method === "POST") {
			const body = await readJson(req);
			if (typeof body.line !== "string") {
				throw new HttpError(400, "Autocomplete line is required");
			}
			const cursorCol = typeof body.cursorCol === "number" ? body.cursorCol : body.line.length;
			if (!Number.isInteger(cursorCol) || cursorCol < 0 || cursorCol > body.line.length) {
				throw new HttpError(400, "Invalid cursorCol");
			}
			const controller = new AbortController();
			const timeout = setTimeout(() => controller.abort(), AUTOCOMPLETE_TIMEOUT_MS);
			timeout.unref();
			const onClose = () => {
				if (!res.writableEnded) controller.abort();
			};
			res.on("close", onClose);
			try {
				const result = await getAtFileSuggestions(ctx.cwd, body.line, cursorCol, controller.signal);
				if (controller.signal.aborted || res.writableEnded || res.destroyed) return;
				json(res, 200, result);
			} finally {
				clearTimeout(timeout);
				res.off("close", onClose);
			}
			return;
		}

		if (pathname === "/api/messages" && req.method === "POST") {
			const body = await readJson(req);
			if (typeof body.text !== "string" || !body.text.trim()) {
				throw new HttpError(400, "Message text is required");
			}
			if (body.delivery !== undefined && body.delivery !== "steer" && body.delivery !== "followUp") {
				throw new HttpError(400, "Invalid delivery mode");
			}

			const onlyChatCommand = hasOnlyChatExtension(pi) ? parseOnlyChatCommand(body.text) : null;
			if (onlyChatCommand) {
				const prevEnabled = readOnlyChatEnabled(ctx);
				const wasIdle = ctx.isIdle();
				pi.sendUserMessage(body.text.trim(), { expandPromptTemplates: true });
				await new Promise<void>((resolve) => setImmediate(resolve));
				const status = getStatus(pi, ctx);
				syncOnlyChatTracking(ctx, status.onlychat);
				if (status.onlychat.enabled !== prevEnabled) {
					broadcast("status", status);
				}
				const notice = buildOnlyChatNotice(
					onlyChatCommand.arg,
					onlyChatCommand.rawArg,
					prevEnabled,
					status.onlychat,
					wasIdle,
				);
				json(res, 200, { ok: true, delivery: "command", status, notice });
				return;
			}

			let delivery = "immediate";
			if (ctx.isIdle()) {
				pi.sendUserMessage(body.text, { expandPromptTemplates: true });
			} else {
				const queuedDelivery: "steer" | "followUp" = body.delivery === "steer" ? "steer" : "followUp";
				delivery = queuedDelivery;
				pi.sendUserMessage(body.text, { deliverAs: queuedDelivery, expandPromptTemplates: true });
			}
			json(res, 202, { ok: true, delivery });
			return;
		}

		if (pathname === "/api/onlychat" && req.method === "POST") {
			if (!hasOnlyChatExtension(pi)) {
				throw new HttpError(404, "onlychat 扩展未加载");
			}
			const body = await readJson(req);
			const prevEnabled = readOnlyChatEnabled(ctx);
			let targetArg: "on" | "off" | "toggle" = "toggle";
			if (typeof body.enabled === "boolean") {
				targetArg = body.enabled ? "on" : "off";
			} else if (body.action === "on" || body.action === "off" || body.action === "toggle") {
				targetArg = body.action;
			} else if (body.enabled !== undefined || body.action !== undefined) {
				throw new HttpError(400, "无效的 onlychat 参数");
			}

			const wasIdle = ctx.isIdle();
			pi.sendUserMessage(`/onlychat ${targetArg}`, { expandPromptTemplates: true });
			await new Promise<void>((resolve) => setImmediate(resolve));
			const status = getStatus(pi, ctx);
			syncOnlyChatTracking(ctx, status.onlychat);
			if (status.onlychat.enabled !== prevEnabled) {
				broadcast("status", status);
			}
			const notice = buildOnlyChatNotice(targetArg, targetArg, prevEnabled, status.onlychat, wasIdle);
			json(res, 200, { ...status, notice });
			return;
		}

		if (pathname === "/api/clipboard-image" && req.method === "POST") {
			const bytes = await readRawBody(req, MAX_IMAGE_BYTES);
			if (bytes.length === 0) throw new HttpError(400, "图片内容为空");
			const ext = detectImageExtension(bytes);
			if (!ext) throw new HttpError(400, "仅支持 PNG、JPEG、GIF 或 WebP 图片");
			const filePath = await saveClipboardImage(bytes, ext);
			json(res, 200, { ok: true, path: filePath, ext, size: bytes.length });
			return;
		}

		if (pathname === "/api/clipboard-paste" && req.method === "POST") {
			const body = await readOptionalJson(req);
			const preferFilePathsOnly = Boolean(body.preferFilePathsOnly);
			const clipboard = getNativeClipboard();
			if (!clipboard) {
				json(res, 200, { ok: true, kind: "unavailable", text: "" });
				return;
			}
			const filePaths = await clipboard.getFilePaths?.().catch(() => null);
			if (Array.isArray(filePaths) && filePaths.length > 0) {
				if (filePaths.some((filePath) => /\p{Cc}/u.test(filePath))) {
					throw new HttpError(400, "剪贴板文件路径包含控制字符");
				}
				json(res, 200, { ok: true, kind: "paths", text: filePaths.join("\n"), paths: filePaths });
				return;
			}
			if (preferFilePathsOnly) {
				json(res, 200, { ok: true, kind: "none", text: "" });
				return;
			}
			const imageBytes = await clipboard.getImage().catch(() => null);
			if (imageBytes && imageBytes.length > 0) {
				const ext = detectImageExtension(imageBytes) ?? "png";
				const filePath = await saveClipboardImage(imageBytes, ext);
				json(res, 200, { ok: true, kind: "image", text: filePath, path: filePath });
				return;
			}
			const text = await clipboard.getText().catch(() => null);
			if (typeof text === "string" && text.length > 0) {
				json(res, 200, { ok: true, kind: "text", text });
				return;
			}
			json(res, 200, { ok: true, kind: "empty", text: "" });
			return;
		}

		if (pathname === "/api/abort" && req.method === "POST") {
			if (ctx.isIdle()) {
				json(res, 200, { ok: true, alreadyIdle: true });
				return;
			}
			ctx.abort();
			json(res, 202, { ok: true });
			return;
		}

		if (pathname === "/api/model" && req.method === "POST") {
			if (!ctx.isIdle()) throw new HttpError(409, "运行中不能切换模型");
			const body = await readJson(req);
			if (typeof body.provider !== "string" || typeof body.id !== "string" || !body.provider || !body.id) {
				throw new HttpError(400, "需要供应商和模型");
			}
			const catalog = getModelCatalog(ctx);
			const allowed = catalog.providers.some(
				(provider) => provider.id === body.provider && provider.models.some((model) => model.id === body.id),
			);
			if (!allowed) throw new HttpError(400, "模型不在当前可选范围内");
			if (ctx.model?.provider === body.provider && ctx.model.id === body.id) {
				json(res, 200, getStatus(pi, ctx));
				return;
			}
			const model = ctx.modelRegistry.find(body.provider, body.id);
			if (!model) throw new HttpError(400, "找不到该模型");
			const switched = await pi.setModel(model);
			if (!switched) throw new HttpError(400, "该供应商未配置认证");
			const status = broadcastStatus(ctx);
			json(res, 200, status);
			return;
		}

		if (pathname === "/api/thinking" && req.method === "POST") {
			if (!ctx.isIdle()) throw new HttpError(409, "运行中不能切换思考强度");
			const body = await readJson(req);
			if (typeof body.level !== "string" || !isThinkingLevel(body.level)) {
				throw new HttpError(400, "无效的思考强度");
			}
			if (!ctx.model) throw new HttpError(400, "当前没有模型");
			if (!supportedThinkingLevels(ctx.model).includes(body.level)) {
				throw new HttpError(400, "当前模型不支持该思考强度");
			}
			pi.setThinkingLevel(body.level as Parameters<ExtensionAPI["setThinkingLevel"]>[0]);
			const status = broadcastStatus(ctx);
			json(res, 200, status);
			return;
		}

		json(res, 404, { error: "Not found" });
	};

	const start = async (): Promise<boolean> => {
		if (server && publicUrl) return false;
		if (startPromise) {
			await startPromise;
			return false;
		}

		const epoch = ++lifecycleEpoch;
		const run = (async () => {
			const nextToken = randomBytes(32).toString("hex");
			const nextServer = createServer((req, res) => {
				void handleRequest(req, res).catch((error) => {
					if (res.headersSent) {
						res.end();
						return;
					}
					const status = error instanceof HttpError ? error.status : 500;
					json(res, status, { error: error instanceof Error ? error.message : "Internal server error" });
				});
			});

			try {
				const port = await listen(nextServer);
				if (epoch !== lifecycleEpoch) {
					await new Promise<void>((resolve) => nextServer.close(() => resolve()));
					return false;
				}
				token = nextToken;
				server = nextServer;
				publicUrl = `http://${HOST}:${port}/#token=${token}`;
				heartbeat = setInterval(() => {
					for (const client of clients) client.write(": keep-alive\n\n");
				}, 15_000);
				heartbeat.unref();
				return true;
			} catch (error) {
				nextServer.close();
				throw error;
			}
		})();

		startPromise = run;
		try {
			return await run;
		} finally {
			if (startPromise === run) startPromise = undefined;
		}
	};

	const stop = async () => {
		lifecycleEpoch += 1;
		const pendingStart = startPromise;
		if (pendingStart) {
			await pendingStart.catch(() => {});
		}
		if (heartbeat) clearInterval(heartbeat);
		heartbeat = undefined;
		stopOnlyChatWatcher();
		for (const client of clients) client.end();
		clients.clear();
		lastSyncedLeafId = undefined;
		lastSyncedOnlyChatKey = "";
		const previousServer = server;
		server = undefined;
		if (previousServer) {
			await new Promise<void>((resolve) => previousServer.close(() => resolve()));
		}
		token = "";
		publicUrl = "";
	};

	const publishStatus = (ctx: ExtensionContext, announce: boolean) => {
		if (!publicUrl) return;
		const port = new URL(publicUrl).port;
		if (ctx.mode === "tui") {
			const label = ctx.ui.theme.fg("dim", `Web :${port}`);
			const link = hyperlink(ctx.ui.theme.fg("dim", publicUrl), publicUrl);
			ctx.ui.setStatus("pi-pane", `${label} ${link}`);
		} else {
			if (ctx.mode === "rpc") {
				ctx.ui.setStatus("pi-pane", `Web :${port} ${publicUrl}`);
			}
			if (announce) console.error(`[pi-pane] ${publicUrl}`);
		}
	};

	const activate = async (ctx: ExtensionContext) => {
		const started = await start();
		if (!server || !publicUrl) return false;
		publishStatus(ctx, started);
		return started;
	};

	pi.on("session_start", async (_event, ctx) => {
		currentCtx = ctx;
		promptState.waiting = false;
		promptState.title = "";
		if (manuallyDisabled) return;

		try {
			const started = await activate(ctx);
			if (!started && server && currentCtx === ctx) {
				const snapshot = getSnapshot(pi, ctx);
				syncOnlyChatTracking(ctx, snapshot.onlychat);
				broadcast("ready", snapshot);
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (ctx.mode === "tui" || ctx.mode === "rpc") {
				ctx.ui.notify(`pi-pane: Failed to auto-start web mode (${message})`, "error");
			} else {
				console.error(`[pi-pane] Failed to auto-start web mode: ${message}`);
			}
		}
	});

	pi.on("session_shutdown", async (_event, ctx) => {
		promptState.waiting = false;
		promptState.title = "";
		ctx.ui.setStatus("pi-pane", undefined);
		await stop();
		currentCtx = undefined;
	});

	pi.registerCommand("pane", {
		description: "Toggle pi-pane web mode",
		handler: async (_args, ctx) => {
			currentCtx = ctx;
			if (server || startPromise) {
				manuallyDisabled = true;
				ctx.ui.setStatus("pi-pane", undefined);
				await stop();
				ctx.ui.notify("pi-pane: Web mode off", "info");
				return;
			}

			manuallyDisabled = false;
			await activate(ctx);
		},
	});

	pi.on("message_start", (event) => {
		if (shouldForwardMessage(event.message)) broadcast("message_start", { message: event.message });
	});
	pi.on("message_update", (event) => {
		if (shouldForwardMessage(event.message)) broadcast("message_update", { message: event.message });
	});
	pi.on("message_end", (event, ctx) => {
		if (shouldForwardMessage(event.message)) broadcast("message_end", { message: event.message });
		broadcast("usage", getUsageStats(ctx));
	});

	pi.on("tool_execution_start", (event) =>
		broadcast("tool_execution_start", {
			toolCallId: event.toolCallId,
			toolName: event.toolName,
			args: event.args,
		}),
	);
	pi.on("tool_execution_update", (event) =>
		broadcast("tool_execution_update", {
			toolCallId: event.toolCallId,
			toolName: event.toolName,
			args: event.args,
			partialResult: event.partialResult,
		}),
	);
	pi.on("tool_execution_end", (event) =>
		broadcast("tool_execution_end", {
			toolCallId: event.toolCallId,
			toolName: event.toolName,
			result: event.result,
			isError: event.isError,
			durationMs: event.durationMs,
		}),
	);

	pi.on("agent_start", (_event, ctx) => broadcastStatus(ctx, { idle: false }));
	pi.on("agent_settled", (event, ctx) => broadcastStatus(ctx, { idle: true, aborted: event.aborted }));
	pi.on("ui_prompt_start", (event, ctx) => {
		promptState.waiting = true;
		promptState.title = event.title || "";
		broadcastStatus(ctx);
	});
	pi.on("ui_prompt_end", (_event, ctx) => {
		promptState.waiting = false;
		promptState.title = "";
		broadcastStatus(ctx);
	});
	pi.on("model_select", (_event, ctx) => broadcastStatus(ctx));
	pi.on("thinking_level_select", (_event, ctx) => broadcastStatus(ctx));
	pi.on("session_info_changed", (_event, ctx) => broadcastStatus(ctx));
	pi.on("session_compact", (_event, ctx) => broadcast("usage", getUsageStats(ctx)));
	pi.on("session_tree", (_event, ctx) => {
		broadcast("usage", getUsageStats(ctx));
		broadcastStatus(ctx);
	});
}
