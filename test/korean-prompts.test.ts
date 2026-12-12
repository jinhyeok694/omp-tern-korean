import { describe, expect, test } from "bun:test";
import { koreanizeRequest } from "../omp/korean-prompts.ts";

// omp 19.5.1: side-channel-no-tools.md, title-fork.md (boring), recap-user.md.
const reminder = `<system-reminder>
Ephemeral side-channel turn; reuses current conversation context.
Tool catalog attached only to keep prompt cache warm; tools NOT available this turn.
Do NOT emit tool calls; reply plain text only. Tool calls discarded without execution.
</system-reminder>
`;
const title = `<title-request>
Session UI request, not from the user. Your main reply continues separately; NEVER start on the task here.
Name this session with a 3-6 word title for the user's goal, informed by the user's request and your reasoning so far.
- Title: imperative phrase built from the user's own key words: the feature, component, or error they name.
- No task to name (greeting, acknowledgement, gibberish)? Answer \`<title/>\`.
- No quotes, trailing punctuation, or explanation.
Output exactly one line: \`<title>Fix flaky park tests</title>\` (your own title), or \`<title/>\`.
</title-request>`;
const recap = `<recap>
User stepped away; returning. Recap: <40 words, 1–2 plain sentences, no markdown. Lead: overall goal, current task; then one next action. Skip: root-cause narrative, fix internals, secondary to-dos, em-dash tangents.
</recap>`;

const chat = (content: unknown, role = "user") => ({ role, content });
const anthropic = (text: string) => chat([{ type: "text", text }]);
const responses = (text: string, role = "user") => chat([{ type: "input_text", text }], role);
const google = (text: string) => ({ role: "user", parts: [{ text }] });
const interaction = (text: string) => ({ type: "user_input", content: [{ type: "text", text }] });

function requests(text: string) {
	return [
		{ messages: [anthropic(reminder), anthropic(text)] },
		{ messages: [chat(reminder, "system"), chat(text)] },
		{ messages: [chat([{ text: reminder }]), chat([{ text }, { cachePoint: { type: "default" } }])] },
		{ input: [responses(reminder, "developer"), responses(text)] },
		{ input: [responses(reminder), responses(text)] },
		{ contents: [google(reminder), google(text)] },
		{ input: [interaction(reminder), interaction(text)] },
	];
}

describe("koreanizeRequest", () => {
	for (const [name, text, language, close] of [
		["title", title, "한국어", "</title-request>"],
		["recap", recap, "합니다체", "</recap>"],
	] as const) {
		test(`adds just one ${name} instruction inside the last text in each provider format`, () => {
			for (const payload of requests(text)) {
				const original = JSON.stringify(payload);
				const once = koreanizeRequest(payload);
				const encoded = JSON.stringify(once);
				expect(encoded).toContain(language);
				expect(encoded.indexOf(language)).toBeLessThan(encoded.indexOf(close));
				expect(encoded.replace(/(?:- )?Language: [^\\]+\\n/, "")).toBe(original);
				expect(JSON.stringify(payload)).toBe(original);
				expect(koreanizeRequest(once)).toBeUndefined();
			}
		});

		test(`ignores even an exact ${name} template without an adjacent side-turn reminder`, () => {
			expect(koreanizeRequest({ messages: [chat(text)] })).toBeUndefined();
			expect(koreanizeRequest({ messages: [chat(reminder), chat("next"), chat(text)] })).toBeUndefined();
			expect(koreanizeRequest({ messages: [chat(reminder, "tool"), chat(text)] })).toBeUndefined();
			expect(koreanizeRequest({ messages: [chat(reminder), chat(text), chat("ok", "assistant")] })).toBeUndefined();
		});
	}

	test("keeps live recap fields, cache annotations, metadata and earlier messages intact", () => {
		const earlier = chat(title);
		const fields = "Overall goal: 문서 정리\nActive task: 설명 검토\n";
		const text = recap.replace("</recap>", `${fields}</recap>\n`);
		const cache_control = { type: "ephemeral" };
		const payload = { messages: [earlier, anthropic(reminder), { ...chat([{ type: "text", text, cache_control }]), metadata: title }] };
		const out = koreanizeRequest(payload) as { messages: [unknown, unknown, { content: { text: string; cache_control: unknown }[]; metadata: string }] };
		expect(out.messages[0]).toBe(earlier);
		expect(out.messages[1]).toBe(payload.messages[1]);
		expect(out.messages[2].metadata).toBe(title);
		expect(out.messages[2].content[0]!.cache_control).toBe(cache_control);
		expect(out.messages[2].content[0]!.text).toContain(`${fields}Language: `);
		expect(out.messages[2].content[0]!.text).toEndWith("</recap>\n");
		expect(koreanizeRequest(out)).toBeUndefined();
	});

	test("does not rewrite ordinary messages, quoted templates, code, or other side turns", () => {
		for (const text of [
			"fix the bug", "</title-request>", "</recap>", "<title-request>\nName this session.\n</title-request>",
			"<recap>\nUser stepped away.\n</recap>", `Explain this:\n${title}`, `> ${recap}`, `\`\`\`xml\n${title}\n\`\`\``,
			`const str = ${JSON.stringify(recap)};`, `${title}\nWhat is this?`, `${recap}\n${recap}`,
		]) {
			for (const payload of requests(text)) expect(koreanizeRequest(payload)).toBeUndefined();
		}
	});

	test("rejects other roles, tool results, non-text and multi-part messages even on side turns", () => {
		for (const role of ["assistant", "tool", "system", "developer", "model", "function"]) {
			expect(koreanizeRequest({ messages: [chat(reminder), chat(title, role)] })).toBeUndefined();
			expect(koreanizeRequest({ input: [responses(reminder), responses(recap, role)] })).toBeUndefined();
		}
		for (const last of [
			{ content: title }, { role: "user", metadata: recap }, chat([{ type: "tool_result", content: title }]),
			chat([{ type: "image", text: recap }]), chat([{ type: "text", text: "explain" }, { type: "text", text: title }]),
		]) expect(koreanizeRequest({ messages: [chat(reminder), last] })).toBeUndefined();
		expect(koreanizeRequest({ input: [responses(reminder), { type: "function_call_output", output: recap }] })).toBeUndefined();
		expect(koreanizeRequest({ input: [interaction(reminder), { ...interaction(title), type: "model_output" }] })).toBeUndefined();
		expect(koreanizeRequest({ contents: [google(reminder), { role: "user", parts: [{ functionResponse: { text: title } }] }] })).toBeUndefined();
	});

	test("leaves malformed requests alone", () => {
		for (const payload of [null, [title], {}, { messages: [] }, { input: title }, { contents: [null] }, { messages: [chat(reminder), chat([null])] }]) {
			expect(koreanizeRequest(payload)).toBeUndefined();
		}
	});
});
