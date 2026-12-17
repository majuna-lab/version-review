// 플러그인 입구: 명령(⌘P) · 파일 우클릭 메뉴 · 왼쪽 아이콘으로 발표 탭을 연다
import { Notice, Plugin, TFile } from "obsidian";
import { VIEW_TYPE, VersionReviewView } from "./view";
import { t } from "./i18n";
import { initPro, recheckIfDue } from "./pro";
import { VersionReviewSettings } from "./settings";

export default class VersionReviewPlugin extends Plugin {
	async onload() {
		// Pro 체험·키 상태는 플러그인 데이터(data.json)에, 키 기록은 이 기기 저장소에도. 켤 때 마지막 확인이 7일 넘었으면 한 번 다시 확인
		await initPro({ load: () => this.loadData(), save: (d) => this.saveData(d) }, (f) => this.register(f));
		this.app.workspace.onLayoutReady(() => void recheckIfDue());
		this.addSettingTab(new VersionReviewSettings(this.app, this));

		this.registerView(VIEW_TYPE, (leaf) => new VersionReviewView(leaf));

		// ⌘P 「Version Review: Open current note」 — md 문서가 열려 있을 때만 목록에 보임
		this.addCommand({
			id: "open-current-note",
			name: t.cmdOpen,
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!isMarkdown(file)) return false;
				if (!checking) void this.openReview(file);
				return true;
			},
		});

		// 파일 목록 우클릭 — md 파일에만 메뉴 추가
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (!isMarkdown(file)) return;
				menu.addItem((item) =>
					item
						.setTitle(t.menuOpen)
						.setIcon("presentation")
						.onClick(() => void this.openReview(file)),
				);
			}),
		);

		// 왼쪽 아이콘 — 지금 보고 있는 md 문서를 연다
		this.addRibbonIcon("presentation", t.ribbonOpen, () => {
			const file = this.app.workspace.getActiveFile();
			if (!isMarkdown(file)) {
				new Notice(t.openNoteFirst);
				return;
			}
			void this.openReview(file);
		});
	}

	// 새 탭에 발표 화면을 열고 그 탭으로 이동
	async openReview(file: TFile) {
		const leaf = this.app.workspace.getLeaf("tab");
		await leaf.setViewState({ type: VIEW_TYPE, active: true, state: { file: file.path } });
		await this.app.workspace.revealLeaf(leaf);
	}
}

function isMarkdown(file: unknown): file is TFile {
	return file instanceof TFile && file.extension === "md";
}
