// 섹션 나누기 · 멈춤 위치 — HTML(md 발표 모드.html)의 splitFM·fmGet·parseName·chunks·stops·markParts를 옮김

// frontmatter(맨 위 --- 사이)와 본문을 나눔
export function splitFM(text: string): { fm: string; body: string } {
	const m = text.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---\n?/);
	return m ? { fm: m[1] ?? "", body: text.replace(/\r\n/g, "\n").slice(m[0].length) } : { fm: "", body: text.replace(/\r\n/g, "\n") };
}

export function fmGet(fm: string, key: string): string {
	const m = fm.match(new RegExp("^" + key + ":\\s*(.*)$", "m"));
	return m ? (m[1] ?? "").trim() : "";
}

// 파일명 → 마감일 · 타입 · 주제 (예: 「(~10／19) ［신규기능］ 채팅방 게시판_261003_v1」)
export function parseName(name: string): { pre: string; type: string; topic: string } {
	const m = name.match(/^(\(~[^)]*\)\s*)?(?:［([^］]*)］)?\s*(.*?)(?:_\d{6}_v\d+)?$/);
	return { pre: m?.[1] ?? "", type: m?.[2] ?? "", topic: m?.[3] || name };
}

export interface Section {
	title: string; // ## 제목 (없으면 빈 글자 — 첫 ## 앞 내용)
	body: string;
}

// ## 기준으로 섹션을 나눔. 내용이 빈 묶음은 뺌
export function toSections(md: string): Section[] {
	const blocks: string[][] = [];
	let block: string[] | null = null;
	for (const line of md.split("\n")) {
		if (/^## /.test(line) || !block) {
			block = [];
			blocks.push(block);
		}
		block.push(line);
	}
	return blocks
		.filter((b) => b.join("").trim() !== "")
		.map((b) => {
			const first = (b[0] ?? "").match(/^## (.*)/);
			return { title: first ? (first[1] ?? "") : "", body: (first ? b.slice(1) : b).join("\n") };
		});
}

// 화면 여백: 긴 섹션 스크롤 때 위·아래에 남길 공간
export const TOP = 80;
export const BOTTOM = 70;

// 섹션 하나에서 멈출 위치(트랙을 위로 올리는 값) 목록. 위에서 아래 순서
// H: 화면(발표 영역) 높이
export function stops(el: HTMLElement | undefined, H: number): number[] {
	if (!el) return [0];
	const top = el.offsetTop, h = el.offsetHeight;
	if (h <= H - TOP - BOTTOM) return [H / 2 - (top + h / 2)]; // 화면에 들어오면 가운데
	const minY = H - BOTTOM - (top + h), maxY = TOP - top;
	// 소제목 위치 (흐림 효과 때문에 화면 좌표 차이로 계산). 섹션 첫머리 소제목은 건너뜀
	const base = el.getBoundingClientRect().top;
	const marks = [
		top,
		...Array.from(el.querySelectorAll("h3"))
			.map((h3) => top + h3.getBoundingClientRect().top - base - 12)
			.filter((m) => m - top > 120),
	];
	// 소제목 사이가 너무 멀면 중간에 멈출 곳 추가
	const pts: number[] = [];
	marks.forEach((m, k) => {
		pts.push(m);
		const nextM = marks[k + 1] ?? top + h;
		for (let p = m + H * 0.6; p < nextM - H * 0.3; p += H * 0.6) pts.push(p);
	});
	const ys = pts.map((p) => Math.max(minY, Math.min(maxY, TOP - p)));
	ys.push(minY);
	return ys.filter((v, k) => k === 0 || (ys[k - 1] ?? v) - v > 40);
}

// 긴 섹션 안에서 지금 읽는 소제목(###) 묶음만 진하게, 나머지는 옅게(dim). 나누는 기준은 stops()의 소제목과 같음
// y: 지금 트랙 위치 · isCur: 지금 섹션인지
export function markParts(el: HTMLElement | undefined, isCur: boolean, y: number, H: number) {
	const body = el?.querySelector<HTMLElement>(".vr-body");
	if (!el || !body) return;
	const kids = Array.from(body.children) as HTMLElement[];
	kids.forEach((k) => k.removeClass("vr-dim", "vr-now"));
	if (!isCur || el.offsetHeight <= H - TOP - BOTTOM) return;
	const base = el.getBoundingClientRect().top;
	const rel = (k: HTMLElement) => k.getBoundingClientRect().top - base - 12;
	const starts = kids.filter((k) => k.tagName === "H3" && rel(k) > 120);
	if (!starts.length) return;
	const st = stops(el, H);
	if (st.length < 2) return;
	// 읽는 줄: Enter로 멈춘 자리면 화면 맨 위, 휠로 멈춘 중간 자리면 화면 위에서 1/4 지점
	const line = st.some((v) => Math.abs(v - y) < 2) ? TOP + 20 : TOP + (H - TOP - BOTTOM) * 0.25;
	const partAt = (yy: number) => starts.filter((h) => rel(h) <= line - yy - el.offsetTop).length;
	const last = st[st.length - 1] ?? 0, beforeLast = st[st.length - 2] ?? 0;
	// 맨 끝에 닿으면 그 앞 멈춤 이후 묶음 전부 (마지막 화면에 두 묶음이 함께 들어와도 건너뛰지 않게)
	const [from, to] = y <= last + 1 ? [Math.min(partAt(beforeLast) + 1, starts.length), starts.length] : [partAt(y), partAt(y)];
	let p = 0;
	kids.forEach((k) => {
		if (starts.includes(k)) p++;
		k.toggleClass("vr-dim", p < from || p > to);
		// 지금 묶음의 소제목에만 옅은 띠 (짧은 섹션·멈추지 않는 섹션은 위에서 끝나 띠 없음)
		k.toggleClass("vr-now", k.tagName === "H3" && p >= from && p <= to);
	});
}
