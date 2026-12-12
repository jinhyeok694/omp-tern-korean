/** Load with `omp models find … --no-extensions -e <this file>`. No model requests. */
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
// The extension degrades gracefully on missing internal modules. CI must notice that drift.
import { all } from "@oh-my-pi/pi-coding-agent/config/registry";
import { BUILTIN_SLASH_COMMANDS_INTERNAL } from "@oh-my-pi/pi-coding-agent/slash-commands/builtin-registry";
import * as tui from "@oh-my-pi/pi-tui";
import { TspConnection } from "@oh-my-pi/pi-tui/native/connection";
import korean from "../omp/index.ts";

export default function smoke(pi: ExtensionAPI): void {
	const before = TspConnection.prototype.send;
	korean(pi);
	if (typeof before !== "function" || TspConnection.prototype.send === before) throw new Error("TSP 번역이 연결되지 않았습니다");
	const setting = [...all()].find(setting => /[가-힣]/.test(setting.ui?.label ?? ""))?.ui;
	const command = BUILTIN_SLASH_COMMANDS_INTERNAL.find(command => /[가-힣]/.test(command.description ?? ""));
	if (!setting || !command) throw new Error("설정 또는 명령 번역을 찾을 수 없습니다");
	if (typeof tui.setNativeRenderingForTest === "function") {
		const label = setting.label;
		const description = command.description;
		tui.setNativeRenderingForTest(true);
		if (setting.label === label || command.description === description) throw new Error("네이티브 전환 후 원문이 복구되지 않았습니다");
		tui.setNativeRenderingForTest(false);
		if (setting.label !== label || command.description !== description) throw new Error("텍스트 모드 복귀 후 번역이 복구되지 않았습니다");
		console.error("omp-tern-korean: text → native → text OK");
	}
	// omp can exit successfully even if loading the extension failed. Require positive evidence.
	console.error("omp-tern-korean: smoke OK");
}
