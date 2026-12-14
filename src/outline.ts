export interface OutlineRect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface OutlineText {
	string: string;
	confidence: number;
	rect?: OutlineRect;
}

export interface OutlineScrollExtent {
	seen: number;
	total: number;
}

export interface OutlineOcrBox {
	text: string;
	confidence: number;
	rect: OutlineRect;
}

export interface OutlineNode {
	ref: string;
	wireRef?: string;
	role: string;
	subrole: string;
	identifier: string;
	title: string;
	description: string;
	value: string;
	actions: string[];
	canPress: boolean;
	canFocus: boolean;
	canSetValue: boolean;
	canScroll: boolean;
	canIncrement: boolean;
	canDecrement: boolean;
	isTextInput: boolean;
	rect?: OutlineRect;
	focused: boolean;
	offscreen: boolean;
	pictureOnly: boolean;
	truncated: boolean;
	scrollExtent?: OutlineScrollExtent;
	text: OutlineText[];
	children: OutlineNode[];
	parent?: OutlineNode;
}

export interface Outline {
	lookId: string;
	root: OutlineNode;
	nodes: OutlineNode[];
	refToWireRef: Map<string, string>;
	wireRefToRef: Map<string, string>;
}

export interface LookImage {
	jpegBase64: string;
	mimeType?: "image/jpeg" | "image/png";
	width: number;
	height: number;
}

export interface LookWindow {
	windowId: number;
	rootRef?: string;
	kind?: string;
	framePoints: OutlineRect;
	scaleFactor: number;
	isModal: boolean;
	metadata?: Record<string, unknown>;
	role: string;
	subrole: string;
}

export interface LookResponse {
	lookId: string;
	capturedAt: number;
	window: LookWindow;
	image?: LookImage;
	outline: OutlineNode;
	timings: Record<string, number>;
	readText?: { requested?: "auto" | "always" | "never"; executed: boolean };
	parsedOutline?: Outline;
}

export interface OutlineSearchMatch {
	ref: string;
	role: string;
	label: string;
	actions: string[];
	path: string;
	matchReason?: "exact" | "prefix" | "substring" | "fuzzy" | "filter";
	score?: number;
	node: OutlineNode;
}

export type SerializedOutlineSearchMatch = Omit<OutlineSearchMatch, "node"> & { node?: never };

export interface FoldResult {
	text: string;
	renderedRefs: string[];
	nodeCount: number;
	fullUnfoldLineCount: number;
	truncated: boolean;
}

export type OutlineChange =
	| { type: "added"; ref: string; parent?: string; node: SerializedOutlineNode }
	| { type: "updated"; ref: string; path: string[]; fields: Partial<Omit<SerializedOutlineNode, "children">> }
	| { type: "removed"; ref: string; parent?: string };

export interface OutlineDiff {
	changes: OutlineChange[];
	changedNodeCount: number;
	fullNodeCount: number;
	useFullView: boolean;
	reason?: "root_replaced" | "change_budget_exceeded" | "identity_confidence_low";
}

export type SerializedOutlineNode = Omit<OutlineNode, "parent" | "children"> & { children: SerializedOutlineNode[] };

export interface SerializedOutline {
	lookId: string;
	root: SerializedOutlineNode;
}

export interface ControlsResult {
	text: string;
	renderedRefs: string[];
	controlCount: number;
	nodeCount: number;
	omittedUnlabeled: number;
	truncated: boolean;
}

export const INCIDENTAL_ACTIONS = new Set(["AXShowMenu", "AXScrollToVisible"]);

const DEFAULT_BUDGET = { maxDepth: 2, maxNodes: 150 };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function toString(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function toNumber(value: unknown, fallback = 0): number {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string") {
		const parsed = Number(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return fallback;
}

function toBoolean(value: unknown): boolean {
	return value === true;
}

function parseRect(raw: unknown): OutlineRect {
	const rect = isRecord(raw) ? raw : {};
	return {
		x: toNumber(rect.x),
		y: toNumber(rect.y),
		w: Math.max(0, toNumber(rect.w)),
		h: Math.max(0, toNumber(rect.h)),
	};
}

function parseText(raw: unknown): OutlineText[] {
	if (!Array.isArray(raw)) return [];
	return raw
		.map((item): OutlineText | undefined => {
			if (!isRecord(item)) return undefined;
			const string = toString(item.string);
			if (!string) return undefined;
			return {
				string,
				confidence: Math.max(0, Math.min(1, toNumber(item.confidence))),
				rect: parseRect(item.rect),
			};
		})
		.filter((item): item is OutlineText => Boolean(item));
}

function parseNode(raw: unknown, parent?: OutlineNode): OutlineNode {
	const record = isRecord(raw) ? raw : {};
	const wireRef = toString(record.ref) || undefined;
	const node: OutlineNode = {
		ref: "",
		wireRef,
		role: toString(record.role),
		subrole: toString(record.subrole),
		identifier: toString(record.identifier),
		title: toString(record.title),
		description: toString(record.description),
		value: toString(record.value),
		actions: Array.isArray(record.actions) ? record.actions.filter((value): value is string => typeof value === "string") : [],
		canPress: toBoolean(record.canPress),
		canFocus: toBoolean(record.canFocus),
		canSetValue: toBoolean(record.canSetValue),
		canScroll: toBoolean(record.canScroll),
		canIncrement: toBoolean(record.canIncrement),
		canDecrement: toBoolean(record.canDecrement),
		isTextInput: toBoolean(record.isTextInput),
		rect: parseRect(record.rect),
		focused: toBoolean(record.focused),
		offscreen: toBoolean(record.offscreen),
		pictureOnly: toBoolean(record.pictureOnly),
		truncated: toBoolean(record.truncated),
		scrollExtent: isRecord(record.scrollExtent)
			? { seen: Math.max(0, Math.trunc(toNumber(record.scrollExtent.seen))), total: Math.max(0, Math.trunc(toNumber(record.scrollExtent.total))) }
			: undefined,
		text: parseText(record.text),
		children: [],
		parent,
	};
	node.children = (Array.isArray(record.children) ? record.children : []).map((child) => parseNode(child, node));
	return node;
}

export function parseLookResponse(raw: unknown): LookResponse {
	const record = isRecord(raw) ? raw : {};
	const image = isRecord(record.image) ? record.image : undefined;
	const window = isRecord(record.window) ? record.window : {};
	const metadata = isRecord(window.metadata) ? window.metadata : undefined;
	const outline = buildOutline(toString(record.lookId), parseNode(record.outline));
	const readText = isRecord(record.readText) ? record.readText : undefined;
	const requestedReadText = readText?.requested === "auto" || readText?.requested === "always" || readText?.requested === "never" ? readText.requested : undefined;
	const look: LookResponse = {
		lookId: toString(record.lookId),
		capturedAt: toNumber(record.capturedAt, Date.now() / 1000),
		window: {
			windowId: Math.trunc(toNumber(window.windowId)),
			rootRef: toString(window.rootRef) || undefined,
			kind: toString(window.kind) || undefined,
			framePoints: parseRect(window.framePoints),
			scaleFactor: Math.max(1, toNumber(window.scaleFactor, 1)),
			isModal: toBoolean(window.isModal),
			metadata,
			role: toString(window.role),
			subrole: toString(window.subrole),
		},
		image: image ? {
			jpegBase64: toString(image.jpegBase64),
			mimeType: image.mimeType === "image/png" ? "image/png" : "image/jpeg",
			width: Math.max(1, Math.trunc(toNumber(image.width, 1))),
			height: Math.max(1, Math.trunc(toNumber(image.height, 1))),
		} : undefined,
		outline: outline.root,
		timings: isRecord(record.timings) ? Object.fromEntries(Object.entries(record.timings).map(([key, value]) => [key, toNumber(value)])) : {},
		readText: readText ? { requested: requestedReadText, executed: toBoolean(readText.executed) } : undefined,
		parsedOutline: outline,
	};
	if (!look.lookId) throw new Error("Helper returned a look without lookId.");
	return look;
}

function buildOutline(lookId: string, root: OutlineNode): Outline {
	const nodes: OutlineNode[] = [];
	const refToWireRef = new Map<string, string>();
	const wireRefToRef = new Map<string, string>();
	const queue = [root];
	let index = 0;
	while (index < queue.length) {
		const node = queue[index++];
		node.ref = `@e${nodes.length + 1}`;
		nodes.push(node);
		if (node.wireRef) {
			refToWireRef.set(node.ref, node.wireRef);
			wireRefToRef.set(node.wireRef, node.ref);
		}
		queue.push(...node.children);
	}
	return { lookId, root, nodes, refToWireRef, wireRefToRef };
}

export function nodeByRef(outline: Outline, ref: string): OutlineNode | undefined {
	return outline.nodes.find((node) => node.ref === ref || node.wireRef === ref);
}

export function outlineNodeLabel(node: OutlineNode): string {
	return node.title || node.description || node.value || node.identifier || node.text.map((item) => item.string).join(" ").trim();
}

function displayName(node: OutlineNode): string {
	const label = outlineNodeLabel(node);
	return `${node.role || "AXUnknown"}${node.subrole ? `/${node.subrole}` : ""}${label ? ` ${JSON.stringify(label)}` : ""}`;
}

export function outlineNodePath(node: OutlineNode): string {
	const parts: string[] = [];
	let current: OutlineNode | undefined = node;
	while (current) {
		parts.unshift(displayName(current));
		current = current.parent;
	}
	return parts.join(" ▸ ");
}

function countDescendants(node: OutlineNode): { total: number; roles: Map<string, number>; pictureOnly: number } {
	const roles = new Map<string, number>();
	let total = 0;
	let pictureOnly = 0;
	const visit = (current: OutlineNode) => {
		for (const child of current.children) {
			total += 1;
			if (child.pictureOnly) pictureOnly += 1;
			const role = child.pictureOnly ? "picture-only" : roleName(child.role);
			roles.set(role, (roles.get(role) ?? 0) + 1);
			visit(child);
		}
	};
	visit(node);
	return { total, roles, pictureOnly };
}

function roleName(role: string): string {
	const stripped = role.replace(/^AX/, "").toLowerCase();
	return stripped || "nodes";
}

function plural(count: number, singular: string): string {
	if (singular === "picture-only") return "picture-only";
	return `${singular}${count === 1 ? "" : "s"}`;
}

function foldedSummary(node: OutlineNode): string {
	const counts = countDescendants(node);
	const roleCounts = [...counts.roles.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, 4)
		.map(([role, count]) => `${count} ${plural(count, role)}`);
	const countText = `${counts.total}: ${roleCounts.join(", ") || "0 children"}`;
	const scroll = node.scrollExtent ? ` [scrollable ${node.scrollExtent.seen}/${node.scrollExtent.total}]` : "";
	return ` ▸ (${countText})${scroll}`;
}

function annotationText(node: OutlineNode): string {
	const annotations = [
		node.offscreen ? "offscreen" : undefined,
		node.pictureOnly ? "pictureOnly" : undefined,
		node.truncated ? "truncated" : undefined,
		node.scrollExtent ? `scrollable ${node.scrollExtent.seen}/${node.scrollExtent.total}` : undefined,
	].filter((item): item is string => Boolean(item));
	return annotations.length ? ` [${annotations.join(", ")}]` : "";
}

function lineForNode(node: OutlineNode, depth: number, folded: boolean): string {
	const actions = node.actions.length ? ` {${node.actions.join(",")}}` : "";
	return `${"  ".repeat(depth)}${node.ref} ${displayName(node)}${actions}${annotationText(node)}${folded ? foldedSummary(node) : ""}`;
}

function pathRefs(node: OutlineNode): string[] {
	const refs: string[] = [];
	let current: OutlineNode | undefined = node;
	while (current) {
		refs.unshift(current.ref);
		current = current.parent;
	}
	return refs;
}

function defaultUnfoldAnchors(outline: Outline): OutlineNode[] {
	return outline.nodes.filter((node) => node.truncated || node.focused || node.parent?.role === "AXSheet" || node.role === "AXSheet" || node.role === "AXDialog");
}

function defaultUnfoldRefs(outline: Outline): Set<string> {
	const refs = new Set<string>([outline.root.ref]);
	for (const node of defaultUnfoldAnchors(outline)) {
		for (const ref of pathRefs(node)) refs.add(ref);
		if (node.focused) for (const child of node.children) refs.add(child.ref);
	}
	return refs;
}

export function foldToBudget(outline: Outline, budget: Partial<typeof DEFAULT_BUDGET> = {}, unfoldPaths: string[] = []): FoldResult {
	const maxDepth = Math.max(0, Math.trunc(budget.maxDepth ?? DEFAULT_BUDGET.maxDepth));
	const maxNodes = Math.max(1, Math.trunc(budget.maxNodes ?? DEFAULT_BUDGET.maxNodes));
	const unfolded = defaultUnfoldRefs(outline);
	for (const ref of unfoldPaths) {
		const node = nodeByRef(outline, ref);
		if (!node) continue;
		for (const pathRef of pathRefs(node)) unfolded.add(pathRef);
		for (const child of node.children) unfolded.add(child.ref);
	}

	const lines: string[] = [];
	const renderedRefs: string[] = [];
	let truncated = false;
	const render = (node: OutlineNode, depth: number) => {
		if (lines.length >= maxNodes) {
			truncated = true;
			return;
		}
		const shouldUnfold = depth < maxDepth || unfolded.has(node.ref);
		const folded = node.children.length > 0 && !shouldUnfold;
		lines.push(lineForNode(node, depth, folded));
		renderedRefs.push(node.ref);
		if (folded) return;
		for (const child of node.children) render(child, depth + 1);
	};
	render(outline.root, 0);
	if (truncated) {
		const remaining = Math.max(0, outline.nodes.length - renderedRefs.length);
		lines.push(`… render budget reached: ${remaining} more nodes not shown; use search_ui or expand_ui(@eN)`);
	}
	return {
		text: lines.join("\n"),
		renderedRefs,
		nodeCount: outline.nodes.length,
		fullUnfoldLineCount: outline.nodes.length,
		truncated,
	};
}

export function isInteractiveControl(node: OutlineNode): boolean {
	if (node.pictureOnly) return false;
	return node.canPress || node.canSetValue || node.isTextInput || node.canIncrement || node.canDecrement || node.actions.some((action) => !INCIDENTAL_ACTIONS.has(action));
}

export function controlLine(node: OutlineNode): string {
	const label = outlineNodeLabel(node);
	const value = node.value && node.value !== label ? ` = ${JSON.stringify(node.value.length > 40 ? `${node.value.slice(0, 40)}…` : node.value)}` : "";
	const states = [node.focused ? "focused" : undefined, node.offscreen ? "offscreen" : undefined].filter(Boolean);
	return `${node.ref} ${roleName(node.role)} ${JSON.stringify(label)}${value}${states.length ? ` [${states.join(", ")}]` : ""}`;
}

function closestListedLabel(node: OutlineNode, listed: Set<OutlineNode>): string | undefined {
	for (let current = node.parent; current; current = current.parent) {
		if (listed.has(current)) return outlineNodeLabel(current);
	}
	return undefined;
}

export function renderInteractiveControls(outline: Outline, maxControls = DEFAULT_BUDGET.maxNodes): ControlsResult {
	const anchors = new Set(defaultUnfoldAnchors(outline));
	const insideAnchor = (node: OutlineNode): boolean => anchors.has(node) || (node.parent !== undefined && insideAnchor(node.parent));
	const listed = new Set<OutlineNode>();
	let omittedUnlabeled = 0;
	const visit = (node: OutlineNode) => {
		const label = outlineNodeLabel(node);
		const control = isInteractiveControl(node);
		if (control && !label && !node.isTextInput && !node.focused) omittedUnlabeled += 1;
		else if (node.focused || (control && label !== closestListedLabel(node, listed))) listed.add(node);
		for (const child of node.children) visit(child);
	};
	visit(outline.root);
	const rank = new Map([...listed].map((node) => [node, node.focused ? 0 : insideAnchor(node) ? 1 : 2]));
	const controls = [...listed].sort((a, b) => rank.get(a)! - rank.get(b)!);
	const shown = controls.slice(0, maxControls);
	const lines = shown.map(controlLine);
	const truncated = shown.length < controls.length;
	if (truncated) lines.push(`… render budget reached: ${controls.length - shown.length} more controls not shown; use search_ui or expand_ui(@eN)`);
	return { text: lines.join("\n"), renderedRefs: shown.map((node) => node.ref), controlCount: controls.length, nodeCount: outline.nodes.length, omittedUnlabeled, truncated };
}

function actionMatches(node: OutlineNode, action: string): boolean {
	const query = action.toLowerCase();
	if (query === "press" && node.canPress) return true;
	if (query === "focus" && node.canFocus) return true;
	if ((query === "setvalue" || query === "set_text" || query === "settext") && node.canSetValue) return true;
	if (query === "scroll" && node.canScroll) return true;
	if (query === "increment" && node.canIncrement) return true;
	if (query === "decrement" && node.canDecrement) return true;
	return node.actions.some((candidate) => candidate.toLowerCase().includes(query));
}

function normalizedSearchRole(value: string): string {
	return value.trim().toLowerCase().replace(/^ax/, "").replace(/[ _-]+/g, "");
}

function damerauLevenshtein(a: string, b: string): number {
	const rows = a.length + 1;
	const cols = b.length + 1;
	const matrix = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => i === 0 ? j : j === 0 ? i : 0));
	for (let i = 1; i < rows; i += 1) {
		for (let j = 1; j < cols; j += 1) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			matrix[i][j] = Math.min(matrix[i - 1][j] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j - 1] + cost);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) matrix[i][j] = Math.min(matrix[i][j], matrix[i - 2][j - 2] + 1);
		}
	}
	return matrix[a.length][b.length];
}

export function rankedTextMatch(values: string[], text: string): { reason: "exact" | "prefix" | "substring" | "fuzzy"; score: number } | undefined {
	const query = text.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 256);
	if (!query) return undefined;
	const candidates = values.map((value) => value.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 512)).filter(Boolean);
	if (candidates.some((value) => value === query)) return { reason: "exact", score: 1 };
	if (candidates.some((value) => value.startsWith(query) || value.split(/\W+/).some((token) => token.startsWith(query)))) return { reason: "prefix", score: 0.95 };
	if (candidates.some((value) => value.includes(query))) return { reason: "substring", score: 0.9 };
	let score = 0;
	for (const value of candidates) {
		for (const candidate of [value, ...value.split(/\W+/)]) {
			if (!candidate || candidate.length > 256) continue;
			score = Math.max(score, 1 - damerauLevenshtein(query, candidate) / Math.max(query.length, candidate.length));
		}
	}
	return score >= 0.72 ? { reason: "fuzzy", score } : undefined;
}

export function searchOutlineRanked(outline: Outline, text?: string, role?: string, capability?: string, limit = 12): { matches: OutlineSearchMatch[]; totalMatches: number } {
	const query = text?.trim();
	const roleQuery = role ? normalizedSearchRole(role) : undefined;
	const actionQuery = capability?.trim();
	const strong: Array<OutlineSearchMatch & { order: number }> = [];
	const fuzzy: Array<OutlineSearchMatch & { order: number }> = [];
	for (const [order, node] of outline.nodes.entries()) {
		if (roleQuery && normalizedSearchRole(node.role) !== roleQuery) continue;
		if (actionQuery && !actionMatches(node, actionQuery)) continue;
		const label = outlineNodeLabel(node);
		const match = query ? rankedTextMatch([label, node.identifier, node.title, node.description, node.value, ...node.text.map((item) => item.string)], query) : undefined;
		if (query && !match) continue;
		const result = { ref: node.ref, role: node.role, label, actions: node.actions, path: outlineNodePath(node), matchReason: match?.reason ?? "filter" as const, score: match?.score ?? 1, node, order };
		(match?.reason === "fuzzy" ? fuzzy : strong).push(result);
	}
	const rank = { exact: 0, prefix: 1, substring: 2, filter: 3, fuzzy: 4 } as const;
	const sorted = [...strong.sort((a, b) => rank[a.matchReason!] - rank[b.matchReason!] || b.score! - a.score! || a.order - b.order)];
	const useFuzzy = sorted.length < limit;
	if (useFuzzy) sorted.push(...fuzzy.sort((a, b) => b.score! - a.score! || a.order - b.order));
	return { matches: sorted.slice(0, limit).map(({ order: _order, ...match }) => match), totalMatches: strong.length + (useFuzzy ? fuzzy.length : 0) };
}

export function searchOutline(outline: Outline, text?: string, role?: string, action?: string, limit = 50): OutlineSearchMatch[] {
	const query = text?.trim().toLowerCase();
	const roleQuery = role?.trim();
	const actionQuery = action?.trim();
	const matches: OutlineSearchMatch[] = [];
	for (const node of outline.nodes) {
		const label = outlineNodeLabel(node);
		// outlineNodeLabel short-circuits (title || description || value), so
		// list the fields individually too or a titled node's value/description
		// can never match.
		const haystack = [label, node.role, node.subrole, node.identifier, node.title, node.description, node.value, ...node.text.map((item) => item.string)].join(" ").toLowerCase();
		if (query && !haystack.includes(query)) continue;
		if (roleQuery && node.role !== roleQuery) continue;
		if (actionQuery && !actionMatches(node, actionQuery)) continue;
		matches.push({ ref: node.ref, role: node.role, label, actions: node.actions, path: outlineNodePath(node), node });
		if (matches.length >= limit) break;
	}
	return matches;
}

export function serializeOutlineSearchMatch(match: OutlineSearchMatch): SerializedOutlineSearchMatch {
	const { node: _node, ...serialized } = match;
	return serialized;
}

export function countOutlineNodes(root: OutlineNode): number {
	let count = 1;
	for (const child of root.children) count += countOutlineNodes(child);
	return count;
}

export function serializeOutline(outline: Outline): SerializedOutline {
	return { lookId: outline.lookId, root: serializeOutlineNode(outline.root) };
}

export function serializeOutlineNode(node: OutlineNode): SerializedOutlineNode {
	const { parent: _parent, children, ...rest } = node;
	return { ...rest, children: children.map(serializeOutlineNode) };
}

export function serializeOutlineNodeShallow(node: OutlineNode): SerializedOutlineNode {
	const { parent: _parent, children: _children, ...rest } = node;
	return { ...rest, children: [] };
}

export function restoreOutline(serialized: SerializedOutline): Outline {
	const nodes: OutlineNode[] = [];
	const refToWireRef = new Map<string, string>();
	const wireRefToRef = new Map<string, string>();
	const restoreNode = (raw: SerializedOutlineNode, parent?: OutlineNode): OutlineNode => {
		const node: OutlineNode = { ...raw, children: [], parent };
		nodes.push(node);
		if (node.wireRef) {
			refToWireRef.set(node.ref, node.wireRef);
			wireRefToRef.set(node.wireRef, node.ref);
		}
		node.children = raw.children.map((child) => restoreNode(child, node));
		return node;
	};
	const root = restoreNode(serialized.root);
	return { lookId: serialized.lookId, root, nodes, refToWireRef, wireRefToRef };
}

export function attachOutlineOCR(outline: Outline, boxes: OutlineOcrBox[]): number {
	const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
	const overlaps = (a?: OutlineRect, b?: OutlineRect): boolean => {
		if (!a || !b) return false;
		return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
	};
	const deepestParent = (node: OutlineNode, x: number, y: number): OutlineNode | undefined => {
		if (node.pictureOnly) return undefined;
		if (!node.rect || x < node.rect.x || y < node.rect.y || x > node.rect.x + node.rect.w || y > node.rect.y + node.rect.h) return undefined;
		for (let index = node.children.length - 1; index >= 0; index -= 1) {
			const found = deepestParent(node.children[index], x, y);
			if (found) return found;
		}
		return node;
	};
	let nextNumber = 0;
	for (const node of outline.nodes) nextNumber = Math.max(nextNumber, outlineRefNumber(node.ref));
	nextNumber += 1;
	let added = 0;
	for (const box of boxes) {
		const text = box.text.trim();
		const normalized = normalize(text);
		if (!normalized) continue;
		const duplicate = outline.nodes.some(node => {
			if (node.pictureOnly || !overlaps(node.rect, box.rect)) return false;
			return [node.title, node.description, node.value, ...node.text.map(item => item.string)]
				.some(label => normalize(label) === normalized);
		});
		if (duplicate) continue;
		const centerX = box.rect.x + box.rect.w / 2;
		const centerY = box.rect.y + box.rect.h / 2;
		const parent = deepestParent(outline.root, centerX, centerY) ?? outline.root;
		const node: OutlineNode = {
			ref: `@e${nextNumber++}`, wireRef: undefined,
			role: "AXImage", subrole: "", identifier: "", title: text, description: "", value: "",
			actions: [], canPress: false, canFocus: false, canSetValue: false, canScroll: false,
			canIncrement: false, canDecrement: false, isTextInput: false,
			rect: { ...box.rect }, focused: false, offscreen: false, pictureOnly: true, truncated: false,
			text: [], children: [], parent,
		};
		parent.children.push(node);
		outline.nodes.push(node);
		added += 1;
	}
	if (added) rebuildIndexes(outline);
	return added;
}

function outlineRefNumber(ref: string): number {
	const match = /^@e(\d+)$/.exec(ref);
	return match ? Number(match[1]) : 0;
}

function clearScopedRects(node: OutlineNode): void {
	// Scoped look geometry is in the scoped image's pixel space, not the full look.
	// Until helper-side act carries stable look geometry, grafted nodes are AX-only
	// for ref actions; coordinate fallback must re-observe the full window.
	node.rect = undefined;
	for (const text of node.text) text.rect = undefined;
	for (const child of node.children) clearScopedRects(child);
}

function rebuildIndexes(outline: Outline): void {
	outline.nodes = [];
	outline.refToWireRef = new Map();
	outline.wireRefToRef = new Map();
	const queue = [outline.root];
	let index = 0;
	while (index < queue.length) {
		const node = queue[index++];
		outline.nodes.push(node);
		if (node.wireRef) {
			outline.refToWireRef.set(node.ref, node.wireRef);
			outline.wireRefToRef.set(node.wireRef, node.ref);
		}
		queue.push(...node.children);
	}
}

function copyNodeFields(target: OutlineNode, source: OutlineNode, preserveWireRef = false): void {
	if (!preserveWireRef) target.wireRef = source.wireRef;
	target.role = source.role;
	target.subrole = source.subrole;
	target.identifier = source.identifier;
	target.title = source.title;
	target.description = source.description;
	target.value = source.value;
	target.actions = [...source.actions];
	target.canPress = source.canPress;
	target.canFocus = source.canFocus;
	target.canSetValue = source.canSetValue;
	target.canScroll = source.canScroll;
	target.canIncrement = source.canIncrement;
	target.canDecrement = source.canDecrement;
	target.isTextInput = source.isTextInput;
	target.rect = source.rect;
	target.focused = source.focused;
	target.offscreen = source.offscreen;
	target.pictureOnly = source.pictureOnly;
	target.truncated = false;
	target.scrollExtent = source.scrollExtent ? { ...source.scrollExtent } : undefined;
	target.text = source.text.map((text) => ({ ...text, rect: text.rect ? { ...text.rect } : undefined }));
}

function preserveUnreused(node: OutlineNode, parent: OutlineNode, used: Set<OutlineNode>): OutlineNode | undefined {
	if (used.has(node)) return undefined;
	node.parent = parent;
	node.children = node.children
		.map((child) => preserveUnreused(child, node, used))
		.filter((child): child is OutlineNode => Boolean(child));
	return node;
}

function cloneForGraft(source: OutlineNode, parent: OutlineNode, nextRef: () => string, reusableByWireRef: Map<string, OutlineNode>, used: Set<OutlineNode>): OutlineNode {
	const existing = source.wireRef ? reusableByWireRef.get(source.wireRef) : undefined;
	if (existing) used.add(existing);
	const oldChildren = existing?.children ?? [];
	const node: OutlineNode = existing ?? {
		...source,
		ref: nextRef(),
		children: [],
		parent,
		text: [],
		actions: [],
		scrollExtent: undefined,
	};
	copyNodeFields(node, source, Boolean(existing));
	node.parent = parent;
	const graftedChildren = source.children.map((child) => cloneForGraft(child, node, nextRef, reusableByWireRef, used));
	const preservedChildren = oldChildren
		.map((child) => preserveUnreused(child, node, used))
		.filter((child): child is OutlineNode => Boolean(child));
	node.children = [...graftedChildren, ...preservedChildren];
	return node;
}

export function graftScopedOutline(outline: Outline, targetRef: string, scoped: Outline): OutlineNode {
	const target = nodeByRef(outline, targetRef);
	if (!target) throw new Error(`Cannot graft scoped outline: target ${targetRef} is not in the current outline.`);
	const targetRect = target.rect ? { ...target.rect } : undefined;
	const reusableByWireRef = new Map<string, OutlineNode>();
	const collect = (node: OutlineNode) => {
		if (node.wireRef) reusableByWireRef.set(node.wireRef, node);
		for (const child of node.children) collect(child);
	};
	collect(target);
	let nextNumber = Math.max(...outline.nodes.map((node) => outlineRefNumber(node.ref)), 0) + 1;
	const nextRef = () => `@e${nextNumber++}`;
	const oldChildren = target.children;
	const used = new Set<OutlineNode>([target]);
	copyNodeFields(target, scoped.root, true);
	target.ref = targetRef;
	target.rect = targetRect;
	const graftedChildren = scoped.root.children.map((child) => cloneForGraft(child, target, nextRef, reusableByWireRef, used));
	const preservedChildren = oldChildren
		.map((child) => preserveUnreused(child, target, used))
		.filter((child): child is OutlineNode => Boolean(child));
	target.children = [...graftedChildren, ...preservedChildren];
	for (const child of target.children) clearScopedRects(child);
	rebuildIndexes(outline);
	return target;
}
