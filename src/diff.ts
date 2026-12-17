// 변경 표시 — HTML(md 발표 모드.html)의 stripHL · sim ~ mergeLines · mergedMarkdown을 옮김
// 결과는 <ins>·<del>·<span class="was|now"> 가 섞인 md. 화면 모양은 styles.css 「변경 표시」
// 바뀜(주황) = ins.chg · 수정 전·지운 말(회색 취소선) = del · 많이 바뀐 줄의 수정 전 문장 = .was
import { diffArrays, diffChars, diffWordsWithSpace } from "diff";

type Part = { value: string; added?: boolean; removed?: boolean };

export const toLines = (t: string) => t.replace(/\n+$/, "").split("\n");

// ── 표 줄 다루기
export const isRow = (l: string) => /^\s*\|/.test(l);
export const isSep = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
const PREFIX = /^(\s*(?:[-*+]\s+|\d+\.\s+|#{1,6}\s+)?(?:참고:\s*)?)/;
const pre = (l: string) => (l.match(PREFIX) ?? [""])[0];
const isImg = (l: string) => /^\s*!\[/.test(l.slice(pre(l).length));

interface Row { lead: string; cells: string[]; trail: string }
export function splitRow(l: string): Row {
	const m = l.match(/^(\s*\|)(.*?)(\|\s*)$/);
	if (!m) return { lead: "", cells: [l], trail: "" };
	return { lead: m[1] ?? "", cells: (m[2] ?? "").split(/(?<!\\)\|/), trail: m[3] ?? "" };
}
export const joinRow = (r: Row, cells: string[]) => r.lead + cells.join("|") + r.trail;
function rowCells(l: string, fn: (t: string, k: number) => string) {
	const r = splitRow(l);
	return joinRow(r, r.cells.map((c, k) => { const t = c.trim(); return t ? c.replace(t, fn(t, k)) : c; }));
}
export function nthIndex(s: string, x: string, n: number) {
	let p = -1;
	for (let k = 0; k <= n; k++) { p = s.indexOf(x, p + 1); if (p < 0) return -1; }
	return p;
}
// p 자리의 x가 nthIndex로 몇 번째인지 (겹쳐 나오는 것도 셈 — 「ㅠㅠㅠ」의 뒤쪽 「ㅠㅠ」는 1번째). nthIndex와 같은 셈법이어야 칠하는 자리가 안 밀림
export function occAt(s: string, x: string, p: number) {
	let n = 0;
	for (let q = s.indexOf(x); q >= 0 && q < p; q = s.indexOf(x, q + 1)) n++;
	return n;
}
// 원문 줄에서 화면에 안 보이는 구간 [시작, 끝) — 링크 주소 · 별칭 있는 위키 링크의 대상 · 그림 · HTML 태그 (인라인 코드 안은 보이는 글자)
// 형광펜 순번은 화면 글자로 세므로, 원문에서 셀 때 이 구간에 걸친 글자는 빼야 같은 글자를 가리킴 (11/27: 빼지 않아 링크 주소 안에 ==가 들어감)
const HIDDEN = /!\[\[[^\]\n]*\]\]|(\[\[)([^\]|\n]+\|)?[^\]\n]*(\]\])|!\[[^\]\n]*\]\([^)\n]*\)|(\[)[^\]\n]*(\]\([^)\n]*\))|<!--.*?-->|<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^>\n]*)?\/?>/g;
export function hiddenSpans(l: string): [number, number][] {
	const out: [number, number][] = [];
	let pos = 0;
	l.split(/(`[^`\n]*`)/).forEach((part, k) => {
		if (!(k % 2)) {
			for (const m of part.matchAll(HIDDEN)) {
				const s = pos + (m.index ?? 0), e = s + m[0].length;
				if (m[1] != null) out.push([s, s + 2 + (m[2]?.length ?? 0)], [e - 2, e]); // [[대상| 와 ]] — 별칭(없으면 대상)만 보임
				else if (m[4] != null) out.push([s, s + 1], [e - (m[5]?.length ?? 0), e]); // [ 와 ](주소) — 링크 글자만 보임
				else out.push([s, e]); // 그림 · 주석 · 태그는 통째로
			}
		}
		pos += part.length;
	});
	return out;
}
const isHidden = (hid: [number, number][], s: number, e: number) => hid.some(([a, b]) => s < b && a < e);
// nthIndex · occAt와 같은 셈법(겹쳐 나오는 것도 셈)이되, 화면에 안 보이는 구간에 걸친 것은 세지 않음 — 원문 줄에서 셀 때 씀
export function nthVisible(s: string, x: string, n: number) {
	const hid = hiddenSpans(s);
	for (let p = s.indexOf(x), k = 0; p >= 0; p = s.indexOf(x, p + 1)) {
		if (isHidden(hid, p, p + x.length)) continue;
		if (k++ === n) return p;
	}
	return -1;
}
// p 자리의 x가 nthVisible로 몇 번째인지. p가 안 보이는 구간에 걸치면 -1
export function occVisible(s: string, x: string, p: number) {
	const hid = hiddenSpans(s);
	if (isHidden(hid, p, p + x.length)) return -1;
	let n = 0;
	for (let q = s.indexOf(x); q >= 0 && q < p; q = s.indexOf(x, q + 1)) if (!isHidden(hid, q, q + x.length)) n++;
	return n;
}
export function cellAt(line: string, k: number) {
	const r = splitRow(line);
	let pos = r.lead.length;
	for (let i = 0; i < k; i++) pos += (r.cells[i] ?? "").length + 1;
	const c = r.cells[k];
	if (c == null) return null;
	const pad = c.length - c.trimStart().length;
	return { r, start: pos + pad, text: c.trim() };
}

// ── ==하이라이트==를 본문에서 떼어 냄 (비교·수정은 하이라이트 없는 글로). 위치는 anchors에
export interface Anchor { j: number | string; text: string; occ: number }
export function stripHL(body: string): { text: string; anchors: Anchor[] } {
	const anchors: Anchor[] = [];
	const text = body.split("\n").map((l, j) => {
		// 인라인 코드(`...`) 안의 ==는 하이라이트가 아니므로 건너뜀
		let out = "";
		const mine: { a: Anchor; p: number }[] = [];
		l.split(/(`[^`\n]*`)/).forEach((part, k) => {
			if (k % 2) { out += part; return; }
			let last = 0;
			part.replace(/==([^=\n]+)==/g, (m: string, x: string, pos: number) => {
				out += part.slice(last, pos); last = pos + m.length;
				const a = { j, text: x, occ: 0 };
				anchors.push(a);
				mine.push({ a, p: out.length });
				out += x; return m;
			});
			out += part.slice(last);
		});
		mine.forEach(({ a, p }) => (a.occ = occVisible(out, a.text, p))); // 줄 전체가 만들어진 뒤에 셈 (뒤 글자와 겹치는 것까지)
		return out;
	}).join("\n");
	// 표 줄의 하이라이트는 「줄:칸」 기준으로 바꿔 둠
	const lines = text.split("\n");
	anchors.forEach((a) => {
		const line = lines[a.j as number] ?? "";
		if (!isRow(line)) return;
		const p = nthVisible(line, a.text, a.occ), r = splitRow(line);
		for (let k = 0, pos = r.lead.length; k < r.cells.length; pos += (r.cells[k++] ?? "").length + 1) {
			if (p < pos + (r.cells[k] ?? "").length) {
				const c = cellAt(line, k);
				if (c) { a.j = `${a.j}:${k}`; a.occ = occVisible(c.text, a.text, p - c.start); }
				break;
			}
		}
	});
	return { text, anchors };
}

// ── 비교: 줄 단위로 맞춘 뒤, 비슷한 줄끼리는 단어 단위로 비교
// 굵게·기울임 기호(*)를 뺀 글 — 서식만 바뀐 건 내용 수정이 아니라 표시하지 않음 (11/27 사용자 결정)
const plain = (s: string) => s.replace(/\*+/g, "");
function sim(a: string, b: string) {
	a = plain(a.slice(pre(a).length)); b = plain(b.slice(pre(b).length)); // 목록 기호·「참고:」·굵게 기호는 빼고 비교
	if (!a.trim() && !b.trim()) return 1;
	const same = (diffChars(a, b) as Part[]).filter((p) => !p.added && !p.removed).reduce((s, p) => s + p.value.length, 0);
	return (2 * same) / (a.length + b.length || 1);
}
const tag = (l: string) => { const m = l.slice(pre(l).length).match(/^\(([^)]+)\)/); return m ? (m[1] ?? "") : ""; };

type Op = { t: "pair"; o: string; n: string } | { t: "ins"; n: string } | { t: "del"; o: string };
// 바뀐 묶음 안에서 옛 줄과 새 줄의 짝을 찾음 (순서 유지, 비슷한 정도 합이 가장 큰 짝)
function pairBlock(olds: string[], news: string[]): Op[] {
	const n = olds.length, m = news.length;
	const S = olds.map((o) => news.map((x) => {
		let s = sim(o, x);
		if (tag(o) && tag(x) && tag(o) !== tag(x)) s *= 0.5; // 「(구분)」이 다르면 다른 항목
		return s >= 0.5 ? s : -1;
	}));
	const s = (i: number, j: number) => S[i]?.[j] ?? -1;
	const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
	const d = (i: number, j: number) => dp[i]?.[j] ?? 0;
	for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++)
		dp[i]![j] = Math.max(d(i - 1, j), d(i, j - 1), s(i - 1, j - 1) > 0 ? d(i - 1, j - 1) + s(i - 1, j - 1) : -Infinity);
	const ops: Op[] = [];
	let i = n, j = m;
	while (i > 0 || j > 0) {
		if (i > 0 && j > 0 && s(i - 1, j - 1) > 0 && d(i, j) === d(i - 1, j - 1) + s(i - 1, j - 1)) ops.push({ t: "pair", o: olds[--i]!, n: news[--j]! });
		else if (j > 0 && (i === 0 || d(i, j) === d(i, j - 1))) ops.push({ t: "ins", n: news[--j]! });
		else ops.push({ t: "del", o: olds[--i]! });
	}
	return ops.reverse();
}

// ── 표: 칸 단위로 비교 (줄 전체에 표시를 씌우면 표가 깨지므로)
const rowIns = (l: string, who: string) => isSep(l) ? l : rowCells(l, (t) => `<ins class="${who}">${t}</ins>`);
const rowDel = (l: string, who: string) => isSep(l) ? l : rowCells(l, (t) => `<del class="${who}">${t}</del>`);
function rowMerge(a: string, b: string, who: string): string[] {
	if (isSep(a) || isSep(b)) return [b];
	const ra = splitRow(a), rb = splitRow(b);
	if (ra.cells.length !== rb.cells.length) return [rowIns(b, who)]; // 칸 수가 바뀐 줄은 새 줄만
	return [joinRow(rb, rb.cells.map((c, k) => {
		const x = (ra.cells[k] ?? "").trim(), y = c.trim();
		if (x === y) return c;
		const html = !y ? `<del class="${who}">${x}</del>` : !x ? `<ins class="${who}">${y}</ins>` : wordMerge(x, y, who).join("");
		return y ? c.replace(y, html) : ` ${html} `;
	}))];
}
export function wholeIns(l: string, who: string): string {
	if (isRow(l)) return rowIns(l, who);
	const p = pre(l), rest = l.slice(p.length);
	return rest.trim() ? `${p}<ins class="${who}">${rest}</ins>` : l;
}
export function wholeDel(l: string, who: string): string | null {
	if (isRow(l)) return rowDel(l, who);
	const p = pre(l), rest = l.slice(p.length);
	if (!rest.trim()) return null;
	if (/^#/.test(p.trim())) return `<del class="${who}">${l.trim()}</del>`; // 지운 제목은 섹션을 만들지 않게 문단으로
	const lp = (l.match(/^(\s*(?:[-*+]\s+|\d+\.\s+)?)/) ?? [""])[0]; // 「참고:」까지 함께 지움
	return `${lp}<del class="${who}">${l.slice(lp.length)}</del>`;
}
export function wordMerge(a: string, b: string, who: string): string[] {
	if (isRow(a) && isRow(b)) return rowMerge(a, b, who);
	if (isRow(a) || isRow(b) || isImg(a) || isImg(b)) return [wholeDel(a, who), wholeIns(b, who)].filter((x): x is string => !!x); // 그림은 옛 그림(흐리게) + 새 그림
	const pa = pre(a), pb = pre(b);
	if (pa !== pb) return [wholeDel(a, who), wholeIns(b, who)].filter((x): x is string => !!x); // 목록↔제목처럼 형태가 바뀐 줄
	const head = (pb.match(/^(\s*(?:[-*+]\s+|\d+\.\s+|#{1,6}\s+)?)/) ?? [""])[0], label = pb.slice(head.length); // label: 「참고: 」
	const ca = a.slice(pa.length), cb = b.slice(pb.length);
	if (plain(ca) === plain(cb)) return [b]; // 굵게·기울임만 바뀜 → 새 줄 그대로 (표시 없음)
	const line = (was: string, now: string) => `${head}<span class="was">${label}${was}</span><span class="now">${label}${now}</span>`;
	// 많이 바뀐 줄: 수정 전 문장 그대로 위에, 새 문장 통째로 색
	if (sim(a, b) < 0.6) return [line(ca, `<ins class="${who}">${cb}</ins>`)];
	// 가까이 붙은 변경(사이가 공백이나 한 글자뿐)은 하나로 묶어 「지운 말 → 새 말」 순서로
	const parts = diffWordsWithSpace(ca, cb) as Part[];
	const groups: (string | { del: string; ins: string })[] = [];
	let g: { del: string; ins: string } | null = null;
	parts.forEach((p, k) => {
		const changed = p.added || p.removed;
		const glue = !changed && g && p.value.trim().length <= 1 && parts.slice(k + 1).some((q) => q.added || q.removed);
		if (changed || glue) {
			if (!g) { g = { del: "", ins: "" }; groups.push(g); }
			if (!p.added) g.del += p.value;
			if (!p.removed) g.ins += p.value;
		} else { g = null; groups.push(p.value); }
	});
	// 바꾼 말: 원래 자리에 작은 회색 취소선 옛말 + 주황 새말 / 새로 넣은 말: 주황 글씨 / 지운 말: 작은 회색 취소선
	const now = groups.map((x) => {
		if (typeof x === "string") return x;
		if (plain(x.del) === plain(x.ins)) return x.ins; // 이 말은 굵게·기울임만 바뀜
		const d = x.del.trim(), n = x.ins.trim();
		const src = n ? x.ins : x.del;
		const lead = (src.match(/^\s*/) ?? [""])[0], trail = (src.match(/\s*$/) ?? [""])[0];
		if (d && n) return `${lead}<del class="${who} old">${d}</del><ins class="${who}">${n}</ins>${trail}`;
		if (n) return `${lead}<ins class="${who}">${n}</ins>${trail}`;
		return d ? `${lead}<del class="${who}">${d}</del>${trail}` : x.ins;
	}).join("");
	return [head + label + now];
}

// ── 줄 끝에 원본 줄 번호 표식 (수정 단계에서 쓰임. 코드 블록·표 구분줄·빈 줄 제외)
function editableLines(lines: string[]) {
	let fence = false;
	return lines.map((l) => {
		if (/^\s*```/.test(l)) { fence = !fence; return false; }
		return !fence && !!l.trim() && !/^\s*---/.test(l) && !isSep(l);
	});
}
function mark(l: string, j: number, ok: boolean[]) {
	if (!l || !ok[j]) return l;
	if (isRow(l)) { let k = 0; const r = splitRow(l); return joinRow(r, r.cells.map((c) => c.replace(/\s*$/, (m) => `<i data-l="${j}:${k++}"></i>` + m))); } // 표는 칸마다 「줄:칸」
	return `${l}<i data-l="${j}"></i>`;
}
// old → new 비교. old 각 줄을 어떻게 그릴지는 render(i)가 정함 (앞 단계 표시를 이어받기 위해)
type RenderFn = (i: number, fn: ((l: string) => string | string[] | null) | null) => (string | null)[];
export function mergeLines(olds: string[], news: string[], who: string, render: RenderFn): string[] {
	const out: (string | null)[] = [];
	let i = 0, j = 0;
	const ok = editableLines(news);
	const keep = (arr: (string | null)[]) => {
		const a = arr.filter((l): l is string => l !== null);
		if (a.length) a[a.length - 1] = mark(a[a.length - 1]!, j, ok);
		j++; out.push(...a);
	};
	const parts = diffArrays(olds, news) as { value: string[]; added?: boolean; removed?: boolean }[];
	for (let k = 0; k < parts.length; k++) {
		const p = parts[k]!;
		if (!p.added && !p.removed) { p.value.forEach(() => keep(render(i++, null))); continue; }
		const removed = p.removed ? p.value : [];
		const next = parts[k + 1];
		const added = p.removed && next?.added ? parts[++k]!.value : p.added ? p.value : [];
		pairBlock(removed, added).forEach((op) => {
			if (op.t === "ins") keep([wholeIns(op.n, who)]);
			else if (op.t === "del") out.push(...render(i++, (l) => wholeDel(l, who)));
			else { const n = op.n; keep(render(i++, (l) => wordMerge(l, n, who))); }
		});
	}
	return out.filter((l): l is string => l !== null);
}

// ── 직전 버전(prev) → 현재 버전(base) → 고치는 중인 본문(work)을 한 md로
// prev가 null이면 비교 없음. who: 'chg'(바뀜 주황) · 'saved'(방금 저장, 5단계)
export function mergedMarkdown(prev: string | null, base: string, work: string = base, who = "chg"): string {
	const baseL = toLines(base), workL = toLines(work);
	const preL: string[][] = baseL.map(() => []); // 현재 버전 각 줄 앞에 붙는 「지운 줄」
	const shown = baseL.slice(); // 현재 버전 각 줄의 표시용 문자열
	const tail: string[] = [];
	if (prev != null) {
		const prevL = toLines(prev);
		let bi = 0;
		let pending: string[] = [];
		const parts = diffArrays(prevL, baseL) as { value: string[]; added?: boolean; removed?: boolean }[];
		parts.forEach((p, k) => {
			if (!p.added && !p.removed) { p.value.forEach(() => { preL[bi]!.push(...pending); pending = []; bi++; }); return; }
			if (p.added && k > 0 && parts[k - 1]!.removed) return; // 앞 묶음에서 처리됨
			const removed = p.removed ? p.value : [];
			const added = p.removed ? (parts[k + 1]?.added ? parts[k + 1]!.value : []) : p.value;
			pairBlock(removed, added).forEach((op) => {
				if (op.t === "del") { const d = wholeDel(op.o, who); if (d) pending.push(d); }
				else if (op.t === "ins") { preL[bi]!.push(...pending); pending = []; shown[bi++] = wholeIns(op.n, who); }
				else {
					const r = wordMerge(op.o, op.n, who);
					pending.push(...r.slice(0, -1)); preL[bi]!.push(...pending); pending = [];
					shown[bi++] = r[r.length - 1]!;
				}
			});
		});
		tail.push(...pending);
	}
	// 현재 버전 → 고치는 중인 본문 (주황). 손댄 줄은 앞 단계 표시 대신 이 비교 결과로
	const out = mergeLines(baseL, workL, "chg", (i, fn) =>
		fn ? [...preL[i]!, ...([] as (string | null)[]).concat(fn(baseL[i]!))] : [...preL[i]!, shown[i]!]);
	return [...out, ...tail].join("\n");
}

// previous: "[[이름]]" → 이름 (없으면 빈 글자)
export const previousLink = (v: string) => (v.match(/\[\[([^\]|#]+)/)?.[1] ?? v.replace(/^["']|["']$/g, "")).trim();
