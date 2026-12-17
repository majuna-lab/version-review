// 발표 화면(탭 하나). 시작 화면 → 표지 → 섹션들 → 끝 화면을 Enter·↓·휠로 넘김
// FileView 틀을 써서 문서 연결 · 탭 머리말 · 이름 바뀜 · 다시 켤 때 복원을 Obsidian에 맡김
// 단축키·휠은 이 탭 안에서만 받음 (다른 탭·편집기에서는 Obsidian 원래 동작)
import { App, FileView, Menu, Modal, Notice, Platform, Scope, TAbstractFile, TFile, WorkspaceLeaf, normalizePath, setIcon } from "obsidian";
import { Section, fmGet, markParts, parseName, splitFM, stops, toSections } from "./sections";
import { inlineToHtml, mdToHtml, resolveImages, sanitize } from "./render";
import { cellAt, mergedMarkdown, previousLink, toLines, wordMerge } from "./diff";
import { HL, LINE_SEL, addHighlight, cellKey, clearHighlights, lineEl, lineTextNodes, paintHighlights, paintRanges, remapHighlights } from "./highlight";
import { type Memo, cleanNote, memoInserts, memoRange, nextNo, pinFromShown, remapMemos, stripAll } from "./memo";
import { Cover, META, applyLine, lineTarget, mapOffset, rawOf, shownTextBefore } from "./edit";
import { fileText, markOld, marksText, nextVersion, withHighlights } from "./save";
import { MOD, t } from "./i18n";
import { FormatKind, formatEdit } from "./format";
import { TextHistory, kindOf } from "./textundo";
import { ProLockModal, onProChange, proAllowed, proState, stateText, touchPro } from "./pro";

export const VIEW_TYPE = "version-review";

const NEXT_KEYS = ["Enter", "ArrowDown", " ", "PageDown"];
const PREV_KEYS = ["ArrowUp", "Backspace", "PageUp"];
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ⌘S로 만든 새 파일을 열 때 이어받을 상태 (새 파일 경로 → 읽던 곳·저장 전 표지·표지 형광펜)
const afterSave = new Map<string, { cur: number; playing: boolean; coverPrev: Cover; coverHL: HL[] }>();

// 저장 안 한 수정 보관본 (vault별 저장소). text = 그때 파일 원문 — 파일이 그사이 바뀌었으면 줄 위치가 어긋나 쓰지 않음
type Draft = { text: string; work: string; cover: Cover; highlights: HL[]; hlDirty?: boolean; memos?: Memo[]; at: number }; // hlDirty: 12/1 전 보관본 (지금은 안 씀)

// 표시(형광펜·메모)를 비교하는 글자. 표지 형광펜은 파일에 못 넣으니 뺌
const marksKey = (hs: HL[], ms: Memo[]) =>
	JSON.stringify([
		hs.filter((a) => /^\d+$/.test(String(a.j)) || cellKey(String(a.j))).map((a) => `${a.j}\u0000${a.text}\u0000${a.occ}`).sort(),
		ms.map(({ n, note, s, e }) => ({ n, note, s, e })),
	]);

// 메모 달 구간: 화면 줄(표면 칸) 글자 R 안의 [a, b)
type ShownSpan = { j: number | string; R: string; a: number; b: number };

// 고친 게 있을 때 Esc·「끝내기」 확인 창: ↑↓·Tab으로 고르고 Enter, Esc = 계속 보기
class ExitModal extends Modal {
	private picked: "save" | "discard" | null = null;
	constructor(app: App, private onPick: (a: "save" | "discard") => void) {
		super(app);
	}
	onOpen() {
		this.modalEl.addClass("vr-exit");
		this.titleEl.setText(t.exitTitle);
		const box = this.contentEl.createDiv({ cls: "vr-exit-btns" });
		const items = [["save", t.exitSave], ["discard", t.exitDiscard], ["stay", t.exitStay]] as const;
		const bs = items.map(([a, label]) => {
			const b = box.createEl("button", { text: label });
			b.onclick = () => {
				if (a !== "stay") this.picked = a;
				this.close();
			};
			return b;
		});
		let sel = 0;
		const select = (k: number) => {
			sel = (k + bs.length) % bs.length;
			bs.forEach((b, i) => b.toggleClass("mod-cta", i === sel));
			bs[sel]?.focus();
		};
		// 마우스를 실제로 움직일 때만 선택 (창이 뜬 자리에 포인터가 있어도 기본 선택이 바뀌지 않게)
		bs.forEach((b, i) => (b.onmousemove = () => sel !== i && select(i)));
		this.scope.register([], "ArrowDown", () => (select(sel + 1), false));
		this.scope.register([], "ArrowUp", () => (select(sel - 1), false));
		this.scope.register([], "Tab", () => (select(sel + 1), false));
		this.scope.register(["Shift"], "Tab", () => (select(sel - 1), false));
		this.scope.register([], "Enter", (e) => {
			if (e.isComposing) return;
			bs[sel]?.click();
			return false;
		});
		this.contentEl.createDiv({ cls: "vr-exit-hint", text: t.exitHint });
		select(0);
	}
	onClose() {
		this.contentEl.empty();
		if (this.picked) this.onPick(this.picked);
	}
}

// 사람이 친 입력이면 InputEvent(inputType 있음), 코드가 보낸 new Event("input")이면 아님
const isInputEvent = (e: Event): e is InputEvent => "inputType" in e;

export class VersionReviewView extends FileView {
	// 파일 목록에서 다른 문서를 눌러도 이 발표 탭은 바뀌지 않음
	navigation = false;

	private startEl!: HTMLElement;
	private resumeEl!: HTMLElement;
	private draftEl!: HTMLElement;
	private proEl!: HTMLElement; // 시작 화면 Pro 체험 안내 한 줄
	private proAtOpen = true; // 이 문서를 열 때 Pro가 열려 있었으면 탭을 닫을 때까지 그대로 (회의 중 갑자기 잠기지 않게)
	private draftPath = ""; // 보관본 열쇠에 쓰는 문서 경로 (이름이 바뀌면 옮김)
	private draftOff = false; // 탭을 닫았거나 저장해서 이 파일 보관을 멈춤
	private playBtn!: HTMLButtonElement;
	private stageEl!: HTMLElement;
	private trackEl!: HTMLElement;
	private barEl!: HTMLElement;
	private hudEl!: HTMLElement;
	private countEl!: HTMLElement;
	private zoomEl!: HTMLElement;
	private zoomImg!: HTMLImageElement;
	private helpEl!: HTMLElement;

	private text = ""; // 문서 원문
	// 문서 상태 — 본문은 형광펜 ==를 뗀 글. base = 파일 그대로, work = 고치는 중 (고친 곳은 주황)
	private fm = "";
	private base = "";
	private work = "";
	private cover: Cover = { pre: "", type: "", topic: "", version: "", date: "" };
	private coverBase: Cover = { ...this.cover };
	private highlights: HL[] = [];
	private memos: Memo[] = []; // AI 메모 (파일의 %%>n%%…%%<n 메모%%를 뗀 것)
	// 메모는 바로 지금 파일에, 형광펜은 ⌘S 때 (글을 안 고쳤으면 새 버전 없이 지금 파일에). 글을 고치는 중이면 둘 다 ⌘S 때 새 버전에 (12/1 결정)
	private fileMarks: { highlights: HL[]; memos: Memo[] } = { highlights: [], memos: [] }; // 지금 파일에 들어 있는 표시
	private ownWrites = new Set<string>(); // 표시를 저장하며 쓴 파일 글 — 그 저장으로 온 「밖에서 바뀜」은 다시 불러오지 않음
	private marksChain: Promise<unknown> = Promise.resolve(); // 파일 쓰기는 한 번에 하나씩
	private memoEditing: { memo: Memo; isNew: boolean } | null = null; // 메모 카드에서 쓰는 중
	private cardMemo = new WeakMap<HTMLElement, Memo>(); // 메모 카드 → 그 메모 (자리 다시 잡을 때)
	private saved = false; // 방금 ⌘S로 저장한 버전을 보는 중 → 직전 버전 대비 바뀐 곳은 주황 밑줄
	private coverPrev: Cover | null = null; // 저장 전 표지 (저장 직후 표지에서 바뀐 곳 밑줄)
	private saving = false;
	private undoStack: { work: string; cover: Cover; highlights: HL[]; memos: Memo[] }[] = []; // ⌘Z: 섹션 수정·줄 수정 직전 상태 (형광펜 포함 — 고치다 지운 형광펜도 돌아오게)
	private editing = -1; // E로 섹션 전체 수정 중인 화면 섹션 번호
	private editChunk = -1; // 그 섹션이 본문에서 몇 번째 덩어리인지 (수정 중엔 화면 표식이 없어 시작 때 기억)
	private lineEditing: { j: number | string; head: string } | null = null; // 클릭해서 줄 수정 중
	private clickTimer = 0; // 형광펜 클릭: 한 번 클릭(지움)과 더블클릭(강조) 구분 (0.25초)
	private lineEditAt = 0; // 줄 수정 칸을 연 시각 — 곧바로 더블클릭이면 수정을 취소하고 강조로
	private justHl: { items: HL[] } | null = null; // 방금 드래그로 만든 형광펜 (바로 ⌘C면 취소)
	private prevText: string | null = null; // 직전 버전 본문 (frontmatter·형광펜 뺀 것). 없으면 비교 없음
	private prevFile: TFile | null = null;
	private legendEl!: HTMLElement;
	private cur = 0; // 지금 섹션 (0 = 표지, 마지막 = 끝 화면)
	private y = 0; // 트랙 위치
	private playing = false;
	private lastStops: number[] = [];
	private endSel = 0;
	private fontZoom = 1;
	// 휠
	private wheelAcc = 0;
	private wheelTimer = 0;
	private wheelLock = false;
	private edgeHold = false;
	// 아래 바
	private hudCur = -1;
	private hudTimer = 0;
	private hudNear = false;
	// 그림 크게 보기 배율·이동
	private zs = 1;
	private ztx = 0;
	private zty = 0;

	constructor(leaf: WorkspaceLeaf) {
		super(leaf);
		// ⌘S = 저장(save: 글을 고쳤으면 다음 버전, 형광펜만 바뀌었으면 지금 파일). Obsidian 「파일 저장」 단축키가 키를 먼저 가져가므로 이 탭 전용 단축키 범위(scope)에 등록
		// 이 탭이 앞에 있을 때만 걸리고, 수정 칸·섹션 수정 중이면 적용하고 저장. 다른 단축키는 Obsidian 원래대로
		this.scope = new Scope(this.app.scope);
		this.scope.register(["Mod"], "s", () => {
			void this.save();
			return false;
		});
		// ⌘B 굵게 · ⌘I 기울임 · ⌘K 링크 (Windows·Linux는 Ctrl) — Obsidian 편집기 단축키가 먼저 가져가므로 여기 등록
		// 수정 칸(줄 · E 섹션)에 글자 입력 위치가 있을 때만. 아니면 Obsidian 원래대로
		const kinds: [string, FormatKind][] = [["b", "bold"], ["i", "italic"], ["k", "link"]];
		for (const [k, kind] of kinds) {
			this.scope.register(["Mod"], k, (e) => {
				const ta = this.contentEl.doc.activeElement;
				if (e.isComposing || !ta?.instanceOf(HTMLTextAreaElement) || !this.contentEl.contains(ta) || !ta.matches(".vr-line-edit, .vr-editor")) return true;
				this.applyFormat(ta, kind);
				return false;
			});
		}
	}

	getViewType() {
		return VIEW_TYPE;
	}

	getIcon() {
		return "presentation";
	}

	async onOpen() {
		this.buildShell();
		// 문서가 밖에서 바뀌면(편집기에서 고침 등) 다시 그림
		this.registerEvent(
			this.app.vault.on("modify", (f: TAbstractFile) => {
				if (!(f instanceof TFile) || !this.file) return;
				if (f === this.file) void this.reload(f);
				else if (f === this.prevFile) void this.reload(this.file);
			}),
		);
		// 체험 시작·키 확인·잠김이 바뀌면 🔒 표시와 시작 화면 안내를 다시
		const off = onProChange(() => this.proMark());
		this.register(() => off());
		// 이 탭이 앞으로 오면 키를 받을 수 있게 초점
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				if (leaf === this.leaf) this.contentEl.focus({ preventScroll: true });
			}),
		);
	}

	async onLoadFile(file: TFile) {
		this.fontZoom = Number(this.app.loadLocalStorage("version-review:zoom")) || 1;
		this.contentEl.style.setProperty("--vr-z", String(this.fontZoom));
		const after = afterSave.get(file.path);
		afterSave.delete(file.path);
		this.saved = !!after;
		this.coverPrev = after ? after.coverPrev : null;
		this.loadDoc(await this.app.vault.cachedRead(file));
		if (after) this.highlights.push(...after.coverHL);
		this.draftPath = file.path;
		this.draftOff = false;
		this.proAtOpen = proAllowed();
		this.proMark();
		this.restoreDraft();
		await this.loadPrev(file, true);
		this.refresh();
		if (after?.playing) {
			// 저장 직후: 보던 섹션에서 그대로 계속
			this.playing = true;
			this.cur = Math.min(after.cur, this.count() - 1);
			this.y = this.stopsOf(this.cur)[0] ?? 0;
			this.startEl.addClass("vr-hide");
			this.place(false);
		} else {
			this.playing = false;
			this.cur = 0;
			this.y = this.stopsOf(0)[0] ?? 0;
			this.place(false);
			this.showStart();
		}
		this.contentEl.focus({ preventScroll: true });
	}

	async onUnloadFile() {
		this.closeDraft();
		this.trackEl?.empty();
		clearHighlights(this, this.contentEl.win);
	}

	async onClose() {
		this.closeDraft();
		clearHighlights(this, this.contentEl.win);
	}

	async onRename(file: TFile) {
		// 열린 수정 칸은 먼저 적용 — 안 그러면 아래 다시 그리기가 칸을 지우는 중에 blur가 또 다시 그려 removeChild 오류
		// E 섹션 글 상자도 같은 이유로 먼저 적용 (안 그러면 상자만 사라지고 입력하던 글을 잃음)
		if (this.lineEditing) this.finishLineEdit(true);
		if (this.editing >= 0) this.applyEdit();
		// 보관본을 새 경로로
		if (this.draftPath && this.draftPath !== file.path) {
			const d: unknown = this.app.loadLocalStorage(this.draftKey());
			this.app.saveLocalStorage(this.draftKey(), null);
			this.draftPath = file.path;
			if (d) this.app.saveLocalStorage(this.draftKey(), d);
		}
		this.startEl.querySelector(".vr-start-title")?.setText(file.basename);
		// 표지를 고치지 않았으면 새 이름으로
		if (!this.coverChanged()) {
			this.cover = this.coverOf(file);
			this.coverBase = { ...this.cover };
		}
		this.redraw();
	}

	// 문서 원문 → 본문·형광펜 위치·표지. 되돌리기 목록은 비움
	private loadDoc(text: string) {
		this.text = text;
		const { fm, body } = splitFM(text), s = stripAll(body);
		this.fm = fm;
		this.base = this.work = s.text;
		this.highlights = s.anchors;
		this.memos = s.memos;
		this.memoEditing = null;
		this.fileMarks = { highlights: s.anchors.map(({ j, text, occ }) => ({ j, text, occ })), memos: s.memos };
		this.undoStack = [];
		this.editing = -1;
		this.lineEditing = null;
		if (this.file) {
			this.cover = this.coverOf(this.file);
			this.coverBase = { ...this.cover };
		}
	}

	private coverOf(file: TFile): Cover {
		return { ...parseName(file.basename), version: fmGet(this.fm, "version"), date: fmGet(this.fm, "date") };
	}
	private coverChanged() {
		return JSON.stringify(this.cover) !== JSON.stringify(this.coverBase);
	}
	// 글(본문·표지)을 고쳤는지 — 고쳤으면 ⌘S로 새 버전
	private textDirty() {
		return this.work !== this.base || this.coverChanged();
	}
	// 표시(형광펜·메모)가 파일과 다른지
	private marksChanged() {
		return marksKey(this.highlights, this.memos) !== marksKey(this.fileMarks.highlights, this.fileMarks.memos);
	}
	// 저장하지 않은 수정·형광펜·메모·표지 변경이 있는지
	private isDirty() {
		return this.textDirty() || this.marksChanged();
	}

	// ── ⌘S · 끝 화면 「저장하기」 · 나가기 창 「저장하고 끝내기」 (12/1 결정)
	// 글을 고쳤으면 새 버전(형광펜·메모도 함께) · 형광펜만 바뀌었으면 새 버전 없이 지금 파일에
	private async save(): Promise<boolean> {
		if (this.editing >= 0) this.applyEdit(); // 열린 수정 칸부터 적용해야 글을 고쳤는지 알 수 있음
		if (this.lineEditing) this.finishLineEdit(true);
		if (this.textDirty() || !this.marksChanged()) return this.saveAs();
		if (!this.pro()) return false;
		const r = await this.writeMarks(true);
		if (r === "saved") new Notice(t.hlSaved, 2000);
		return r === "saved";
	}
	// 표시를 지금 파일에 씀. withHl = 보관 중인 형광펜도 넣을지 (⌘S만 true — 메모 저장은 파일에 있던 형광펜 그대로)
	// 결과: saved 지금 파일에 씀 · waiting 글을 고치는 중이라 ⌘S 때 함께 · failed 못 씀(표시는 화면에 남음)
	private writeMarks(withHl: boolean): Promise<"saved" | "waiting" | "failed"> {
		const run = async (): Promise<"saved" | "waiting" | "failed"> => {
			const file = this.file;
			if (!file) return "failed";
			if (this.textDirty()) return "waiting";
			const now = { highlights: withHl ? this.highlights.map(({ j, text, occ }) => ({ j, text, occ })) : this.fileMarks.highlights, memos: this.memos };
			if (marksKey(now.highlights, now.memos) === marksKey(this.fileMarks.highlights, this.fileMarks.memos)) return "saved";
			const was = this.text;
			const newText = marksText(was, this.base, this.fileMarks, now);
			const fail = () => {
				new Notice(t.marksSaveFailed, 6000);
				return "failed" as const;
			};
			if (newText == null) return fail();
			this.ownWrites.add(newText);
			try {
				await this.app.vault.process(file, (src) => {
					if (src.replace(/\r\n/g, "\n") !== was.replace(/\r\n/g, "\n")) throw new Error("changed");
					return newText;
				});
			} catch {
				this.ownWrites.delete(newText);
				return fail();
			}
			// 되돌리기 목록은 그대로 (⌘Z로 지운 형광펜을 살릴 수 있게) — loadDoc을 부르지 않음
			this.text = newText;
			this.fileMarks = now;
			this.keepDraft(); // 보관본 다시 (이제 고친 게 없으면 지움, 보관 중인 형광펜이 있으면 새 파일 글 기준으로)
			this.paint(); // 끝 화면 기본 선택 등 「고친 내용 있음」에 따른 표시
			return "saved";
		};
		const p = this.marksChain.then(run, run);
		this.marksChain = p;
		return p;
	}

	onResize() {
		this.relayout();
	}

	private async reload(file: TFile) {
		const text = await this.app.vault.read(file);
		if (this.ownWrites.delete(text)) return; // 표시 저장으로 온 바뀜 — 화면은 이미 그 상태 (쓰던 수정 칸을 지우지 않게)
		if (text !== this.text) {
			// 고친 내용이 있으면 덮지 않음 (밖에서 바뀐 내용은 파일에 그대로 있음)
			if (this.isDirty()) new Notice(t.changedOutside, 5000);
			else this.loadDoc(text);
		}
		await this.loadPrev(file, false);
		this.redraw();
		if (!this.playing) this.showResume();
	}

	// 직전 버전: frontmatter `previous` 링크를 Obsidian 링크 찾기로. 링크는 있는데 파일이 없으면 알림 후 비교 없이
	private async loadPrev(file: TFile, notify: boolean) {
		const link = previousLink(fmGet(splitFM(this.text).fm, "previous"));
		const f = link ? this.app.metadataCache.getFirstLinkpathDest(link, file.path) : null;
		this.prevFile = f && f !== file && f.extension === "md" ? f : null;
		this.prevText = this.prevFile ? stripAll(splitFM(await this.app.vault.cachedRead(this.prevFile)).body).text : null; // 메모 글은 「지운 말」로 안 나오게 뗌
		if (link && !this.prevFile && notify) new Notice(t.noPrevious, 4000);
	}

	// ── 화면 뼈대: 시작 화면 · 발표 영역 · 진행 막대 · 아래 바 · 크게 보기 · 단축키 카드
	private buildShell() {
		const root = this.contentEl;
		root.empty();
		root.addClass("vr-root");
		root.tabIndex = -1;

		this.stageEl = root.createDiv({ cls: "vr-stage" });
		this.trackEl = this.stageEl.createDiv({ cls: "vr-track" });
		this.barEl = root.createDiv({ cls: "vr-bar" });

		this.startEl = root.createDiv({ cls: "vr-start" });
		this.startEl.createEl("h1", { cls: "vr-start-title" });
		this.playBtn = this.startEl.createEl("button", { cls: "vr-play", text: "▶", attr: { "aria-label": t.playFromStart } });
		this.playBtn.onclick = () => this.start();
		this.resumeEl = this.startEl.createDiv({ cls: "vr-resume" });
		this.draftEl = this.startEl.createDiv({ cls: "vr-draft vr-hidden" });
		this.proEl = this.startEl.createDiv({ cls: "vr-pro-line vr-hidden" });
		const keys = this.startEl.createDiv({ cls: "vr-keys-min" });
		for (const [k, label] of [["Enter·↓", t.next], ["↑", t.prev], ["Esc", t.exit]] as const) {
			const s = keys.createSpan();
			k.split("·").forEach((x, i) => {
				if (i) s.appendText("·");
				s.createEl("kbd", { text: x });
			});
			s.appendText(` ${label}`);
		}
		const helpLink = this.startEl.createEl("button", { cls: "vr-link", text: t.allShortcuts });
		helpLink.createEl("kbd", { text: "?" });
		helpLink.onclick = () => this.toggleHelp(true);

		this.hudEl = root.createDiv({ cls: "vr-hud" });
		const hudHelp = this.hudEl.createEl("button", { cls: "vr-link", text: t.shortcutsLink });
		hudHelp.onclick = () => this.toggleHelp(true);
		this.countEl = this.hudEl.createSpan({ cls: "vr-count" });
		this.legendEl = this.hudEl.createSpan({ cls: "vr-legend" });

		// 접근성 이름은 숨긴 제목으로 연결 (aria-label을 쓰면 Obsidian이 마우스를 올릴 때 말풍선으로 띄움)
		const uid = Math.random().toString(36).slice(2, 8);
		this.zoomEl = root.createDiv({ cls: "vr-zoom", attr: { role: "dialog", "aria-modal": "true", "aria-labelledby": `vr-zoom-${uid}` } });
		this.zoomEl.createSpan({ cls: "vr-sr-only", text: t.zoomImage, attr: { id: `vr-zoom-${uid}` } });
		this.zoomImg = this.zoomEl.createEl("img", { attr: { alt: "" } });
		this.zoomEl.onclick = () => this.closeZoom();

		this.helpEl = root.createDiv({ cls: "vr-help", attr: { role: "dialog", "aria-modal": "true", "aria-labelledby": `vr-help-${uid}` } });
		this.helpEl.createSpan({ cls: "vr-sr-only", text: t.shortcuts, attr: { id: `vr-help-${uid}` } });
		this.buildHelp();
		this.helpEl.onclick = (e) => {
			if (e.target === this.helpEl) this.toggleHelp(false);
		};

		// 키: 이 탭에 초점이 있을 때만
		this.registerDomEvent(root, "keydown", (e) => this.onKey(e));
		this.registerDomEvent(root, "mousedown", (e) => {
			// 수정 칸 안을 누를 땐 초점을 뺏지 않음 (뺏으면 수정 칸이 닫힘)
			if (!(e.target as HTMLElement).closest("textarea")) root.focus({ preventScroll: true });
			// 방금 만든 형광펜의 남은 선택 영역은 다음 클릭 때 지움
			if (this.justHl && e.button !== 2) { // 오른쪽 클릭은 「메모 추가」에 써야 하니 남김
				this.justHl = null;
				root.win.getSelection()?.removeAllRanges();
			}
		});
		// 드래그 직후 ⌘C → 복사만 하고 방금 만든 형광펜은 취소
		this.registerDomEvent(root, "copy", () => {
			if (!this.justHl) return;
			const { items } = this.justHl;
			this.justHl = null;
			this.highlights = this.highlights.filter((a) => !items.includes(a));
			window.setTimeout(() => {
				root.win.getSelection()?.removeAllRanges();
				this.paint();
				new Notice(t.copied, 1500);
			});
		});
		// 휠: 긴 섹션 스크롤 · 끝에서 더 굴리면 다음/이전
		this.registerDomEvent(root, "wheel", (e) => this.onWheel(e), { passive: false });
		// 아래 바: 마우스가 아래 끝 60px 안에 오면 보임
		this.registerDomEvent(root, "mousemove", (e) => {
			const r = root.getBoundingClientRect();
			this.hudNear = e.clientY > r.bottom - 60 || !!(e.target as HTMLElement).closest?.(".vr-hud");
			this.hudSet();
		});
		this.registerDomEvent(root, "mouseleave", () => {
			this.hudNear = false;
			this.hudSet();
		});
		this.registerDomEvent(this.trackEl, "mouseup", (e) => this.onTrackUp(e));
		this.registerDomEvent(this.trackEl, "dblclick", (e) => this.onTrackDbl(e));
		this.registerDomEvent(this.trackEl, "contextmenu", (e) => this.onTrackMenu(e));
	}

	private buildHelp() {
		const card = this.helpEl.createDiv({ cls: "vr-help-card" });
		// 4번째 값 true = Pro 기능 (잠기면 🔒)
		const col = (title: string, rows: [string | { icon: string } | { ga: true }, string, string?, boolean?][]) => {
			const c = card.createDiv({ cls: "vr-help-col" });
			c.createEl("h4", { text: title });
			for (const [k, label, small, pro] of rows) {
				const row = c.createDiv({ cls: "vr-help-row" });
				const kEl = row.createSpan({ cls: "vr-help-k" });
				// 「 · 」로 이은 키는 따로따로 (한 칸에 몰면 줄이 꺾여 칸 밖으로 넘침)
				if (typeof k === "string") for (const one of k.split(" · ")) kEl.createEl("kbd", { text: one });
				else if ("ga" in k) kEl.createSpan({ cls: "vr-ga", text: t.gaSample });
				else setIcon(kEl, k.icon);
				const lab = row.createSpan({ text: label });
				if (pro) this.lockIcon(lab); // 기능 이름 바로 뒤에
				// 괄호로 시작하면 같은 줄에, 아니면 아랫줄에 작게
				if (small?.startsWith("(")) lab.createEl("small", { text: ` ${small}` });
				else if (small) lab.createEl("small", { cls: "vr-help-sub", text: small });
			}
		};
		col(t.colMove, [
			["Enter", t.hNext, t.hNextAlt],
			["↑", t.hPrev, t.hPrevAlt],
			[{ icon: "mouse" }, t.hWheel],
			[`${MOD}↑`, t.hTop],
			["Esc", t.hExit],
		]);
		col(t.colEdit, [
			[{ icon: "text-cursor-input" }, t.hClickEdit, t.hClickEditSub, true],
			["E", t.hEditSection, undefined, true],
			[`${MOD}B · ${MOD}I · ${MOD}K`, t.hFormat, t.hFormatSub, true],
			[{ icon: "message-square-plus" }, t.hMemo, t.hMemoSub, true],
			[`${MOD}Z`, t.hUndo, t.hUndoSub],
			[`${MOD}S`, t.hSave, t.hSaveSub, true],
		]);
		col(t.colView, [
			[{ icon: "highlighter" }, t.hDrag, t.hDragSub, true],
			[{ icon: "mouse-pointer-click" }, t.hDbl],
			[{ icon: "image" }, t.hImage, t.hImageSub],
			["D", t.hToggleOld],
			["+", t.hFont, t.hFontSub],
			[{ ga: true }, t.hChanged],
		]);
		const close = card.createEl("button", { cls: "vr-link vr-help-close", text: t.close });
		close.createEl("kbd", { text: "Esc" });
		close.onclick = () => this.toggleHelp(false);
	}

	// ── 섹션 그리기: 표지 + ## 섹션들 + 끝 화면
	private refresh() {
		const file = this.file;
		if (!file) return;
		// 직전 버전 → 파일 → 고치는 중 본문을 한 md로. 바뀐 곳에 <ins>·<del>, 줄 끝에 줄 번호 표식 <i data-l>
		const secs: Section[] = toSections(mergedMarkdown(this.prevText, this.base, this.work, this.saved ? "saved" : "chg"));
		// 표지 글자도 고친 부분은 주황(저장 직후는 주황 밑줄). 짧은 값(종류·버전·날짜)은 통째로, 원래 값을 바로 앞에 작게
		// 버전·날짜는 저장 때마다 바뀌므로 저장 직후 밑줄 없음
		const cv = (k: string) => {
			const now = esc(this.cover[k] ?? ""), base = esc(this.coverBase[k] ?? "");
			const prev = this.coverPrev?.[k] != null ? esc(this.coverPrev[k] ?? "") : null;
			const html = now !== base
				? META.includes(k) || k === "type"
					? `<del class="chg old">${base}</del><ins class="chg">${now}</ins>`
					: wordMerge(base, now, "chg").join("")
				: this.saved && !META.includes(k) && prev != null && prev !== now
					? k === "type" ? `<del class="saved old">${prev}</del><ins class="saved">${now}</ins>` : wordMerge(prev, now, "saved").join("")
					: now;
			return `${html}<i data-l="${k}"></i>`;
		};
		const meta = META.filter((k) => this.cover[k]);
		const html =
			`<section class="vr-sec" data-cover="1">` +
			(this.cover.type ? `<div class="vr-cover-type">${cv("type")}</div>` : "") +
			`<h1 class="vr-cover-title">${cv("topic")}</h1>` +
			(meta.length ? `<div class="vr-cover-meta">${meta.map((k) => `<span class="vr-cover-${k}">${cv(k)}</span>`).join(" · ")}</div>` : "") +
			`</section>` +
			secs
				.map(
					(s) =>
						`<section class="vr-sec">${s.title ? `<h2>${inlineToHtml(s.title)}</h2>` : ""}` +
						`<div class="vr-body">${mdToHtml(s.body)}</div></section>`,
				)
				.join("");
		this.trackEl.empty();
		this.trackEl.appendChild(sanitize(html));

		// 끝 화면 (버튼이라 살균 뒤에 직접 만듦)
		const end = this.trackEl.createEl("section", { cls: "vr-sec", attr: { "data-end": "1" } });
		end.createDiv({ cls: "vr-thanks", text: t.thanks });
		const btns = end.createDiv({ cls: "vr-end-btns" });
		// 기본 선택은 endDefault() 참고
		([["save", t.endSave, `(${MOD}S)`], ["top", t.endTop, `(${MOD}↑)`], ["exit", t.endExit, "(Esc)"]] as const).forEach(([act, label, sc], k) => {
			const b = btns.createEl("button", { text: `${label} `, attr: { "data-act": act } });
			b.createSpan({ cls: "vr-sc", text: sc });
			if (act === "save") this.lockIcon(b);
			b.onclick = (ev) => {
				ev.stopPropagation();
				this.endAction(act);
			};
			b.onmouseenter = () => this.selectEnd(k);
		});
		this.selectEnd(this.endDefault());

		// 넓은 표는 표 안에서 가로 스크롤
		this.trackEl.querySelectorAll(".vr-body table").forEach((tbl) => {
			const w = createDiv({ cls: "vr-tbl" });
			tbl.replaceWith(w);
			w.appendChild(tbl);
		});
		// 지운 내용만 남은 줄·표 행은 D(수정 전 내용 끄기) 때 줄째 숨김
		this.trackEl.querySelectorAll(".vr-body tr").forEach((tr) => {
			const cells = Array.from(tr.children).filter((c) => c.textContent?.trim());
			if (cells.length && cells.every((c) => c.querySelector(":scope > del") && !c.querySelector(":scope > ins, :scope > .now")))
				tr.addClass("vr-del-line");
		});
		this.trackEl.querySelectorAll(".vr-body li, .vr-body p").forEach((el) => {
			const c = el.cloneNode(true) as HTMLElement;
			c.querySelectorAll("del, ul, ol").forEach((d) => d.remove());
			if (el.querySelector(":scope > del") && !c.textContent?.trim()) el.addClass("vr-del-line");
		});
		// 더블클릭 강조 대상: 표 칸 하나 · 목록 한 줄 · 문단 · 표지 항목
		this.trackEl.querySelectorAll(".vr-body td, .vr-body th, .vr-body li, .vr-body p, .vr-cover-type, .vr-cover-title, .vr-cover-meta").forEach((el) => el.addClass("vr-emph-target"));
		this.legendEl.empty();
		if (this.prevText != null) {
			this.legendEl.createSpan({ cls: this.saved ? "vr-ga vr-saved-ga" : "vr-ga", text: t.gaSample });
			this.legendEl.appendText(this.saved ? t.legendSaved : t.legendChanged);
		}
		this.buildMemoCards();
		resolveImages(this.trackEl, this.app, file.path, () => this.relayout());
		this.paint();
	}

	private paint() {
		paintHighlights(this, this.trackEl, this.highlights);
		const shown = this.memoEditing?.isNew ? [...this.memos, this.memoEditing.memo] : this.memos;
		paintRanges("version-review-memo", this, this.contentEl.win, shown.map((m) => memoRange(this.trackEl, m).range).filter((r): r is Range => !!r));
		this.paintMemoOn(this.memoEditing?.memo ?? null);
		this.keepDraft(); // 고친 내용·형광펜이 바뀌면 그림을 다시 칠하므로 여기서 보관
	}

	// ── 저장 안 한 수정 보관: 고칠 때마다 보관 → 탭을 닫아도 다시 열면 그대로 이어짐. 원래대로 돌아가거나 저장하면 지움
	private draftKey() {
		return `version-review:draft:${this.draftPath}`;
	}
	private keepDraft() {
		if (!this.draftPath || this.draftOff) return;
		if (!this.isDirty()) {
			if (this.app.loadLocalStorage(this.draftKey()) != null) this.app.saveLocalStorage(this.draftKey(), null);
			return;
		}
		const d: Draft = {
			text: this.text,
			work: this.work,
			cover: { ...this.cover },
			highlights: this.highlights.map(({ j, text, occ }) => ({ j, text, occ })),
			memos: this.memos,
			at: Date.now(),
		};
		// 내용이 같으면 그대로 둠 (다시 그리기만 해도 「고친 시각」이 바뀌지 않게)
		const old = this.app.loadLocalStorage(this.draftKey()) as Draft | null;
		if (old && JSON.stringify({ ...old, at: 0 }) === JSON.stringify({ ...d, at: 0 })) return;
		this.app.saveLocalStorage(this.draftKey(), d);
	}
	// 불러온 직후: 보관본이 있고 파일이 그대로면 고친 상태로 이어 보기
	private restoreDraft() {
		const d = this.app.loadLocalStorage(this.draftKey()) as Draft | null;
		if (!d) return;
		if (d.text !== this.text) {
			this.app.saveLocalStorage(this.draftKey(), null);
			new Notice(t.draftStale, 6000);
			return;
		}
		this.work = d.work;
		this.cover = d.cover;
		this.highlights = d.highlights;
		if (d.memos) this.memos = d.memos;
	}
	// 탭을 닫거나 다른 파일로 바뀔 때: 열려 있는 수정 칸은 적용하고 보관
	private closeDraft() {
		if (this.draftOff || !this.draftPath) return;
		try {
			if (this.editing >= 0) this.applyEdit();
			if (this.lineEditing) this.finishLineEdit(true);
		} catch {
			// 화면이 이미 치워졌으면 적용 못 한 칸은 넘어감 (적용된 수정은 아래에서 보관)
		}
		this.keepDraft();
		if (this.isDirty()) new Notice(t.draftKept, 4500);
		this.draftOff = true;
	}
	// 고친 게 있으면 확인 창, 없으면 바로 끝내기
	private exitShow() {
		if (!this.isDirty()) return this.endShow();
		new ExitModal(this.app, (a) => {
			if (a === "save") void this.save().then((ok) => ok && this.endShow());
			else {
				// 저장 안 하고 끝내기: 파일 그대로로 되돌리고 보관본도 지움
				this.loadDoc(this.text);
				this.redraw();
				this.endShow();
			}
		}).open();
	}

	// 내용이 바뀐 뒤 다시 그리고, 읽던 위치를 그 섹션 안에 유지
	private redraw() {
		const keepY = this.y;
		this.refresh();
		this.cur = Math.min(this.cur, this.count() - 1);
		this.place(false);
		const st = this.stopsOf(this.cur);
		this.y = Math.max(st[st.length - 1] ?? 0, Math.min(st[0] ?? 0, keepY));
		this.place(false);
	}

	private count() {
		return this.trackEl.children.length;
	}
	private H() {
		return this.stageEl.clientHeight || window.innerHeight;
	}
	private secEl(i: number) {
		return this.trackEl.children[i] as HTMLElement | undefined;
	}
	private stopsOf(i: number) {
		return stops(this.secEl(i), this.H());
	}

	// 섹션 상태(지금·다음·지난)와 트랙 위치를 화면에 반영
	private place(anim = true) {
		this.trackEl.toggleClass("vr-anim", anim);
		Array.from(this.trackEl.children).forEach((el, i) => {
			const d = (el as HTMLElement).dataset;
			el.className =
				"vr-sec" + (d.end ? " vr-end" : "") + (d.cover ? " vr-cover" : "") +
				(i === this.cur ? " vr-cur" : i === this.cur + 1 ? " vr-next" : i === this.cur - 1 ? " vr-prev" : "");
		});
		this.trackEl.style.transform = `translate(-50%, ${this.y}px)`;
		this.lastStops = this.stopsOf(this.cur);
		const n = this.count() - 2; // 표지·「감사합니다」는 쪽수에서 제외
		if (this.playing && this.file) {
			const key = this.posKey();
			if (this.cur > 0 && this.cur <= n) this.app.saveLocalStorage(key, { cur: this.cur, title: this.secTitle(this.cur) });
			else if (this.cur > 0) this.app.saveLocalStorage(key, null);
		}
		this.countEl.setText(this.cur === 0 ? "" : this.cur <= n ? `${this.cur} / ${n}` : t.countEnd);
		this.barEl.style.width = `${n > 0 ? (Math.min(this.cur, n) / n) * 100 : 0}%`;
		if (this.cur !== this.hudCur) {
			this.hudCur = this.cur;
			if (this.playing) this.flashHud();
		}
		const H = this.H();
		Array.from(this.trackEl.children).forEach((el, i) => markParts(el as HTMLElement, i === this.cur, this.y, H));
	}

	private next() {
		const s = this.stopsOf(this.cur).find((v) => v < this.y - 10);
		if (s !== undefined) this.y = s;
		else if (this.cur < this.count() - 1) {
			this.cur++;
			this.y = this.stopsOf(this.cur)[0] ?? 0;
			if (this.atEnd()) this.selectEnd(this.endDefault());
		}
		this.place();
	}

	private prev() {
		const s = this.stopsOf(this.cur).slice().reverse().find((v) => v > this.y + 10);
		if (s !== undefined) this.y = s;
		else if (this.cur > 0) {
			this.cur--;
			const st = this.stopsOf(this.cur);
			this.y = st[st.length - 1] ?? 0;
		}
		this.place();
	}

	private goTop() {
		this.cur = 0;
		this.y = this.stopsOf(0)[0] ?? 0;
		this.place();
	}

	private atEnd() {
		return this.cur === this.count() - 1;
	}

	// ▶·Enter·↓ = 읽던 곳부터 이어서 (없으면 처음부터). 처음으로는 보는 중 ⌘↑
	private start() {
		const i = this.resumeIndex();
		this.cur = i;
		this.y = this.stopsOf(i)[0] ?? 0;
		this.playing = true;
		this.startEl.addClass("vr-hide");
		this.place(false);
	}

	private endShow() {
		this.playing = false;
		this.cur = 0;
		this.y = this.stopsOf(0)[0] ?? 0;
		this.place(false);
		this.showStart();
	}

	// ── Pro: 열 때 열려 있었거나 지금 열려 있으면 통과
	private proOpen() {
		return this.proAtOpen || proAllowed();
	}

	// Pro 기능 앞에서 부름. 통과면 체험 전일 때 체험 시작, 잠겼으면 잠김 창(키 넣기·구매하기)
	private pro(): boolean {
		if (this.proOpen()) {
			void touchPro();
			return true;
		}
		new ProLockModal(this.app, () => {
			this.proAtOpen = true;
			this.proMark();
		}).open();
		return false;
	}

	// 🔒 표시(단축키 카드·끝 화면)와 시작 화면 체험 안내
	private proMark() {
		this.contentEl.toggleClass("vr-locked", !this.proOpen());
		const s = proState();
		this.proEl?.toggleClass("vr-hidden", s.kind === "licensed");
		// 열 때 Pro였던 탭은 닫을 때까지 고칠 수 있음 → 「끝났어요」 아래에 알려 줌
		const keep = s.kind !== "licensed" && this.proAtOpen && !proAllowed();
		this.proEl?.setText(s.kind === "licensed" ? "" : keep ? `${stateText(s)}\n${t.proKeepTab}` : stateText(s));
	}

	private lockIcon(parent: HTMLElement) {
		const i = parent.createSpan({ cls: "vr-lock", attr: { "aria-hidden": "true" } });
		setIcon(i, "lock");
	}

	private showStart() {
		this.startEl.removeClass("vr-hide");
		this.proMark();
		this.startEl.querySelector(".vr-start-title")?.setText(this.file?.basename ?? "");
		this.showResume();
		// 저장 안 한 수정이 이어져 있으면 한 줄 안내
		const d = this.isDirty() ? (this.app.loadLocalStorage(this.draftKey()) as Draft | null) : null;
		this.draftEl.toggleClass("vr-hidden", !d);
		if (d) {
			const at = new Date(d.at), p = (n: number) => String(n).padStart(2, "0");
			this.draftEl.setText(t.draftResumed(`${at.getMonth() + 1}/${at.getDate()} ${p(at.getHours())}:${p(at.getMinutes())}`));
		}
	}

	// ── 읽던 위치: vault별 저장소에 문서마다 { 섹션 번호, 제목 }
	private posKey() {
		return `version-review:pos:${this.file?.path ?? ""}`;
	}

	private secTitle(i: number) {
		const h = this.secEl(i)?.querySelector("h2");
		return h ? (h.textContent ?? "").trim() : "";
	}

	private resumeIndex() {
		const p = this.app.loadLocalStorage(this.posKey()) as { cur?: number; title?: string } | null;
		if (!p) return 0;
		const n = this.count();
		for (let i = 1; i < n - 1; i++) if (p.title && this.secTitle(i) === p.title) return i;
		return p.cur && p.cur > 0 && p.cur < n - 1 ? p.cur : 0;
	}

	private showResume() {
		const i = this.resumeIndex();
		this.resumeEl.toggleClass("vr-hidden", !i);
		this.resumeEl.setText(i ? t.resumeFrom(this.secTitle(i) || t.sectionN(i), i, this.count() - 2) : "");
		this.playBtn.setAttribute("aria-label", i ? t.resume : t.playFromStart);
	}

	// ── 끝 화면 버튼: ↓·Tab으로 고르고 Enter로 실행
	private selectEnd(k: number) {
		const bs = Array.from(this.trackEl.querySelectorAll("[data-act]"));
		if (!bs.length) return;
		this.endSel = (k + bs.length) % bs.length;
		bs.forEach((b, i) => b.toggleClass("vr-sel", i === this.endSel));
	}

	// 기본 선택은 고친 게 있으면 「저장하기」, 없으면 「끝내기」 (Enter로 넘기다 같은 내용 새 버전이 생기지 않게)
	private endDefault() {
		return this.isDirty() ? 0 : 2;
	}

	private endAction(a: string) {
		if (a === "save") void this.save();
		else if (a === "top") this.goTop();
		else this.exitShow();
	}

	// ── 아래 바: 섹션이 바뀌면 1.5초 보임
	private hudSet() {
		this.hudEl.toggleClass("vr-show", this.playing && (this.hudNear || !!this.hudTimer));
	}
	private flashHud() {
		window.clearTimeout(this.hudTimer);
		this.hudTimer = window.setTimeout(() => {
			this.hudTimer = 0;
			this.hudSet();
		}, 1500);
		this.hudSet();
	}

	// ── 글자 크기 (+ − 0)
	private setZoom(z: number) {
		this.fontZoom = Math.round(Math.max(0.7, Math.min(1.8, z)) * 10) / 10;
		this.contentEl.style.setProperty("--vr-z", String(this.fontZoom));
		this.app.saveLocalStorage("version-review:zoom", this.fontZoom);
		new Notice(t.fontSize(Math.round(this.fontZoom * 100)), 1500);
		window.requestAnimationFrame(() => this.relayout());
	}

	// 창·탭 크기가 바뀌면 섹션 안에서 읽던 멈춤 위치를 유지
	private relayout() {
		if (!this.trackEl || !this.count()) return;
		if (this.setMarginMode()) this.placeAllCards(); // 탭 폭이 바뀌어 여백 칸이 생기거나 없어짐
		this.positionCards();
		const st = this.stopsOf(this.cur);
		const old = this.lastStops.length ? this.lastStops : st;
		let k = 0;
		old.forEach((v, i) => {
			if (Math.abs(v - this.y) < Math.abs((old[k] ?? 0) - this.y)) k = i;
		});
		this.y = st[Math.min(k, st.length - 1)] ?? 0;
		this.place(false);
	}

	// ── 단축키 카드
	private toggleHelp(on?: boolean) {
		const show = on ?? !this.helpEl.hasClass("vr-show");
		// 「닫기」를 마우스로 누르면 초점이 그 버튼에 있다가 카드와 함께 숨어 body로 빠짐 → 발표 키가 안 먹음. 닫을 때 탭으로 돌려줌
		const lost = !show && this.helpEl.contains(this.contentEl.doc.activeElement);
		this.helpEl.toggleClass("vr-show", show);
		if (lost) this.contentEl.focus({ preventScroll: true });
	}

	// ── 그림 크게 보기 (두 손가락 벌리기 = ctrl+휠로 1~8배, 두 손가락 밀기로 이동)
	private openZoom(img: HTMLImageElement) {
		this.zoomImg.src = img.src;
		this.zoomImg.alt = img.alt;
		this.zs = 1;
		this.ztx = this.zty = 0;
		this.zoomApply();
		this.zoomEl.addClass("vr-show");
		// 화면에 꽉 차게 (작은 그림·SVG도 크게). 원래 크기를 모르면 CSS 최대 크기만
		const nw = img.naturalWidth, nh = img.naturalHeight;
		const r = this.zoomEl.getBoundingClientRect();
		if (nw && nh) {
			const f = Math.min((r.width - 32) / nw, (r.height - 32) / nh);
			this.zoomImg.setCssStyles({ width: `${Math.round(nw * f)}px`, height: `${Math.round(nh * f)}px` });
		} else {
			this.zoomImg.setCssStyles({ width: "", height: "" });
		}
	}
	private closeZoom() {
		this.zoomEl.removeClass("vr-show");
	}
	private zoomApply() {
		this.zoomImg.style.transform = `translate(${this.ztx}px, ${this.zty}px) scale(${this.zs})`;
	}
	private zoomAt(ns: number, mx: number, my: number) {
		ns = Math.max(1, Math.min(8, ns));
		const r = this.zoomEl.getBoundingClientRect();
		const cx = mx - (r.left + r.width / 2), cy = my - (r.top + r.height / 2);
		this.ztx = cx - ((cx - this.ztx) * ns) / this.zs;
		this.zty = cy - ((cy - this.zty) * ns) / this.zs;
		this.zs = ns;
		if (this.zs === 1) this.ztx = this.zty = 0;
		this.zoomApply();
	}

	// ── 마우스: 드래그 → 형광펜 · 형광펜 클릭 → 지움 · 그림 클릭 → 크게 보기 · 흐린 섹션 → 이동 · 줄 클릭 → 그 줄 수정
	private onTrackUp(e: MouseEvent) {
		if (!this.playing || e.button !== 0 || this.editing >= 0) return;
		const target = e.target as HTMLElement;
		if (e.detail >= 2 || target.closest("textarea, button, .vr-memo-card")) return; // 더블클릭은 강조로, 수정 칸·버튼·메모 카드는 제외
		if (this.memoEditing) return; // 메모를 쓰는 중엔 다른 동작 안 함 (저장·취소로 끝냄)
		const sel = this.contentEl.win.getSelection();
		if (sel && sel.rangeCount && !sel.isCollapsed) {
			if (!this.proOpen()) return; // 잠겼으면 형광펜 없이 글자 선택만 (복사는 됨)
			// 여러 줄이면 줄마다 하나씩. 선택은 남겨 둠 → 바로 ⌘C 하면 복사만
			const items = addHighlight(this.trackEl, sel.getRangeAt(0));
			if (items.length) this.highlights.push(...items);
			this.justHl = { items };
			this.paint();
			return;
		}
		if (target.tagName === "IMG" && target.closest(".vr-cur")) {
			this.openZoom(target as HTMLImageElement);
			return;
		}
		// 형광펜 위 클릭도 다른 줄처럼 수정 칸 (12/1 사용자 결정: 실수로 지워지지 않게, 지우기는 오른쪽 클릭 메뉴)
		const pt = this.caretAt(e.clientX, e.clientY);
		// 흐린 섹션 클릭 → 그 섹션으로
		const sec = target.closest(".vr-sec");
		const idx = sec ? Array.from(this.trackEl.children).indexOf(sec) : -1;
		if (idx < 0) return;
		if (idx !== this.cur) {
			this.cur = idx;
			this.y = this.stopsOf(idx)[0] ?? 0;
			this.place();
			return;
		}
		// 그 자리에서 바로 수정 (기다리지 않음). 이어서 더블클릭이 오면 onTrackDbl이 취소하고 강조로 바꿈
		if (!pt) return;
		window.clearTimeout(this.clickTimer);
		if (this.pro()) {
			this.startLineEdit(target, pt.node, pt.offset);
			this.lineEditAt = Date.now();
		}
	}

	// ── AI 메모: 오른쪽 클릭 「메모 추가」 → 카드에 쓰고 Enter → 지금 파일에 바로 저장 (새 버전 안 만듦)
	// 메모 카드는 오른쪽 여백(워드·구글 문서처럼), 탭이 좁으면 구간 끝 줄 아래. 한 줄로 줄이고 「…」
	// 카드를 누르면 전문 + 고치기 · 지우기 (잠김이면 전문만 펼침) · 마우스를 올리면 그 구간을 진하게
	private buildMemoCards() {
		this.setMarginMode();
		this.memos.forEach((m) => {
			const el = memoRange(this.trackEl, m).endEl;
			if (!el) return;
			const card = createDiv({ cls: "vr-memo-card", attr: { role: "button", tabindex: "0", "data-n": String(m.n) } });
			card.createSpan({ cls: "vr-memo-no", text: String(m.n) });
			const label = card.createSpan({ cls: "vr-memo-text", text: m.note || t.memoNoText });
			label.id = `vr-memo-${Math.random().toString(36).slice(2, 8)}`;
			card.setAttr("aria-labelledby", label.id);
			card.title = `${m.note}\n${t.memoCardTip}`;
			const open = (ev: Event) => {
				ev.stopPropagation();
				ev.preventDefault();
				if (this.memoEditing || this.lineEditing || this.editing >= 0) return;
				if (!this.proOpen()) {
					// 잠김이어도 메모 읽기는 무료 — 전문만 펼침
					card.toggleClass("vr-memo-open", !card.hasClass("vr-memo-open"));
					this.positionCards();
					return;
				}
				if (!this.pro()) return;
				this.openMemoEditor(m, false);
			};
			card.addEventListener("click", open);
			card.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") open(ev);
			});
			this.hoverLinks(card, m);
			this.placeCard(el, m, card);
		});
		this.positionCards();
	}
	// 카드에 마우스·초점이 있으면 그 메모 구간을 진하게
	private hoverLinks(card: HTMLElement, m: Memo) {
		const on = () => this.paintMemoOn(m);
		const off = () => this.paintMemoOn(this.memoEditing?.memo ?? null);
		card.addEventListener("mouseenter", on);
		card.addEventListener("mouseleave", off);
		card.addEventListener("focusin", on);
		card.addEventListener("focusout", off);
	}
	private paintMemoOn(m: Memo | null) {
		const r = m ? memoRange(this.trackEl, m).range : null;
		paintRanges("version-review-memo-on", this, this.contentEl.win, r ? [r] : []);
	}

	// 오른쪽 여백 칸: 메모가 있고 탭이 넓을 때만 (좁으면 줄 아래). 바뀌었으면 true
	private setMarginMode(): boolean {
		const on = (this.memos.length > 0 || !!this.memoEditing) && this.stageEl.clientWidth >= 680 * this.fontZoom;
		const changed = this.contentEl.hasClass("vr-margin") !== on;
		this.contentEl.toggleClass("vr-margin", on);
		return changed;
	}
	// 카드 자리: 여백 칸이면 그 섹션 맨 끝(위치는 positionCards), 아니면 구간 끝 줄의 자기 글자 바로 뒤 (하위 목록보다 앞)
	private placeCard(el: HTMLElement, m: Memo, card: HTMLElement) {
		this.cardMemo.set(card, m);
		const sec = el.closest<HTMLElement>(".vr-sec");
		if (this.contentEl.hasClass("vr-margin") && sec) {
			sec.appendChild(card);
			return;
		}
		const key = m.e.text ? m.e.j : cellKey(m.e.j) ? cellKey(m.e.j)!.j : m.e.j;
		const mark = el.querySelector(`i[data-l="${key}"]`) ?? el.querySelector("i[data-l]");
		if (mark && mark.parentElement) mark.after(card);
		else el.appendChild(card);
	}
	private placeAllCards() {
		this.trackEl.querySelectorAll<HTMLElement>(".vr-memo-card").forEach((card) => {
			const m = this.cardMemo.get(card);
			const el = m ? memoRange(this.trackEl, m).endEl : null;
			if (m && el) this.placeCard(el, m, card);
		});
	}
	// 여백 칸 카드 높이: 메모 구간 첫 줄과 나란히. 겹치면 아래로 밀어 차례로 쌓음
	private positionCards() {
		if (!this.contentEl.hasClass("vr-margin")) return;
		this.trackEl.querySelectorAll<HTMLElement>(".vr-sec").forEach((sec) => {
			const cards = Array.from(sec.querySelectorAll<HTMLElement>(":scope > .vr-memo-card"));
			if (!cards.length) return;
			const top = sec.getBoundingClientRect().top;
			const want = cards.map((card) => {
				const m = this.cardMemo.get(card);
				const got = m ? memoRange(this.trackEl, m) : null;
				const box = got?.range?.getClientRects()[0] ?? got?.endEl?.getBoundingClientRect();
				return { card, y: box ? box.top - top : 0 };
			});
			want.sort((a, b) => a.y - b.y);
			let floor = 0;
			want.forEach(({ card, y }) => {
				const at = Math.max(y, floor);
				card.setCssProps({ "--vr-card-y": `${Math.round(at)}px` });
				floor = at + card.offsetHeight + 6;
			});
		});
	}

	private onTrackMenu(e: MouseEvent) {
		if (!this.playing || this.editing >= 0 || this.lineEditing || this.memoEditing) return;
		const target = e.target as HTMLElement;
		if (target.closest("textarea, button, .vr-memo-card") || !target.closest(".vr-cur")) return;
		const span = this.memoSpanFrom(target);
		const pt = this.caretAt(e.clientX, e.clientY);
		const hit = pt ? this.highlights.find((a) => a.range && a.range.isPointInRange(pt.node, pt.offset)) : undefined;
		if (!span && !hit) return; // 빈 곳은 원래 메뉴
		e.preventDefault();
		const menu = new Menu();
		if (span) menu.addItem((i) => i.setTitle(t.memoAdd).setIcon("message-square-plus").onClick(() => this.startMemo(span)));
		// 누른 자리의 형광펜 지우기 — ⌘Z로 되돌릴 수 있게 지우기 전 상태를 남김
		if (hit) menu.addItem((i) => i.setTitle(t.hlRemove).setIcon("eraser").onClick(() => {
			if (!this.pro()) return;
			const k = this.highlights.indexOf(hit);
			if (k < 0) return;
			this.pushUndo();
			this.highlights.splice(k, 1);
			this.paint();
		}));
		menu.showAtMouseEvent(e);
	}

	// 방금 끌어 칠한 형광펜이 있으면 그 구간, 없으면 누른 줄 전체
	private memoSpanFrom(target: HTMLElement): { s: ShownSpan; e: ShownSpan; hl: { items: HL[] } | null } | null {
		const shown = (j: number | string, text?: string, occ?: number): ShownSpan | null => {
			if (typeof j === "string" && !cellKey(j)) return null; // 표지 항목엔 메모 없음 (파일 본문이 아님)
			const el = lineEl(this.trackEl, j);
			if (!el) return null;
			const R = lineTextNodes(el).map((x) => x.textContent ?? "").join("");
			if (text != null) {
				let a = -1;
				for (let k = 0, p = -1; k <= (occ ?? 0); k++) { p = R.indexOf(text, p + 1); a = p; if (p < 0) break; }
				return a < 0 ? null : { j, R, a, b: a + text.length };
			}
			const a = R.length - R.trimStart().length, b = R.trimEnd().length;
			return a < b ? { j, R, a, b } : null;
		};
		const hl = this.justHl;
		if (hl && hl.items.length) {
			const f = hl.items[0]!, l = hl.items[hl.items.length - 1]!;
			const s = shown(f.j, f.text, f.occ), e = shown(l.j, l.text, l.occ);
			return s && e ? { s, e, hl } : null;
		}
		const hit = lineTarget(this.trackEl, target);
		const one = hit ? shown(hit.j) : null;
		return one ? { s: one, e: one, hl: null } : null;
	}

	private startMemo(span: { s: ShownSpan; e: ShownSpan; hl: { items: HL[] } | null }) {
		if (span.hl) {
			// 방금 칠한 형광펜은 취소 — 그 구간이 메모 구간
			const { items } = span.hl;
			this.justHl = null;
			this.highlights = this.highlights.filter((a) => !items.includes(a));
			this.contentEl.win.getSelection()?.removeAllRanges();
			this.paint();
		}
		if (!this.pro()) return;
		// 글을 고치는 중이어도 막지 않음 — 메모는 ⌘S 때 새 버전에 함께 저장 (12/1 결정)
		const lines = toLines(this.work);
		const pin = (x: ShownSpan, side: "s" | "e") => {
			const ck = cellKey(x.j), line = lines[ck ? ck.j : (x.j as number)] ?? "";
			const raw = ck ? (cellAt(line, ck.k)?.text ?? "") : line;
			return pinFromShown(x.j, x.R, raw, x.a, x.b, side, line);
		};
		this.openMemoEditor({ n: nextNo(this.memos), note: "", s: pin(span.s, "s"), e: pin(span.e, "e") }, true);
	}

	// 메모 쓰는 카드. Enter 저장 · Esc 취소 · (있던 메모) 지우기
	private openMemoEditor(memo: Memo, isNew: boolean) {
		this.closeMemoEditor();
		this.memoEditing = { memo, isNew };
		if (this.setMarginMode()) this.placeAllCards(); // 첫 메모면 여기서 여백 칸이 생김
		const el = memoRange(this.trackEl, memo).endEl;
		if (!el) {
			this.memoEditing = null;
			new Notice(t.memoSaveFailed, 5000);
			return;
		}
		const old = this.trackEl.querySelector<HTMLElement>(`.vr-memo-card[data-n="${memo.n}"]`);
		const card = createDiv({ cls: "vr-memo-card vr-memo-editing" });
		card.createSpan({ cls: "vr-memo-no", text: String(memo.n) });
		const box = card.createDiv({ cls: "vr-memo-box" });
		const ta = box.createEl("textarea", { cls: "vr-memo-input", attr: { rows: "1", spellcheck: "false", "aria-label": t.memoInputLabel, placeholder: t.memoPlaceholder } });
		ta.value = isNew ? "" : memo.note; // AI 이름은 안내 글(placeholder)로만 — 사람끼리 보는 메모도 쓸 수 있게
		const row = box.createDiv({ cls: "vr-memo-actions" });
		// (12/1 사용자 결정) 오른쪽 위 × = 닫기 · 아래 왼쪽 휴지통 = 지우기(있던 메모만) · 아래 오른쪽 저장
		const iconBtn = (parent: HTMLElement, cls: string, icon: string, label: string, fn: () => void) => {
			const b = parent.createEl("button", { cls: `${cls} clickable-icon`, attr: { "aria-label": label } });
			setIcon(b, icon);
			b.onclick = (ev) => { ev.stopPropagation(); fn(); };
		};
		iconBtn(card, "vr-memo-close", "x", t.memoClose, () => this.closeMemoEditor());
		if (!isNew) iconBtn(row, "vr-memo-del", "trash-2", t.memoDeleteLabel, () => void this.deleteMemo(memo));
		const save = row.createEl("button", { cls: "mod-cta vr-memo-save", text: t.memoSave });
		save.onclick = (ev) => { ev.stopPropagation(); void this.saveMemoEditor(ta); };
		box.createDiv({ cls: "vr-memo-hint", text: t.memoHint });
		if (old && !isNew) {
			old.replaceWith(card);
			this.cardMemo.set(card, memo);
		} else this.placeCard(el, memo, card);
		const fit = () => {
			ta.setCssProps({ "--vr-ta-h": "auto" });
			ta.setCssProps({ "--vr-ta-h": `${ta.scrollHeight}px` });
		};
		ta.addEventListener("input", () => {
			fit();
			this.positionCards(); // 글이 늘면 아래 카드를 밀어냄
		});
		ta.addEventListener("keydown", (ev) => {
			ev.stopPropagation();
			if (ev.isComposing) return; // 한글 조합 중 Enter는 무시
			if (ev.key === "Enter" && !ev.shiftKey) {
				ev.preventDefault();
				void this.saveMemoEditor(ta);
			} else if (ev.key === "Escape") {
				ev.preventDefault();
				this.closeMemoEditor();
			}
		});
		card.addEventListener("mouseup", (ev) => ev.stopPropagation());
		this.relayout();
		fit();
		this.positionCards();
		ta.focus({ preventScroll: true });
		ta.setSelectionRange(ta.value.length, ta.value.length);
		this.paint();
	}

	private closeMemoEditor() {
		if (!this.memoEditing) return;
		this.memoEditing = null;
		this.redraw();
		this.contentEl.focus({ preventScroll: true });
	}

	private async saveMemoEditor(ta: HTMLTextAreaElement) {
		const ed = this.memoEditing;
		if (!ed) return;
		const note = cleanNote(ta.value);
		if (!note || /^@\w+$/.test(note)) {
			new Notice(t.memoEmpty, 3000);
			return;
		}
		const next = ed.isNew ? [...this.memos, { ...ed.memo, note }] : this.memos.map((m) => (m === ed.memo ? { ...m, note } : m));
		await this.setMemos(next, t.memoSaved);
	}

	private async deleteMemo(memo: Memo) {
		await this.setMemos(this.memos.filter((m) => m !== memo), t.memoDeleted);
	}

	// 메모를 바꾸고 바로 저장 (12/1 결정). 글을 고치는 중이면 ⌘S 때 새 버전에 함께
	// 저장을 못 해도 메모는 화면에 남음 (⌘S로 새 버전에 넣을 수 있음)
	private async setMemos(next: Memo[], done: string) {
		this.memos = next;
		this.memoEditing = null;
		this.redraw();
		this.contentEl.focus({ preventScroll: true });
		const r = await this.writeMarks(false);
		if (r === "saved") new Notice(done, 1500);
		else if (r === "waiting") new Notice(t.memoWaiting, 4500);
	}

	private caretAt(x: number, y: number): { node: Node; offset: number } | null {
		const doc = this.contentEl.doc as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
		const at = (px: number) => {
			const p = doc.caretPositionFromPoint?.(px, y);
			if (p) return { node: p.offsetNode, offset: p.offset };
			const r = doc.caretRangeFromPoint?.(px, y);
			return r ? { node: r.startContainer, offset: r.startOffset } : null;
		};
		const pt = at(x);
		if (!pt) return null;
		// 줄 글자보다 오른쪽 빈 곳을 누르면 브라우저가 줄 맨 앞을 돌려줄 때가 있음(줄이 <ins> 같은 요소로 끝날 때)
		// → 그 줄에서 누른 높이에 있는 마지막 글자의 오른쪽 끝으로 다시 찾음
		const line = (pt.node.nodeType === 1 ? (pt.node as HTMLElement) : pt.node.parentElement)?.closest<HTMLElement>(LINE_SEL);
		if (!line || !this.trackEl.contains(line)) return pt;
		const w = doc.createTreeWalker(line, NodeFilter.SHOW_TEXT), rg = doc.createRange();
		let right = -Infinity;
		for (let n = w.nextNode(); n; n = w.nextNode()) {
			rg.selectNodeContents(n);
			for (const b of Array.from(rg.getClientRects())) if (b.width > 0 && y >= b.top && y <= b.bottom && b.right > right) right = b.right;
		}
		return right > -Infinity && x > right ? (at(right - 1) ?? pt) : pt;
	}

	// 더블클릭 강조: 항목 한 줄이 잠깐 커지고 굵어짐 (형광펜 위여도 지우지 않음)
	private onTrackDbl(e: MouseEvent) {
		window.clearTimeout(this.clickTimer);
		let target = e.target as HTMLElement;
		if (!this.playing) return;
		// 첫 클릭에 방금 연 줄 수정 칸(아직 안 고침)이면 취소하고 그 자리 줄을 강조
		const ta = target.closest<HTMLTextAreaElement>("textarea.vr-line-edit");
		if (ta && this.lineEditing && Date.now() - this.lineEditAt < 800 && ta.value === ta.defaultValue) {
			this.finishLineEdit(false);
			target = (this.contentEl.doc.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null) ?? target;
		}
		if (target.closest("textarea")) return;
		this.contentEl.win.getSelection()?.removeAllRanges();
		const el = target.closest<HTMLElement>(".vr-emph-target");
		if (!el) return;
		el.addClass("vr-emph");
		window.setTimeout(() => el.removeClass("vr-emph"), 2500);
	}

	// ── 바로 수정 (E): 지금 섹션 전체를 글 상자로
	// 화면 섹션 → 본문 섹션은 섹션 안 첫 줄 번호로 찾음 (직전 버전에만 있던 내용 때문에 순서가 어긋나지 않게)
	private workChunks() {
		const out: { start: number; lines: string[] }[] = [];
		this.work.split("\n").forEach((line, i) => {
			if (/^## /.test(line) || !out.length) out.push({ start: i, lines: [] });
			out[out.length - 1]!.lines.push(line);
		});
		return out;
	}
	private chunkOf(i: number) {
		const all = this.workChunks();
		const m = this.secEl(i)?.querySelector<HTMLElement>(".vr-body i[data-l], h2 i[data-l]");
		const j = m ? parseInt(m.dataset.l ?? "", 10) : NaN;
		const k = Number.isNaN(j) ? -1 : all.findIndex((c, n) => j >= c.start && j < (all[n + 1]?.start ?? Infinity));
		return { all, k };
	}

	private startEdit() {
		if (this.cur < 1 || this.atEnd()) return; // 표지·끝 화면은 줄 클릭으로
		if (!this.pro()) return;
		const { all, k } = this.chunkOf(this.cur);
		const ch = all[k];
		if (!ch) {
			new Notice(t.onlyDeleted, 3000);
			return;
		}
		this.editing = this.cur;
		this.editChunk = k;
		const sec = this.secEl(this.cur)!;
		sec.empty();
		sec.createEl("p", { cls: "vr-edit-tip", text: t.editTip });
		const ta = sec.createEl("textarea", { cls: "vr-editor", attr: { spellcheck: "false", "aria-label": t.editSectionLabel } });
		ta.value = ch.lines.join("\n").replace(/\n+$/, "");
		const fit = () => {
			ta.setCssProps({ "--vr-ta-h": "auto" });
			ta.setCssProps({ "--vr-ta-h": `${ta.scrollHeight}px` });
		};
		ta.addEventListener("input", fit);
		fit();
		ta.focus({ preventScroll: true });
		this.trackUndo(ta);
		this.y = this.stopsOf(this.cur)[0] ?? 0;
		this.place();
	}

	private applyEdit() {
		if (this.editing < 0) return;
		const ta = this.trackEl.querySelector<HTMLTextAreaElement>(".vr-editor");
		const all = this.workChunks(), ch = all[this.editChunk];
		this.editing = -1;
		if (ta && ch) {
			const trailing = (ch.lines.join("\n").match(/\n*$/) ?? [""])[0];
			ch.lines = (ta.value.replace(/\n+$/, "") + trailing).split("\n");
			const before = toLines(this.work), snap = this.snapshot();
			this.work = all.map((b) => b.lines.join("\n")).join("\n");
			if (toLines(this.work).join("\n") !== toLines(snap.work).join("\n")) this.pushUndo(snap);
			this.highlights = remapHighlights(this.highlights, before, toLines(this.work));
			this.memos = remapMemos(this.memos, before, toLines(this.work));
		}
		this.refresh();
		this.cur = Math.min(this.cur, this.count() - 1);
		this.y = this.stopsOf(this.cur)[0] ?? 0;
		this.place(false);
		this.contentEl.focus({ preventScroll: true });
	}

	// ── 클릭한 줄 하나만 수정 (Enter 적용 · Esc 취소 · 다른 곳 클릭하면 적용)
	private startLineEdit(target: HTMLElement, node: Node, offset: number) {
		if (this.editing >= 0 || this.lineEditing || !this.playing) return;
		const hit = lineTarget(this.trackEl, target);
		if (!hit || !hit.el.closest(".vr-cur")) return;
		const { head, content } = rawOf(this.work, this.cover, hit.j);
		const { text, n } = shownTextBefore(hit.el, node, offset);
		const caret = mapOffset(text, content, n);
		// 줄 자체 내용(하위 목록·수정 전 문장·안에 든 참고 줄 제외)을 수정 칸으로 바꿈
		const ta = createEl("textarea", { cls: "vr-line-edit", attr: { rows: "1", spellcheck: "false", "aria-label": t.editLineLabel } });
		ta.value = content;
		ta.defaultValue = content; // 처음 내용 (더블클릭 취소 때 고쳤는지 비교)
		const own = Array.from(hit.el.childNodes).filter(
			(x) => !(x.nodeType === 1 && ((x as HTMLElement).matches("ul, ol, .was") || (hit.el.tagName !== "SPAN" && (x as HTMLElement).matches(".vr-note")))),
		);
		own[0] ? hit.el.insertBefore(ta, own[0]) : hit.el.appendChild(ta);
		own.forEach((x) => x.remove());
		const fit = () => {
			ta.setCssProps({ "--vr-ta-h": "auto" });
			ta.setCssProps({ "--vr-ta-h": `${ta.scrollHeight}px` });
		};
		fit();
		ta.focus({ preventScroll: true });
		ta.setSelectionRange(caret, caret);
		this.trackUndo(ta);
		this.lineEditing = { j: hit.j, head };
		ta.addEventListener("input", fit);
		ta.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.isComposing) return; // 한글 조합 중 Enter는 무시
			if (e.key === "Enter" && !e.shiftKey) {
				e.preventDefault();
				this.finishLineEdit(true);
			} else if (e.key === "Escape") {
				e.preventDefault();
				this.finishLineEdit(false);
			}
		});
		ta.addEventListener("blur", () => this.finishLineEdit(true));
	}

	private finishLineEdit(apply: boolean) {
		if (!this.lineEditing) return;
		const ta = this.trackEl.querySelector<HTMLTextAreaElement>(".vr-line-edit");
		const { j, head } = this.lineEditing, snap = this.snapshot();
		this.lineEditing = null;
		if (apply && ta) {
			// 고친 줄(표 칸이면 칸 글) 기준 커서 — applyLine처럼 줄바꿈은 빈칸, 표 칸은 앞 빈칸을 뗌
			const before = ta.value.slice(0, ta.selectionEnd).replace(/\n/g, " ");
			const caret = cellKey(j) ? before.trimStart().length : head.length + before.length;
			const r = applyLine(this.work, this.cover, j, head, ta.value);
			this.work = r.work;
			this.cover = r.cover;
			this.highlights = remapHighlights(this.highlights, toLines(snap.work), toLines(this.work), caret); // 앞에 같은 글자를 넣어도 형광펜이 제자리에
			this.memos = remapMemos(this.memos, toLines(snap.work), toLines(this.work), caret);
			if (r.warn) new Notice(r.warn === "version" ? t.warnVersion : t.warnDate, 3000);
		}
		if (toLines(this.work).join("\n") !== toLines(snap.work).join("\n") || JSON.stringify(this.cover) !== JSON.stringify(snap.cover)) this.pushUndo(snap);
		this.redraw();
		this.contentEl.focus({ preventScroll: true });
	}

	// ── 다음 버전으로 저장 (⌘S): 열었던 문서와 같은 폴더에 새 파일 → 탭을 새 파일로 바꾸고 보던 곳에서 계속
	// 같은 이름 파일이 있으면 저장하지 않음. 이전 버전 status는 구버전으로
	private async saveAs(): Promise<boolean> {
		const file = this.file;
		if (this.saving || !file) return false; // 연달아 눌러도 한 번만
		if (!this.pro()) return false;
		this.saving = true;
		try {
			if (this.editing >= 0) this.applyEdit();
			if (this.lineEditing) this.finishLineEdit(true);
			const nv = nextVersion(this.fm, this.cover, this.coverBase, file.basename);
			if (nv.name === file.basename) {
				new Notice(t.sameName, 4500);
				return false;
			}
			const dir = file.parent && !file.parent.isRoot() ? file.parent.path + "/" : "";
			const path = normalizePath(`${dir}${nv.name}.md`);
			if (this.app.vault.getAbstractFileByPath(path) || (await this.app.vault.adapter.exists(path))) {
				new Notice(t.nameTaken(nv.name), 6000);
				return false;
			}
			const mi = memoInserts(toLines(this.work), this.memos); // 메모는 새 버전에도 그대로 (AI가 반영한 버전에서 지움)
			const { body, missed } = withHighlights(this.work, this.highlights, mi.ins);
			const created = await this.app.vault.create(path, fileText(nv.fm, body));
			// 저장했으니 보관본은 지우고, 탭을 바꿀 때 옛 파일로 다시 보관하지 않게 멈춤
			this.app.saveLocalStorage(this.draftKey(), null);
			this.draftOff = true;
			// 읽던 위치·표지 형광펜·저장 전 표지를 새 파일로 넘기고 탭을 새 파일로
			const oldKey = this.posKey();
			this.app.saveLocalStorage(`version-review:pos:${created.path}`, this.app.loadLocalStorage(oldKey));
			this.app.saveLocalStorage(oldKey, null);
			afterSave.set(created.path, {
				cur: this.cur,
				playing: this.playing,
				coverPrev: { ...this.coverBase },
				coverHL: this.highlights.filter((a) => typeof a.j === "string" && !cellKey(a.j)).map(({ j, text, occ }) => ({ j, text, occ })),
			});
			await this.leaf.setViewState({ type: VIEW_TYPE, active: true, state: { file: created.path } });
			// 이전 버전 status → 구버전 (탭을 바꾼 뒤에 해야 「밖에서 바뀜」 알림이 안 뜸)
			let old = "", oldFailed = false;
			try {
				let changed = false;
				await this.app.vault.process(file, (src) => {
					const u = markOld(src, t.oldStatus);
					changed = u !== src;
					return u;
				});
				if (changed) old = t.markedOld;
			} catch {
				old = t.markOldFailed;
				oldFailed = true;
			}
			const msg = t.savedAs(created.name) + old + (missed ? t.hlMissed(missed) : "") + (mi.missed ? t.memoMissed(mi.missed) : "");
			new Notice(msg, oldFailed || missed || mi.missed ? 8000 : 4500);
			return true;
		} catch (err) {
			new Notice(t.saveFailed(err instanceof Error ? err.message : String(err)), 5000);
			return false;
		} finally {
			this.saving = false;
		}
	}

	// ── 이전으로 (⌘Z): 섹션 수정·줄 수정 직전 상태로 한 단계씩
	private snapshot() {
		return { work: this.work, cover: { ...this.cover }, highlights: this.highlights.map(({ j, text, occ }) => ({ j, text, occ })), memos: this.memos };
	}
	private pushUndo(s = this.snapshot()) {
		this.undoStack.push(s);
		if (this.undoStack.length > 200) this.undoStack.shift();
	}
	private undo() {
		const s = this.undoStack.pop();
		if (!s) {
			new Notice(t.noMoreUndo, 2000);
			return;
		}
		const before = toLines(this.work);
		this.work = s.work;
		this.cover = s.cover;
		// 메모: 그때 있던 메모는 그때 자리 그대로, 그 뒤에 단·고친 메모는 되돌린 본문에 맞게 옮김 (지운 메모는 그대로 지운 채)
		// (12/1부터 글을 고치는 중에도 메모를 달 수 있어 그때 목록을 통째로 되살리면 새 메모를 잃음)
		const then = new Map(s.memos.map((m) => [`${m.n}\u0000${m.note}`, m]));
		const moved = remapMemos(this.memos, before, toLines(this.work));
		this.memos = this.memos.map((m, i) => then.get(`${m.n}\u0000${m.note}`) ?? moved[i] ?? m);
		// 지금 형광펜을 되돌린 본문에 맞게 옮기고, 그 수정 때문에 사라졌던 형광펜은 다시 살림 (수정 뒤에 칠한 형광펜은 그대로)
		const kept = remapHighlights(this.highlights, before, toLines(this.work));
		const has = new Set(kept.map((a) => `${a.j}\u0000${a.text}\u0000${a.occ}`));
		this.highlights = [...kept, ...s.highlights.filter((a) => !has.has(`${a.j}\u0000${a.text}\u0000${a.occ}`))];
		this.redraw();
		new Notice(t.undone, 1500);
	}

	// 수정 칸에 굵게 · 기울임 · 링크 넣기 (계산은 format.ts)
	private applyFormat(ta: HTMLTextAreaElement, kind: FormatKind) {
		const h = this.textUndo.get(ta);
		h?.select(ta.selectionStart, ta.selectionEnd);
		const r = formatEdit(ta.value, ta.selectionStart, ta.selectionEnd, kind);
		// 같은 키를 한 번 더 누르면 풀림 (execCommand는 공식 심사 검사가 막아 setRangeText 사용)
		ta.setRangeText(r.text, r.a, r.b);
		ta.setSelectionRange(r.s, r.e);
		h?.change({ v: ta.value, s: r.s, e: r.e }, "format", Date.now());
		ta.dispatchEvent(new Event("input"));
	}

	// 수정 칸 안 ⌘Z · ⌘⇧Z(Windows·Linux는 Ctrl+Y도) — 브라우저 기록 대신 칸마다 직접 기록 (이유는 textundo.ts)
	// 칸 밖 ⌘Z(섹션 단위 되돌리기)와는 따로. 칸 안에서 되돌릴 게 없으면 아무것도 안 함
	private textUndo = new WeakMap<HTMLTextAreaElement, TextHistory>();
	private trackUndo(ta: HTMLTextAreaElement) {
		const h = new TextHistory({ v: ta.value, s: ta.selectionStart, e: ta.selectionEnd });
		this.textUndo.set(ta, h);
		const now = () => ({ v: ta.value, s: ta.selectionStart, e: ta.selectionEnd });
		let composing = false; // 한글 조합 중 ⌘Z는 무시 (값을 바꾸면 조합 중인 글자가 사라짐)
		const step = (redo: boolean) => {
			if (composing) return;
			const st = redo ? h.redo() : h.undo();
			if (!st) return;
			ta.value = st.v;
			ta.setSelectionRange(st.s, st.e);
			ta.dispatchEvent(new Event("input")); // 높이 맞추기 (기록에는 안 남음)
		};
		ta.addEventListener("beforeinput", (e) => {
			if (e.inputType === "historyUndo" || e.inputType === "historyRedo") {
				e.preventDefault(); // 메뉴 「되돌리기」로 와도 같은 기록을 씀
				step(e.inputType === "historyRedo");
			} else if (!e.isComposing) h.select(ta.selectionStart, ta.selectionEnd);
		});
		ta.addEventListener("compositionstart", () => {
			composing = true;
			h.select(ta.selectionStart, ta.selectionEnd);
		});
		ta.addEventListener("input", (e) => {
			if (!isInputEvent(e) || e.isComposing) return; // 직접 보낸 input(높이 맞추기)·한글 조합 중은 건너뜀
			h.change(now(), kindOf(e.inputType), Date.now());
		});
		ta.addEventListener("compositionend", () => {
			composing = false;
			h.change(now(), "insert", Date.now());
		});
		ta.addEventListener("keydown", (e) => {
			if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
			const z = e.code === "KeyZ", y = e.code === "KeyY" && !Platform.isMacOS && e.ctrlKey;
			if (!z && !y) return;
			e.preventDefault();
			e.stopPropagation();
			step(y || e.shiftKey);
		});
	}

	private onKey(e: KeyboardEvent) {
		const mod = e.metaKey || e.ctrlKey;
		if (this.memoEditing) {
			// 메모 칸 밖에 초점이 있을 때: Esc로 취소만, 다른 키는 받지 않음 (칸 안 키는 칸이 처리)
			if (e.key === "Escape") {
				e.preventDefault();
				this.closeMemoEditor();
			}
			return;
		}
		if (this.editing >= 0) {
			// 섹션 수정 중: Esc·⌘Enter로 적용. 다른 단축키는 받지 않음 (⌘Z는 글 상자 안 글자 취소)
			if (e.key === "Escape" || (e.key === "Enter" && mod && !e.isComposing)) {
				e.preventDefault();
				this.applyEdit();
			}
			return;
		}
		if (this.zoomEl.hasClass("vr-show")) {
			// 크게 보기 중에는 Esc·Enter·Space로 닫기만
			if (["Escape", "Enter", " "].includes(e.key)) {
				e.preventDefault();
				this.closeZoom();
			}
			return;
		}
		if (this.helpEl.hasClass("vr-show")) {
			// 단축키 카드가 열려 있으면 닫기만
			if (e.key === "Escape" || e.key === "?") {
				e.preventDefault();
				this.toggleHelp(false);
			}
			return;
		}
		if (e.key === "?") {
			e.preventDefault();
			this.toggleHelp(true);
			return;
		}
		if (!this.playing) {
			// 시작 화면: 「다음」 키 = ▶
			if (NEXT_KEYS.includes(e.key) && !mod) {
				e.preventDefault();
				this.start();
			}
			return;
		}
		if (e.isComposing) return;
		if (mod && e.key === "ArrowUp") {
			e.preventDefault();
			this.goTop();
			return;
		}
		if (mod && e.code === "KeyZ" && !e.shiftKey) {
			e.preventDefault();
			this.undo();
			return;
		}
		if (mod) return; // 그 밖의 ⌘ 조합은 Obsidian 단축키로
		if (this.atEnd()) {
			const shift = e.shiftKey;
			if (e.key === "Enter") {
				e.preventDefault();
				const b = this.trackEl.querySelectorAll<HTMLElement>("[data-act]")[this.endSel];
				if (b?.dataset.act) this.endAction(b.dataset.act);
				return;
			}
			if (e.key === "ArrowDown" || (e.key === "Tab" && !shift)) {
				e.preventDefault();
				this.selectEnd(this.endSel + 1);
				return;
			}
			if ((e.key === "ArrowUp" && this.endSel > 0) || (e.key === "Tab" && shift)) {
				e.preventDefault();
				this.selectEnd(this.endSel - 1);
				return;
			}
		}
		if (NEXT_KEYS.includes(e.key)) {
			e.preventDefault();
			this.next();
		} else if (PREV_KEYS.includes(e.key)) {
			e.preventDefault();
			this.prev();
		} else if (e.key === "+" || e.key === "=") {
			e.preventDefault();
			this.setZoom(this.fontZoom + 0.1);
		} else if (e.key === "-" || e.key === "_") {
			e.preventDefault();
			this.setZoom(this.fontZoom - 0.1);
		} else if (e.key === "0") {
			e.preventDefault();
			this.setZoom(1);
		} else if (e.code === "KeyE" && !e.shiftKey && !e.altKey) {
			// 한글 입력 상태에서도 되도록 e.code
			e.preventDefault();
			this.startEdit();
		} else if (e.code === "KeyD" && !e.shiftKey && !e.altKey) {
			e.preventDefault();
			const off = !this.contentEl.hasClass("vr-hide-del");
			this.contentEl.toggleClass("vr-hide-del", off);
			this.relayout();
			new Notice(off ? t.oldOff : t.oldOn, 1500);
		} else if (e.key === "Escape") {
			e.preventDefault();
			this.exitShow();
		}
	}

	// 휠: 섹션 끝에 닿은 스크롤(트랙패드 관성 포함)로는 넘기지 않고, 0.25초 멈춘 뒤 다시 굴려야 다음/이전 섹션
	private onWheel(e: WheelEvent) {
		if (!this.playing) return;
		e.preventDefault();
		if (this.zoomEl.hasClass("vr-show")) {
			if (e.ctrlKey) this.zoomAt(this.zs * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
			else if (this.zs > 1) {
				this.ztx -= e.deltaX;
				this.zty -= e.deltaY;
				this.zoomApply();
			}
			return;
		}
		if (this.helpEl.hasClass("vr-show")) return;
		window.clearTimeout(this.wheelTimer);
		this.wheelTimer = window.setTimeout(() => {
			this.wheelAcc = 0;
			this.edgeHold = false;
		}, 250);
		if (this.wheelLock) return;
		const st = this.stopsOf(this.cur), minY = st[st.length - 1] ?? 0, maxY = st[0] ?? 0;
		const ny = this.y - e.deltaY;
		if (ny >= minY && ny <= maxY && minY !== maxY) {
			this.y = ny;
			this.wheelAcc = 0;
			this.place(false);
			return;
		}
		if (minY !== maxY && (e.deltaY > 0 ? this.y > minY + 0.5 : this.y < maxY - 0.5)) this.edgeHold = true; // 이번 스크롤로 끝에 닿음
		this.y = Math.max(minY, Math.min(maxY, ny));
		this.place(false);
		if (this.edgeHold) return;
		this.wheelAcc += e.deltaY;
		if (Math.abs(this.wheelAcc) > 120) {
			this.wheelAcc > 0 ? this.next() : this.prev();
			this.wheelAcc = 0;
			this.edgeHold = true;
			this.wheelLock = true;
			window.setTimeout(() => (this.wheelLock = false), 650);
		}
	}
}

