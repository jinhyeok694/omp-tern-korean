import { describe, expect, test } from "bun:test";
import { collectSource, type SourceString } from "../scripts/extract-omp.ts";

function copy(source: string): string[] {
	const found = new Map<string, SourceString>();
	collectSource(found, "pi-coding-agent/src/ui/picker.tsx", source);
	return [...found.keys()];
}

describe("omp UI extraction", () => {
	test("ignores whole JSX class expressions, keeping titles, labels and text on the same nodes", () => {
		expect(copy(`
			<el key="pick this row" class={\`sg-row c\${index}\${split ? " split" : ""}\`} title={\`\${n} branches here\`}>
				<el className={cx("sg-fork edge", active && "pick selected")} text="Show graph" />
				<button confirmLabel="Install" style="ring wide" actions={{ click: \`tan.\${key}=\${id}\` }} />
			</el>;
			const info = { key: "Saved in", id: "internal panel id" };
		`)).toEqual(["{0} branches here", "Show graph", "Install", "Saved in"]);
	});

	test("separates span text and translated rows from style tokens, including indirect styles", () => {
		expect(copy(`
			const styles = { fn: "mono syntaxFunction", active: "accent strong", failed: "error del" };
			const status = active ? "dim mono" : "muted strong";
			<row><kbd keys={key} /><text spans={[{ t: "Rewind", s: "custom theme" }]} /></row>;
			span("Open link", "extra emphasis");
			theme.style("custom emphasis", "Roster");
			<text spans={[{ t: "Loading…", s: "dim em" }]} />;
			<text text="error code" />;
		`)).toEqual(["{0} Rewind", "Rewind", "Open link", "Roster", "Loading…", "error code"]);
	});

	test("keeps setting prose containing return, acronym labels and status reports outside UI directories", () => {
		const found = new Map<string, SourceString>();
		collectSource(found, "pi-coding-agent/src/tools/browser/settings.ts", `const a = { label: "Browser CDP URL", description: "Jobs return IDs." };`);
		collectSource(found, "pi-coding-agent/src/perf/report.ts", `function report() { return "No CPU samples recorded."; }`);
		collectSource(found, "pi-coding-agent/src/session/scheduled-prompts.ts", `function list() { return "No scheduled prompts."; }`);
		expect([...found.keys()]).toEqual(["Browser CDP URL", "Jobs return IDs.", "No CPU samples recorded.", "No scheduled prompts."]);
	});

	test("extracts the extension provider label without treating its module as UI", () => {
		const found = new Map<string, SourceString>();
		collectSource(found, "pi-coding-agent/src/discovery/agents.ts", `
			const DISPLAY_NAME = "Agent Dirs (.agent/.agents)";
			const INTERNAL = "Not a provider label";
		`);
		expect([...found.keys()]).toEqual(["Agent Dirs (.agent/.agents)"]);
	});

	test("filters internal keys and cache versions without removing messages containing identifiers", () => {
		expect(copy(`
			function key() { return \`assistant:\${time}:\${index}\`; }
			presentKeyedRow(ctx, \`stripped:\${time}:\${calls}\`, render);
			const cache = \`\${base}:openai-models-list-\${a}\${b}context-v10\`;
			const schema = { "budget?": '"off" | number' };
			db.prepare("SELECT project, kind FROM entries WHERE project IN (?, ?)");
			showStatus(\`Saved @s:\${name}\`);
			showError(\`Error: \${reason}\`);
			<text text="Unknown error" />;
		`)).toEqual(["Saved @s:{0}", "Error: {0}", "Unknown error"]);
	});
});
