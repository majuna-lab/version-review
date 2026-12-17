// 수정 칸 ⌘B · ⌘I · ⌘K (Windows는 Ctrl) — 고른 글자를 md 기호로 감싸고, 이미 감싸져 있으면 풂
// 결과: 글의 [a, b) 를 text 로 바꾸고 선택을 [s, e] 로 (바꾸기는 view가 해서 ⌘Z로 되돌릴 수 있게)
export type FormatKind = "bold" | "italic" | "link";
export interface FormatResult {
	a: number;
	b: number;
	text: string;
	s: number;
	e: number;
}

const starsBefore = (v: string, i: number) => {
	let n = 0;
	while (i - n - 1 >= 0 && v[i - n - 1] === "*") n++;
	return n;
};
const starsAfter = (v: string, i: number) => {
	let n = 0;
	while (v[i + n] === "*") n++;
	return n;
};
// 별 개수로 굵게(**)·기울임(*)이 걸려 있는지: 1 = 기울임 · 2 = 굵게 · 3 이상 = 둘 다
const has = (stars: number, len: number) => (len === 2 ? stars >= 2 : stars === 1 || stars >= 3);

export function formatEdit(v: string, s: number, e: number, kind: FormatKind): FormatResult {
	const sel = v.slice(s, e);
	if (kind === "link") {
		const text = `[${sel}]()`;
		const c = sel ? s + sel.length + 3 : s + 1;
		return { a: s, b: e, text, s: c, e: c };
	}
	const m = kind === "bold" ? "**" : "*", L = m.length;
	// 고른 글자 바깥에 기호가 있으면 풂
	if (sel && has(Math.min(starsBefore(v, s), starsAfter(v, e)), L)) {
		return { a: s - L, b: e + L, text: sel, s: s - L, e: e - L };
	}
	// 기호까지 같이 골랐으면 풂
	if (sel.length > 2 * L && has(Math.min(starsAfter(sel, 0), starsBefore(sel, sel.length)), L)) {
		const inner = sel.slice(L, sel.length - L);
		return { a: s, b: e, text: inner, s, e: s + inner.length };
	}
	return { a: s, b: e, text: m + sel + m, s: s + L, e: e + L };
}
