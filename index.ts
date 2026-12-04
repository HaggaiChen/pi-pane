import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { hyperlink } from "@earendil-works/pi-tui";

const HOST = "127.0.0.1";
const BASE_PORT = 31415;
const MAX_PORT_ATTEMPTS = 20;
const MAX_BODY_BYTES = 64 * 1024;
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

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
	let size = 0;
	const chunks: Buffer[] = [];
	for await (const chunk of req) {
		const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		size += buffer.length;
		if (size > MAX_BODY_BYTES) throw new HttpError(413, "Request body is too large");
		chunks.push(buffer);
	}

	try {
		const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new HttpError(400, "Invalid JSON body");
		return parsed as Record<string, unknown>;
	} catch (error) {
		if (error instanceof HttpError) throw error;
		throw new HttpError(400, "Invalid JSON body");
	}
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
	cost: { total: number };
};

function getUsageStats(ctx: ExtensionContext) {
	const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
	let latestCacheHitRate: number | undefined;
	let latestPrompt: { input: number; cacheRead: number; cacheWrite: number; total: number } | undefined;
	const addUsage = (usage: UsageLike) => {
		totals.input += usage.input;
		totals.output += usage.output;
		totals.cacheRead += usage.cacheRead;
		totals.cacheWrite += usage.cacheWrite;
		totals.cost += usage.cost.total;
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
	const provider = ctx.model ? ctx.modelRegistry.getProvider(ctx.model.provider) : undefined;
	const subscription = ctx.model
		? ctx.model.provider === "kimi-coding" ||
			(ctx.modelRegistry.isUsingOAuth(ctx.model) && provider?.auth.oauth?.isSubscription === true)
		: false;
	return {
		tokens: {
			input: totals.input,
			output: totals.output,
			cacheRead: totals.cacheRead,
			cacheWrite: totals.cacheWrite,
			total: totals.input + totals.output + totals.cacheRead + totals.cacheWrite,
		},
		cost: totals.cost,
		subscription,
		cacheHitRate: totals.cacheRead > 0 || totals.cacheWrite > 0 ? latestCacheHitRate ?? null : null,
		latestPrompt,
		context: {
			tokens: contextUsage?.tokens ?? null,
			contextWindow: contextUsage?.contextWindow ?? ctx.model?.contextWindow ?? 0,
			percent: contextUsage?.percent ?? null,
		},
	};
}

function getStatus(ctx: ExtensionContext) {
	return {
		idle: ctx.isIdle(),
		waitingForInput: promptState.waiting,
		promptTitle: promptState.waiting ? promptState.title || undefined : undefined,
		sessionId: ctx.sessionManager.getSessionId(),
		sessionName: ctx.sessionManager.getSessionName(),
		cwd: ctx.cwd,
		model: ctx.model ? { provider: ctx.model.provider, id: ctx.model.id } : null,
		thinkingLevel: ctx.thinkingLevel ?? null,
		models: getModelCatalog(ctx),
		usage: getUsageStats(ctx),
	};
}

function getSnapshot(ctx: ExtensionContext) {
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
	return { ...getStatus(ctx), messages };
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
	let token = "";
	let publicUrl = "";
	let heartbeat: NodeJS.Timeout | undefined;
	const clients = new Set<ServerResponse>();

	const broadcast = (event: string, data: unknown) => {
		for (const client of clients) writeSse(client, event, data);
	};

	const handleRequest = async (req: IncomingMessage, res: ServerResponse) => {
		const pathname = new URL(req.url ?? "/", `http://${HOST}`).pathname;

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
			req.on("close", () => clients.delete(res));
			writeSse(res, "ready", getSnapshot(ctx));
			return;
		}

		if (pathname === "/api/state" && req.method === "GET") {
			json(res, 200, getSnapshot(ctx));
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

			let delivery = "immediate";
			if (ctx.isIdle()) {
				pi.sendUserMessage(body.text);
			} else {
				const queuedDelivery: "steer" | "followUp" = body.delivery === "steer" ? "steer" : "followUp";
				delivery = queuedDelivery;
				pi.sendUserMessage(body.text, { deliverAs: queuedDelivery });
			}
			json(res, 202, { ok: true, delivery });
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
				json(res, 200, getStatus(ctx));
				return;
			}
			const model = ctx.modelRegistry.find(body.provider, body.id);
			if (!model) throw new HttpError(400, "找不到该模型");
			const switched = await pi.setModel(model);
			if (!switched) throw new HttpError(400, "该供应商未配置认证");
			const status = getStatus(ctx);
			broadcast("status", status);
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
			const status = getStatus(ctx);
			broadcast("status", status);
			json(res, 200, status);
			return;
		}

		json(res, 404, { error: "Not found" });
	};

	const start = async (ctx: ExtensionContext) => {
		if (server) return;
		token = randomBytes(32).toString("hex");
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
		server = nextServer;

		try {
			const port = await listen(nextServer);
			publicUrl = `http://${HOST}:${port}/#token=${token}`;
			heartbeat = setInterval(() => {
				for (const client of clients) client.write(": keep-alive\n\n");
			}, 15_000);
			heartbeat.unref();
		} catch (error) {
			server = undefined;
			nextServer.close();
			throw error;
		}
	};

	const stop = async () => {
		if (heartbeat) clearInterval(heartbeat);
		heartbeat = undefined;
		for (const client of clients) client.end();
		clients.clear();
		const previousServer = server;
		server = undefined;
		if (previousServer) {
			await new Promise<void>((resolve) => previousServer.close(() => resolve()));
		}
		publicUrl = "";
	};

	pi.on("session_start", (_event, ctx) => {
		currentCtx = ctx;
		promptState.waiting = false;
		promptState.title = "";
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
			if (server) {
				ctx.ui.setStatus("pi-pane", undefined);
				await stop();
				ctx.ui.notify("pi-pane: Web mode off", "info");
				return;
			}

			await start(ctx);
			const port = new URL(publicUrl).port;
			if (ctx.mode === "tui") {
				const label = ctx.ui.theme.fg("dim", `Web :${port}`);
				const link = hyperlink(ctx.ui.theme.fg("dim", publicUrl), publicUrl);
				ctx.ui.setStatus("pi-pane", `${label} ${link}`);
			} else {
				if (ctx.mode === "rpc") {
					ctx.ui.setStatus("pi-pane", `Web :${port} ${publicUrl}`);
				}
				console.error(`[pi-pane] ${publicUrl}`);
			}
		},
	});

	pi.on("message_start", (event) => broadcast("message_start", { message: event.message }));
	pi.on("message_update", (event) => broadcast("message_update", { message: event.message }));
	pi.on("message_end", (event, ctx) => {
		broadcast("message_end", { message: event.message });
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

	pi.on("agent_start", (_event, ctx) => broadcast("status", { ...getStatus(ctx), idle: false }));
	pi.on("agent_settled", (event, ctx) =>
		broadcast("status", { ...getStatus(ctx), idle: true, aborted: event.aborted }),
	);
	pi.on("ui_prompt_start", (event, ctx) => {
		promptState.waiting = true;
		promptState.title = event.title || "";
		broadcast("status", getStatus(ctx));
	});
	pi.on("ui_prompt_end", (_event, ctx) => {
		promptState.waiting = false;
		promptState.title = "";
		broadcast("status", getStatus(ctx));
	});
	pi.on("model_select", (_event, ctx) => broadcast("status", getStatus(ctx)));
	pi.on("thinking_level_select", (_event, ctx) => broadcast("status", getStatus(ctx)));
	pi.on("session_info_changed", (_event, ctx) => broadcast("status", getStatus(ctx)));
	pi.on("session_compact", (_event, ctx) => broadcast("usage", getUsageStats(ctx)));
	pi.on("session_tree", (_event, ctx) => broadcast("usage", getUsageStats(ctx)));
}
