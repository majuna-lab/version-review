// 형광펜 — HTML(md 발표 모드.html)의 LINE_SEL · lineTextNodes · rangeIn · paintHighlights · addHighlight · remapHighlights를 옮김
// 형광펜은 글에 ==를 넣지 않고 { 줄 번호(표는 「줄:칸」, 표지는 type·topic…), 글자, 몇 번째 } 위치로만 들고 있다가
// 화면에는 CSS Custom Highlight API로 칠함 (글 구조를 안 바꾸므로 변경 표시·수정과 안 섞임). ⌘S 때 ==로 저장 (5단계)
import { diffArrays, diffChars } from "diff";
import { type Anchor, cellAt, nthIndex, nthVisible, occAt, occVisible } from "./diff";

export type HL = Anchor & { range?: Range | null };

// 줄 하나로 치는 화면 요소. 줄 끝의 <i data-l="줄 번호"> 표식에서 가장 가까운 것
export const LINE_SEL = "td, th, .vr-note, li, p, h2, h3, .vr-cover-type, .vr-cover-title, .vr-cover-version, .vr-cover-date";
export const lineKey = (v: string): number | string => (/^\d+$/.test(v) ? +v : v); // 본문 줄 번호, 표 칸(「줄:칸」) 또는 표지 항목
export const cellKey = (j: number | string) => {
	const m = typeof j === "string" ? j.match(/^(\d+):(\d+)$/) : null;
	return m ? { j: +(m[1] ?? 0), k: +(m[2] ?? 0) } : null;
};

export function lineEl(track: HTMLElement, j: number | string) {
	const m = track.querySelector(`i[data-l="${j}"]`);
	return m ? (m.closest<HTMLElement>(LINE_SEL)) : null;
}

// 줄 자기 글자만 (수정 전 문장 · 하위 목록 · 지운 말 · 안에 든 참고 줄 · 수정 칸은 뺌)
const SKIP = ".was, ul, ol, del, rt, .vr-note, textarea, .vr-memo-card";
export function lineTextNodes(el: HTMLElement): Text[] {
	const skip = (x: Node) => {
		for (let p = x.parentElement; p && p !== el; p = p.parentElement) if (p.matches(SKIP)) return true;
		return false;
	};
	const w = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT), out: Text[] = [];
	for (let x = w.nextNode(); x; x = w.nextNode()) if (!skip(x)) out.push(x as Text);
	return out;
}

function rangeIn(el: HTMLElement, s: number, e: number) {
	const r = el.ownerDocument.createRange();
	let pos = 0, okS = false, okE = false;
	for (const x of lineTextNodes(el)) {
		const len = x.textContent?.length ?? 0;
		if (!okS && s < pos + len) { r.setStart(x, s - pos); okS = true; } // 덩어리 끝이 아닌 다음 덩어리 처음에서 시작 (사이의 옛말을 칠하지 않게)
		if (okS && e <= pos + len) { r.setEnd(x, e - pos); okE = true; break; }
		pos += len;
	}
	return okS && okE ? r : null;
}

// 발표 탭이 여러 개면 탭마다 칠한 범위를 모아 한 번에 등록 (이름 하나를 함께 씀)
// 이름: 형광펜 version-review · AI 메모 구간 version-review-memo
const NAME = "version-review";
const owners = new Map<string, Map<object, Range[]>>();
function publish(win: Window, name: string) {
	const css = (win as unknown as { CSS?: typeof CSS }).CSS; // 팝아웃 창이면 그 창의 CSS
	if (!css?.highlights) return;
	const all = Array.from(owners.get(name)?.values() ?? []).flat().filter((r) => r.startContainer.ownerDocument === win.document);
	(css.highlights as unknown as Map<string, Highlight>).set(name, new Highlight(...all)); // TS 타입엔 Map 함수가 빠져 있음
}
export function paintRanges(name: string, owner: object, win: Window, ranges: Range[]) {
	if (!owners.has(name)) owners.set(name, new Map());
	owners.get(name)!.set(owner, ranges);
	publish(win, name);
}

export function paintHighlights(owner: object, track: HTMLElement, list: HL[]) {
	list.forEach((a) => {
		a.range = null;
		const el = lineEl(track, a.j);
		if (!el) return;
		const text = lineTextNodes(el).map((x) => x.textContent ?? "").join(""), p = nthIndex(text, a.text, a.occ);
		if (p >= 0) a.range = rangeIn(el, p, p + a.text.length);
	});
	paintRanges(NAME, owner, track.win, list.map((a) => a.range).filter((r): r is Range => !!r));
}

export function clearHighlights(owner: object, win: Window) {
	owners.forEach((m, name) => {
		m.delete(owner);
		publish(win, name);
	});
}

// 드래그한 범위 → 줄마다 형광펜 하나씩 (여러 줄이면 줄마다)
export function addHighlight(track: HTMLElement, r: Range): HL[] {
	const added: HL[] = [];
	track.querySelectorAll<HTMLElement>("i[data-l]").forEach((m) => {
		const el = m.closest<HTMLElement>(LINE_SEL);
		if (!el || !r.intersectsNode(el)) return;
		const nodes = lineTextNodes(el), text = nodes.map((x) => x.textContent ?? "").join("");
		// 이 줄 자기 글자 중 드래그와 겹치는 부분만 (안에 든 참고 줄·하위 목록만 드래그했으면 이 줄은 건너뜀)
		let s = -1, e = -1, pos = 0;
		for (const x of nodes) {
			const len = x.textContent?.length ?? 0;
			if (r.intersectsNode(x) && !x.parentElement?.closest(".vr-note-label")) { // 「참고:」 글자는 칠하지 않음 (==가 붙으면 저장 후 참고 줄로 안 보임)
				if (s < 0) s = pos + (x === r.startContainer ? r.startOffset : 0);
				e = pos + (x === r.endContainer ? r.endOffset : len);
			}
			pos += len;
		}
		if (s < 0 || e <= s) return;
		const piece = text.slice(s, e);
		if (!piece.trim()) return;
		s += piece.length - piece.trimStart().length;
		const t = piece.trim();
		added.push({ j: lineKey(m.dataset.l ?? ""), text: t, occ: occAt(text, t, s) });
	});
	return added;
}

// 고친 줄 안에서 형광펜 자리를 글자 단위로 따라감 — 「몇 번째」만 들고 있으면 앞에 같은 글자(ㅠㅠ·명명)를 넣었을 때 옆 글자로 옮겨 감
// 1) 한 군데를 고쳤다고 보고 앞뒤 같은 부분으로 맞춤. 같은 글자가 이어져 고친 곳이 두 가지로 읽히면 caret(고친 뒤 커서, 새 줄 기준)에 맞는 쪽
// 2) 형광펜이 고친 곳에 걸리면 글자 단위 비교(diffChars)로 다시 찾음 (여러 군데를 고친 경우)
// 형광펜 글자가 그대로 남았으면 새 줄에서의 순번, 그 글자를 고쳤거나 지웠으면 null
export function followInLine(text: string, occ: number, oldT: string, newT: string, caret?: number): number | null {
	if (oldT === newT) return occ;
	const p = nthVisible(oldT, text, occ); // 원문 줄이라 화면에 안 보이는 링크 주소 등은 빼고 셈
	if (p < 0) return null;
	const found = (q: number) => {
		const n = q >= 0 && newT.slice(q, q + text.length) === text ? occVisible(newT, text, q) : -1;
		return n >= 0 ? n : null; // 고친 뒤 링크 주소 안으로 들어갔으면 버림
	};
	const min = Math.min(oldT.length, newT.length), shift = newT.length - oldT.length;
	let maxP = 0, maxS = 0;
	while (maxP < min && oldT[maxP] === newT[maxP]) maxP++;
	while (maxS < min && oldT[oldT.length - 1 - maxS] === newT[newT.length - 1 - maxS]) maxS++;
	let P = maxP;
	if (maxP + maxS > min) {
		// 앞부분 길이 P는 min - maxS ~ maxP 어디든 됨. 커서가 있으면 고친 곳이 커서에서 끝나게
		const lo = min - maxS;
		P = caret == null ? maxP : Math.max(lo, Math.min(maxP, caret - (newT.length - min)));
	}
	const S = Math.min(maxS, min - P);
	if (p + text.length <= P) return found(p);
	if (p >= oldT.length - S) return found(p + shift);
	let o = 0, n = 0, q = -1;
	for (const c of diffChars(oldT, newT)) {
		const len = c.value.length;
		if (c.added) { n += len; continue; }
		if (p < o + len) { if (!c.removed) q = n + (p - o); break; }
		o += len;
		if (!c.removed) n += len;
	}
	return found(q);
}

// 본문이 바뀐 뒤 형광펜을 새 본문에 맞게 옮김. 표지 항목은 그대로
// 안 바뀐 줄은 줄 번호만, 고친 줄(지운 줄 자리에 새 줄)은 글자 단위로 따라감. 형광펜 글자까지 지웠으면 버림
// caret: 줄 하나를 고쳤을 때 그 줄(표 칸이면 칸) 기준 고친 뒤 커서 — 같은 글자가 이어진 곳에서 고친 자리를 가림
export function remapHighlights(list: HL[], oldL: string[], newL: string[], caret?: number): HL[] {
	const map: Record<number, number> = {}, cands: Record<number, number[]> = {};
	let i = 0, j = 0;
	let gone: number[] = [], came: number[] = [];
	const pair = () => {
		// 지운 줄마다 같은 순서의 새 줄부터, 가까운 순으로 후보
		gone.forEach((g, k) => (cands[g] = came.slice().sort((x, y) => Math.abs(x - came[0]! - k) - Math.abs(y - came[0]! - k))));
		gone = []; came = [];
	};
	(diffArrays(oldL, newL) as { count?: number; added?: boolean; removed?: boolean }[]).forEach((p) => {
		const n = p.count ?? 0;
		if (p.removed) { for (let k = 0; k < n; k++) gone.push(i++); return; }
		if (p.added) { for (let k = 0; k < n; k++) came.push(j++); return; }
		pair();
		for (let k = 0; k < n; k++) map[i++] = j++;
	});
	pair();
	const textOf = (line: string | undefined, k: number | null) => (k == null ? (line ?? "") : (cellAt(line ?? "", k)?.text ?? null));
	return list.flatMap((a) => {
		const ck = cellKey(a.j);
		if (!ck && typeof a.j === "string") return [a];
		const li = ck ? ck.j : (a.j as number), k = ck ? ck.k : null;
		const key = (n: number) => (ck ? `${n}:${ck.k}` : n);
		if (li in map) return [{ ...a, j: key(map[li]!) }];
		const oldT = textOf(oldL[li], k);
		if (oldT == null) return [];
		for (const n of cands[li] ?? []) {
			const newT = textOf(newL[n], k);
			const occ = newT == null ? null : followInLine(a.text, a.occ, oldT, newT, caret);
			if (occ != null) return [{ j: key(n), text: a.text, occ }];
		}
		return [];
	});
}
