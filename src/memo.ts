// AI 메모 — 고칠 구간에 단 메모를 Obsidian 주석(%%)으로 지금 파일에 저장 (기획 v12 「AI 메모」, 11/29 사용자 결정)
// 저장 모양: 「%%>1%%고칠 구간%%<1 숫자 기준 넣어 줘%%」 — %%>n%%부터 %%<n …%%까지가 n번 메모 구간 (여러 줄 가능)
// 형광펜처럼 글에서 떼어 두고, 구간 처음·끝을 { 줄, 글자 조각, 몇 번째 } 위치(Pin)로 들고 있다가 메모 저장·⌘S 때 다시 넣음
// 화면 요소를 다루는 일은 view.ts가 하고, 여기는 계산만 (Obsidian 없이 시험)
import { diffArrays } from "diff";
import { type Anchor, cellAt, hiddenSpans, isRow, nthIndex, nthVisible, occVisible, splitRow, stripHL, toLines } from "./diff";
import { cellKey, lineEl, lineTextNodes, remapHighlights } from "./highlight";

// 구간 처음(s) · 끝(e) 자리. text = 그 자리 옆 글자 조각(화면에 그대로 보이는 글자만), occ = 그 조각이 줄(표면 칸)에서 몇 번째인지
// pad = 조각과 메모 표시 사이에 낀 기호 수 (예: 「%%>1%%**굵게**」의 **). 조각이 없으면(text "") pad가 줄 안 글자 위치
export interface Pin { j: number | string; text: string; occ: number; pad: number }
export interface Memo { n: number; note: string; s: Pin; e: Pin }
type Side = "s" | "e";

const CHUNK = 20; // 조각 최대 길이 — 짧을수록 앞뒤를 고쳐도 덜 잃고, 「몇 번째」가 같은 글자를 가려 줌
const MARKS = /%%>(\d+)%%|%%<(\d+)(?: ((?:[^%\n]|%(?!%))*))?%%/g;
const FENCE = /^\s*(```|~~~)/;
// 줄 앞 기호(목록 · 번호 · 제목 · 인용 · 할 일 칸 · 참고:) 길이 — 메모 표시를 이 뒤에 넣어야 목록 모양이 안 깨짐
const HEAD = /^(\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+|#{1,6}\s+|>\s*)?(?:참고:\s*)?)/;
export function headLen(line: string) {
	if (isRow(line)) return cellAt(line, 0)?.start ?? 0;
	return (line.match(HEAD) ?? [""])[0].length;
}

// 메모 글은 한 줄 · %%가 생기지 않게 (% → ％)
export const cleanNote = (s: string) => s.replace(/\s*\n\s*/g, " ").replace(/%/g, "％").trim();
export const nextNo = (memos: Memo[]) => memos.reduce((m, x) => Math.max(m, x.n), 0) + 1;

// ── 파일 본문 → 메모 뗀 본문 + 메모 구간 (줄 번호 · 메모 뗀 줄 안 글자 위치)
interface Span { n: number; note: string; sj: number; so: number; ej: number; eo: number }
export function stripMemos(body: string): { body: string; spans: Span[] } {
	const lines = body.split("\n");
	type Mark = { j: number; a: number; b: number; open: boolean; n: number; note: string };
	const marks: Mark[] = [];
	let fence = false;
	lines.forEach((l, j) => {
		if (FENCE.test(l)) { fence = !fence; return; }
		if (fence) return;
		let pos = 0;
		l.split(/(`[^`\n]*`)/).forEach((part, k) => {
			if (!(k % 2)) {
				for (const m of part.matchAll(MARKS)) {
					const a = pos + (m.index ?? 0);
					marks.push({ j, a, b: a + m[0].length, open: m[1] != null, n: +(m[1] ?? m[2] ?? 0), note: (m[3] ?? "").trim() });
				}
			}
			pos += part.length;
		});
	});
	// 같은 번호의 여는 표시 → 닫는 표시를 짝지음. 짝 없는 표시는 글 그대로 둠
	const open = new Map<number, Mark>(), pairs: [Mark, Mark][] = [];
	marks.forEach((m) => {
		if (m.open) open.set(m.n, m);
		else {
			const o = open.get(m.n);
			if (o) { pairs.push([o, m]); open.delete(m.n); }
		}
	});
	const cut: Record<number, Mark[]> = {};
	pairs.flat().forEach((m) => (cut[m.j] = cut[m.j] ?? []).push(m));
	// 메모 뗀 줄에서의 위치 = 원래 위치 − 그 앞에서 뗀 길이
	const at = (m: Mark) => m.a - (cut[m.j] ?? []).filter((x) => x.a < m.a).reduce((s, x) => s + x.b - x.a, 0);
	const out = lines.map((l, j) => {
		const list = (cut[j] ?? []).slice().sort((x, y) => y.a - x.a);
		list.forEach((m) => (l = l.slice(0, m.a) + l.slice(m.b)));
		return l;
	});
	const spans = pairs.map(([o, c]) => ({ n: o.n, note: c.note, sj: o.j, so: at(o), ej: c.j, eo: at(c) }));
	return { body: out.join("\n"), spans };
}

// stripHL이 이 줄에서 떼는 == 자리 (같은 규칙: 인라인 코드 밖 「==글자==」)
function hlCuts(l: string): number[] {
	const out: number[] = [];
	let pos = 0;
	l.split(/(`[^`\n]*`)/).forEach((part, k) => {
		if (!(k % 2)) {
			for (const m of part.matchAll(/==([^=\n]+)==/g)) {
				const a = pos + (m.index ?? 0), e = a + m[0].length;
				out.push(a, a + 1, e - 2, e - 1);
			}
		}
		pos += part.length;
	});
	return out;
}

// 화면에 그대로 보이는 글자인지 (링크 주소 · 그림 · 태그 · 굵게·기울임·코드 기호 · 표 칸 나눔이 아님)
function plainTest(line: string) {
	const hid = hiddenSpans(line), row = isRow(line);
	return (i: number) => {
		const c = line[i];
		if (c == null || hid.some(([a, b]) => i >= a && i < b)) return false;
		return !(c === "*" || c === "_" || c === "~" || c === "`" || c === "\\" || (row && c === "|"));
	};
}

// 줄 안 위치 → Pin. s는 위치 뒤 조각, e는 위치 앞 조각. limit = 조각이 넘지 않을 경계 (같은 줄의 구간 반대쪽 끝)
export function pinAt(line: string, j: number, off: number, side: Side, limit: number): Pin {
	const plain = plainTest(line);
	let a: number, b: number, pad: number;
	if (side === "s") {
		let i = off;
		while (i < limit && !plain(i)) i++;
		a = i;
		while (i < limit && plain(i) && i - a < CHUNK) i++;
		b = i; pad = a - off;
	} else {
		let i = off;
		while (i > limit && !plain(i - 1)) i--;
		b = i;
		while (i > limit && plain(i - 1) && b - i < CHUNK) i--;
		a = i; pad = off - b;
	}
	if (a >= b) return { j, text: "", occ: 0, pad: off };
	const text = line.slice(a, b);
	if (isRow(line)) {
		const cells = splitRow(line).cells.length;
		for (let k = 0; k < cells; k++) {
			const c = cellAt(line, k);
			if (c && a >= c.start && a < c.start + c.text.length) return { j: `${j}:${k}`, text, occ: occVisible(c.text, text, a - c.start), pad };
		}
	}
	return { j, text, occ: occVisible(line, text, a), pad };
}

// 파일 본문 → 비교·수정에 쓰는 글(형광펜·메모 뗀 것) + 형광펜 위치 + 메모
export function stripAll(body: string): { text: string; anchors: Anchor[]; memos: Memo[] } {
	const m = stripMemos(body), h = stripHL(m.body);
	const mid = m.body.split("\n"), work = h.text.split("\n");
	const conv = (j: number, off: number) => off - hlCuts(mid[j] ?? "").filter((p) => p < off).length;
	const memos = m.spans.map((sp) => {
		const so = conv(sp.sj, sp.so), eo = conv(sp.ej, sp.eo);
		const sl = work[sp.sj] ?? "", el = work[sp.ej] ?? "";
		return {
			n: sp.n,
			note: sp.note,
			s: pinAt(sl, sp.sj, so, "s", sp.sj === sp.ej ? eo : sl.length),
			e: pinAt(el, sp.ej, eo, "e", sp.sj === sp.ej ? so : headLen(el)),
		};
	});
	return { text: h.text, anchors: h.anchors, memos };
}

// Pin → 글(형광펜·메모 뗀 것) 줄 안 위치. 못 찾으면 null
export function pinPos(lines: string[], pin: Pin, side: Side): { j: number; off: number } | null {
	const ck = cellKey(pin.j), li = ck ? ck.j : (pin.j as number), line = lines[li];
	if (line == null) return null;
	if (!pin.text) return { j: li, off: Math.min(pin.pad, line.length) };
	let base = 0, hay = line;
	if (ck) {
		const c = cellAt(line, ck.k);
		if (!c) return null;
		base = c.start; hay = c.text;
	}
	const p = nthVisible(hay, pin.text, pin.occ);
	if (p < 0) return null;
	const off = side === "s" ? base + p - pin.pad : base + p + pin.text.length + pin.pad;
	return { j: li, off: Math.max(0, Math.min(line.length, off)) };
}

// 링크·위키 링크·그림 안에 표시가 떨어지면 링크를 통째로 감싸는 쪽으로 (메모 글의 ]·) 때문에 링크가 깨지지 않게)
const LINK = /!?\[\[[^\]\n]*\]\]|!?\[[^\]\n]*\]\([^)\n]*\)/g;
export function outOfLink(line: string, off: number, side: Side) {
	let pos = 0, out = off;
	line.split(/(`[^`\n]*`)/).forEach((part, k) => {
		if (!(k % 2)) for (const m of part.matchAll(LINK)) {
			const a = pos + (m.index ?? 0), b = a + m[0].length;
			if (off > a && off < b) out = side === "s" ? a : b;
		}
		pos += part.length;
	});
	return out;
}

// 메모 표시를 넣을 자리 — save.ts withHighlights가 형광펜 ==와 함께 넣음
// k: 같은 자리에서의 순서 (끝나는 것 먼저: 형광펜 닫기 0 · 메모 끝 1 · 메모 처음 2 · 형광펜 열기 3)
export interface Insert { p: number; s: string; k: number }
export function memoInserts(lines: string[], memos: Memo[]): { ins: Record<number, Insert[]>; missed: number } {
	const ins: Record<number, Insert[]> = {};
	let missed = 0;
	const put = (j: number, x: Insert) => (ins[j] = ins[j] ?? []).push(x);
	memos.forEach((m) => {
		let s = pinPos(lines, m.s, "s"), e = pinPos(lines, m.e, "e");
		if (!s && !e) { missed++; return; }
		s = s ?? { j: e!.j, off: headLen(lines[e!.j] ?? "") };
		e = e ?? { j: s.j, off: (lines[s.j] ?? "").length };
		if (e.j < s.j || (e.j === s.j && e.off < s.off)) e = { j: s.j, off: (lines[s.j] ?? "").length }; // 끝이 처음보다 앞이면 처음 줄 끝까지
		const note = cleanNote(m.note);
		put(s.j, { p: outOfLink(lines[s.j] ?? "", s.off, "s"), s: `%%>${m.n}%%`, k: 2 });
		put(e.j, { p: outOfLink(lines[e.j] ?? "", e.off, "e"), s: `%%<${m.n}${note ? " " + note : ""}%%`, k: 1 });
	});
	return { ins, missed };
}

// 줄이 바뀐 뒤 옛 줄 → 새 줄 (안 바뀐 줄은 same, 고치거나 지운 줄은 그 자리에 온 새 줄)
function lineMap(oldL: string[], newL: string[]) {
	const map: { n: number; same: boolean }[] = [];
	let i = 0, j = 0;
	(diffArrays(oldL, newL) as { count?: number; added?: boolean; removed?: boolean }[]).forEach((p) => {
		const c = p.count ?? 0;
		if (p.added) { j += c; return; }
		if (p.removed) { for (let k = 0; k < c; k++) map[i++] = { n: Math.min(j + k, Math.max(0, newL.length - 1)), same: false }; return; }
		for (let k = 0; k < c; k++) map[i++] = { n: j++, same: true };
	});
	return map;
}

// 본문을 고친 뒤 메모 자리를 새 본문에 맞게 옮김 (형광펜과 같은 방법 — 같은 글자 「ㅠㅠㅠ」 앞을 고쳐도 제자리)
// 구간 처음·끝 글자까지 고쳤거나 지웠으면 그 줄(줄을 지웠으면 그 자리 줄)의 처음·끝으로 — 메모 글은 잃지 않음
export function remapMemos(memos: Memo[], oldL: string[], newL: string[], caret?: number): Memo[] {
	const lm = lineMap(oldL, newL);
	const move = (pin: Pin, side: Side): Pin => {
		if (pin.text) {
			const r = remapHighlights([{ j: pin.j, text: pin.text, occ: pin.occ }], oldL, newL, caret)[0];
			if (r) return { ...pin, j: r.j, occ: r.occ };
		}
		const ck = cellKey(pin.j), li = ck ? ck.j : (pin.j as number), to = lm[li] ?? { n: Math.max(0, newL.length - 1), same: false };
		if (!pin.text && to.same) return { ...pin, j: to.n };
		const line = newL[to.n] ?? "";
		return { j: to.n, text: "", occ: 0, pad: side === "s" ? headLen(line) : line.length };
	};
	return memos.map((m) => ({ ...m, s: move(m.s, "s"), e: move(m.e, "e") }));
}

// 화면에서 고른 글자 → Pin. R = 그 줄(표면 칸) 화면 글자, raw = 원문 줄(표면 칸 글), a·b = R 안 구간
// 화면 글자 조각이 원문에도 그대로 있는 길이까지 줄여서 씀 (링크 · 굵게 기호가 끼면 원문과 달라서)
export function pinFromShown(j: number | string, R: string, raw: string, a: number, b: number, side: Side, line: string): Pin {
	const L0 = Math.min(CHUNK, b - a);
	for (let L = L0; L >= 1; L--) {
		const x = side === "s" ? a : b - L, text = R.slice(x, x + L);
		if (!text.trim()) continue;
		const occ = occVisibleShown(R, text, x);
		if (nthVisible(raw, text, occ) >= 0) return { j, text, occ, pad: 0 };
	}
	const ck = cellKey(j), li = ck ? ck.j : (j as number);
	return { j: li, text: "", occ: 0, pad: side === "s" ? headLen(line) : line.length };
}
// 화면 글자엔 숨은 구간이 없음 — nthIndex와 같은 셈법
function occVisibleShown(s: string, x: string, p: number) {
	let n = 0;
	for (let q = s.indexOf(x); q >= 0 && q < p; q = s.indexOf(x, q + 1)) n++;
	return n;
}

// ── 화면: 메모 구간의 Range · 카드를 붙일 줄 요소
function pointIn(el: HTMLElement, pos: number): { node: Text; off: number } | null {
	let acc = 0, last: Text | null = null;
	for (const x of lineTextNodes(el)) {
		const len = x.textContent?.length ?? 0;
		if (pos <= acc + len) return { node: x, off: pos - acc };
		acc += len; last = x;
	}
	return last ? { node: last, off: last.textContent?.length ?? 0 } : null;
}
function shownPoint(track: HTMLElement, pin: Pin, side: Side) {
	const el = lineEl(track, pin.j);
	if (!el) return null;
	const text = lineTextNodes(el).map((x) => x.textContent ?? "").join("");
	let p = pin.text ? nthIndex(text, pin.text, pin.occ) : -1;
	if (p < 0) p = side === "s" ? text.length - text.trimStart().length : text.trimEnd().length;
	else if (side === "e") p += pin.text.length;
	return { el, pt: pointIn(el, p) };
}
export function memoRange(track: HTMLElement, m: Memo): { range: Range | null; endEl: HTMLElement | null } {
	const s = shownPoint(track, m.s, "s"), e = shownPoint(track, m.e, "e");
	if (!s?.pt || !e?.pt) return { range: null, endEl: e?.el ?? s?.el ?? null };
	const r = track.ownerDocument.createRange();
	r.setStart(s.pt.node, s.pt.off);
	r.setEnd(e.pt.node, e.pt.off);
	return { range: r.collapsed ? null : r, endEl: e.el };
}

// 시험·저장용: 메모 글 다시 넣기만 (형광펜 없이)
export function withMemosOnly(work: string, memos: Memo[]) {
	const lines = toLines(work), { ins } = memoInserts(lines, memos);
	return lines.map((l, j) => {
		(ins[j] ?? []).slice().sort((x, y) => y.p - x.p || y.k - x.k).forEach((x) => (l = l.slice(0, x.p) + x.s + l.slice(x.p)));
		return l;
	}).join("\n");
}
