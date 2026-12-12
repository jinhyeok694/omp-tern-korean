/**
 * `before_provider_request` exposes no turn purpose. In omp's runEphemeralTurn snapshot the
 * no-tools reminder immediately precedes the title fork or idle recap. Require both messages:
 * even an exact copy of a UI prompt in the conversation must not change an ordinary request.
 */
const SIDE_REMINDER = `<system-reminder>
Ephemeral side-channel turn; reuses current conversation context.
Tool catalog attached only to keep prompt cache warm; tools NOT available this turn.
Do NOT emit tool calls; reply plain text only. Tool calls discarded without execution.
</system-reminder>`;

// The three title-fork.md variants differ in the card instructions and output example.
const TITLE_START = `<title-request>
Session UI request, not from the user. Your main reply continues separately; NEVER start on the task here.
Name this session `;
const RECAP_START = `<recap>
User stepped away; returning. Recap: <40 words, 1–2 plain sentences, no markdown. Lead: overall goal, current task; then one next action. Skip: root-cause narrative, fix internals, secondary to-dos, em-dash tangents.
`;
const TITLE_LINE = "- Language: write the title in natural Korean (한국어). Keep product names, code identifiers and file names as written; the `code` attribute stays capital Latin letters or digits.";
const RECAP_LINE = "Language: write the recap in natural Korean (한국어), in polite 합니다체.";

function addInstruction(text: string): string | undefined {
	let close: string;
	let line: string;
	if (text.startsWith(TITLE_START) && text.trimEnd().endsWith(", or `<title/>`.\n</title-request>")) {
		close = "</title-request>";
		line = TITLE_LINE;
	} else if (text.startsWith(RECAP_START) && text.trimEnd().endsWith("\n</recap>")) {
		// recap-user.md can append a live goal, an active task, or both.
		const at = RECAP_START.length;
		if (!text.startsWith("</recap>", at) && !text.startsWith("Overall goal: ", at) && !text.startsWith("Active task: ", at)) return;
		close = "</recap>";
		line = RECAP_LINE;
	} else return;
	const at = text.indexOf(close);
	if (at !== text.lastIndexOf(close) || text.includes(line)) return;
	return `${text.slice(0, at)}${line}\n${text.slice(at)}`;
}

const MESSAGE_LIST_KEYS = ["messages", "input", "contents"] as const;
type ListKey = (typeof MESSAGE_LIST_KEYS)[number];
interface WireMessage {
	role?: string;
	type?: string;
	content?: unknown;
	parts?: unknown;
}

/** Only read the single text block omp sends. Never descend into tool results, images or metadata. */
function messageText(message: WireMessage, key: ListKey, reminder: boolean): string | undefined {
	// Gemini Interactions uses typed steps instead of roles. Other transports encode the
	// developer reminder as developer (Codex), system (Ollama), or user (e.g. Anthropic).
	const interaction = key === "input" && message.type === "user_input" && message.role === undefined;
	if (!interaction) {
		if (message.type !== undefined && message.type !== "message") return;
		if (message.role !== "user" && !(reminder && (message.role === "developer" || message.role === "system"))) return;
	}
	const content = key === "contents" ? message.parts : message.content;
	if (typeof content === "string" && key !== "contents" && !interaction) return content;
	if (!Array.isArray(content)) return;
	const part = content[0];
	if (typeof part?.text !== "string") return;
	if (part.type === undefined && key !== "input") {
		// Gemini GenerateContent and Bedrock Converse use bare { text } parts. Bedrock can
		// also attach a cache checkpoint after the final text.
		for (const field in part) if (field !== "text") return;
		if (key === "messages" && content.length === 2 && content[1]?.cachePoint?.type === "default") return part.text;
	} else if (key === "contents" || part.type !== (key === "input" && !interaction ? "input_text" : "text")) return;
	return content.length === 1 ? part.text : undefined;
}

/** Return a replacement only for a trailing UI request, leaving the original payload untouched. */
export function koreanizeRequest(payload: unknown): unknown {
	if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
	const body = payload as Partial<Record<ListKey, WireMessage[]>>;
	for (const key of MESSAGE_LIST_KEYS) {
		const list = body[key];
		if (!Array.isArray(list)) continue;
		const last = list.at(-1);
		if (!last) return;
		const text = messageText(last, key, false);
		if (!text?.startsWith("<title-request>") && !text?.startsWith("<recap>")) return;
		const reminder = list.at(-2);
		if (!reminder || messageText(reminder, key, true)?.trimEnd() !== SIDE_REMINDER) return;
		const next = addInstruction(text);
		if (next === undefined) return;
		const field = key === "contents" ? "parts" : "content";
		const content = last[field];
		const replacement = Array.isArray(content) ? content.with(0, { ...content[0], text: next }) : next;
		return { ...payload, [key]: list.with(-1, { ...last, [field]: replacement }) };
	}
}
