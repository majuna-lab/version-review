// md → 화면. HTML의 obsidian()·safeHtml()을 옮기고, 그림은 고정 폴더 대신 vault에서 찾음
import { App, TFile } from "obsidian";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { t } from "./i18n";

const IMAGE_EXT = ["png", "jpg", "jpeg", "gif", "svg", "webp", "bmp", "avif"];

const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Obsidian 문법을 일반 md·html로 바꿈. 인라인 코드(`...`) 안은 그대로
export function obsidianSyntax(md: string): string {
	md = md
		.split(/(`[^`\n]*`)/)
		.map((part, k) =>
			k % 2
				? part
				: part
						// ![[그림|폭]] → 그림 자리 (실제 파일은 그린 뒤 vault에서 찾음)
						.replace(/!\[\[([^\]|]+)(?:\|(\d+))?\]\]/g, (_, f: string, w?: string) =>
							`<img data-vr-link="${escAttr(f)}" alt="${escAttr(f)}"${w ? ` width="${w}"` : ""}>`)
						// [[링크|별칭]] → 글자만
						.replace(/\[\[([^\]|]+)(\|([^\]]+))?\]\]/g, (_, a: string, __: string, b?: string) => b || a)
						// ==하이라이트==
						.replace(/==([^=\n]+)==/g, "<mark>$1</mark>"),
		)
		.join("");
	// 「참고:」로 시작하는 줄은 화면에서만 「※ 참고:」 (CSS가 ※를 붙임)
	// 변경 표시가 붙은 줄(<del>로 시작 · 수정 전 문장 .was 뒤 .now)도 같은 모양으로 (HTML obsidian()과 같은 정규식)
	return md.replace(
		/^(\s*(?:[-*+]\s+)?)((?:<del[^>]*>|<span class="was">.*?<\/span>)?)((?:<span class="now">)?)참고: (.*)$/gm,
		'$1<span class="vr-note">$2$3<span class="vr-note-label">참고:</span> $4</span>',
	);
}

// 문서 속 스크립트가 실행되지 않게 살균. innerHTML을 쓰지 않고 DOM 조각으로 받음
// vault 그림 주소(app://)는 기본 허용 목록에 없어 추가
export function sanitize(html: string): DocumentFragment {
	return DOMPurify.sanitize(html, {
		FORBID_TAGS: ["style", "form"],
		ALLOWED_URI_REGEXP: /^(?:(?:https?|app|mailto|tel):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
		RETURN_DOM_FRAGMENT: true,
	}) ?? createFragment(); // 3.5부터 읽지 못하면 null → 아무것도 안 보여 줌
}

export const mdToHtml = (md: string) => marked.parse(obsidianSyntax(md).replace(/\t/g, "  "), { async: false }) as string;
export const inlineToHtml = (md: string) => marked.parseInline(obsidianSyntax(md), { async: false }) as string;

// 그림 자리에 실제 vault 파일 주소를 넣음. 못 찾으면 「그림을 찾을 수 없어요」
export function resolveImages(root: HTMLElement, app: App, sourcePath: string, onLoad: () => void) {
	root.querySelectorAll("img").forEach((img) => {
		img.draggable = false;
		const link = img.getAttribute("data-vr-link");
		const src = img.getAttribute("src") ?? "";
		let file: TFile | null = null;
		if (link != null) {
			file = app.metadataCache.getFirstLinkpathDest(link.split("#")[0] ?? link, sourcePath);
		} else if (src && !/^(https?:|data:|app:)/i.test(src)) {
			// 일반 md 그림 ![](경로) — 상대 경로도 vault에서 찾음
			let path = src;
			try { path = decodeURI(src); } catch { /* 그대로 */ }
			file = app.metadataCache.getFirstLinkpathDest(path, sourcePath);
			if (!file) return missing(img, path);
		} else {
			img.onload = onLoad;
			img.onerror = () => missing(img, img.alt || src);
			return;
		}
		if (!file) return missing(img, link ?? src);
		if (!IMAGE_EXT.includes(file.extension.toLowerCase())) {
			// 그림이 아닌 파일(문서 끼워넣기 등)은 이름 글자로
			img.replaceWith(createSpan({ text: file.basename }));
			return;
		}
		img.onload = onLoad;
		img.onerror = () => missing(img, img.alt);
		img.src = app.vault.getResourcePath(file);
	});
}

function missing(img: HTMLImageElement, name: string) {
	img.replaceWith(createSpan({ cls: "vr-img-missing", text: t.imgMissing(name) }));
}
