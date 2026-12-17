// ⌘S 다음 버전 저장 — HTML(md 발표 모드.html)의 today · fmSet · saveAs(이름·frontmatter 만들기) · withHighlights · 구버전 처리를 옮김
// 파일 쓰기는 view.ts가 Obsidian vault 기능으로 하고, 여기는 글자 계산만 (시험하기 쉽게)
import { cellAt, nthVisible, toLines } from "./diff";
import type { Cover } from "./edit";
import { type HL, cellKey } from "./highlight";
import { type Insert, type Memo, memoInserts } from "./memo";
import { splitFM } from "./sections";

// 오늘 날짜 (현지 시간). iso = 2026-11-24 · short = 261124
export function today(d = new Date()) {
	const p = (n: number) => String(n).padStart(2, "0");
	const iso = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
	return { iso, short: iso.slice(2).replace(/-/g, "") };
}

// frontmatter 한 줄 바꾸기. 없으면 끝에 추가
export function fmSet(fm: string, key: string, val: string) {
	const re = new RegExp("^" + key + ":.*$", "m");
	return re.test(fm) ? fm.replace(re, `${key}: ${val}`) : `${fm.trim() ? fm + "\n" : ""}${key}: ${val}`; // frontmatter가 없던 파일은 빈 줄 없이
}

// 「v3」·「V3」·「3」 → 3 (못 읽으면 0)
export const verNum = (s: string) => {
	const m = s.trim().match(/^[vV]?(\d+)$/);
	return m ? parseInt(m[1] ?? "0", 10) : 0;
};

// 다음 버전의 파일 이름(확장자 없음)·frontmatter. 표지에서 버전·날짜를 고쳤으면 그 값, 아니면 다음 버전 · 오늘
// 이름 규칙 (11/26 사용자 결정)
// - 「주제_YYMMDD_vN」(내 vault 규칙) → 날짜를 오늘로, 번호 +1
// - 그 밖에 이름 끝이 「_v3」·「 v3」·「-v3」 → 그 숫자만 바꿈, 날짜는 넣지 않음 (Proposal_Acme_v3 → Proposal_Acme_v4)
// - 버전이 없는 이름 → 끝에 「_v2」
// - 번호는 이름과 frontmatter version 중 큰 쪽 +1
export function nextVersion(fm: string, cover: Cover, coverBase: Cover, oldName: string, now = new Date()) {
	const c = cover, b = coverBase;
	const dated = /_\d{6}_v\d+$/i.test(oldName); // 내 규칙 이름이면 parseName이 날짜·버전을 이미 뗌
	const tail = dated ? null : c.topic.match(/^(.*?)([ _-])[vV](\d+)$/);
	const nameVer = dated ? verNum((oldName.match(/_v(\d+)$/i) ?? ["", ""])[1] ?? "") : tail ? parseInt(tail[3] ?? "0", 10) : 0;
	const v = c.version !== b.version && verNum(c.version) ? verNum(c.version) : Math.max(verNum(b.version), nameVer, 1) + 1;
	const t = c.date !== b.date ? { iso: c.date, short: c.date.slice(2).replace(/-/g, "") } : today(now);
	const useDate = dated || /^date:/m.test(fm);
	let f = useDate ? fmSet(fm, "date", t.iso) : fm;
	// 원래 「version: 3」처럼 v 없이 썼으면 그 모양대로
	f = fmSet(f, "version", /^version:\s*\d+\s*$/m.test(fm) ? String(v) : "v" + v);
	f = fmSet(f, "previous", `"[[${oldName}]]"`);
	if (c.type && /^type:/m.test(f)) f = fmSet(f, "type", c.type);
	const head = `${c.pre}${c.type ? `［${c.type}］ ` : ""}`;
	const name = dated ? `${head}${c.topic}_${t.short}_v${v}` : tail ? `${head}${tail[1]}${tail[2]}v${v}` : `${head}${c.topic}_v${v}`;
	return { name, fm: f, version: "v" + v, date: useDate ? t.iso : "" };
}

// 형광펜 위치를 본문에 ==로 다시 넣음. 서식과 겹쳐 못 넣은 개수는 missed
// extra: 같은 줄에 함께 넣을 것 (AI 메모 표시 — memo.ts memoInserts). 위치는 모두 형광펜·메모 뗀 글 기준이라 한 번에 넣음
export function withHighlights(work: string, highlights: HL[], extra: Record<number, Insert[]> = {}) {
	const lines = toLines(work);
	let missed = 0;
	const byLine: Record<string, HL[]> = {};
	highlights.forEach((a) => (byLine[a.j] = byLine[a.j] ?? []).push(a));
	const spansOf: Record<number, [number, number][]> = {};
	const add = (j: number, sp: [number, number]) => (spansOf[j] = spansOf[j] ?? []).push(sp);
	Object.entries(byLine).forEach(([j, list]) => {
		const ck = cellKey(j);
		if (ck) {
			// 표 칸: 그 칸 안에서 찾아 ==로 감쌈
			const c = lines[ck.j] != null ? cellAt(lines[ck.j]!, ck.k) : null;
			if (!c) { missed += list.length; return; }
			list.forEach((a) => {
				const p = nthVisible(c.text, a.text, a.occ);
				if (p < 0) missed++;
				else add(ck.j, [c.start + p, c.start + p + a.text.length]);
			});
			return;
		}
		if (!/^\d+$/.test(j)) return; // 표지 형광펜은 파일명에 넣을 수 없어 화면에서만
		const l = lines[+j];
		if (l == null) { missed += list.length; return; }
		list.forEach((a) => {
			const p = nthVisible(l, a.text, a.occ);
			if (p < 0) missed++;
			else add(+j, [p, p + a.text.length]);
		});
	});
	const touched = new Set([...Object.keys(spansOf), ...Object.keys(extra)].map(Number));
	touched.forEach((j) => {
		const l = lines[j];
		if (l == null) return;
		// 맞닿거나 겹치는 형광펜은 하나로 합침 (「ㅠ」를 두 번 따로 칠해도 ==ㅠ====ㅠ==가 아닌 ==ㅠㅠ==)
		const ins: Insert[] = [...(extra[j] ?? [])];
		const merged: [number, number][] = [];
		(spansOf[j] ?? []).sort((x, y) => x[0] - y[0]).forEach(([s, e]) => {
			const last = merged[merged.length - 1];
			if (last && s <= last[1]) last[1] = Math.max(last[1], e);
			else merged.push([s, e]);
		});
		merged.forEach(([s, e]) => ins.push({ p: s, s: "==", k: 3 }, { p: e, s: "==", k: 0 }));
		// 뒤에서부터 넣어 앞 위치가 밀리지 않게. 같은 자리는 k 순서대로 앞에서 뒤로
		let out = l;
		ins.sort((x, y) => y.p - x.p || y.k - x.k).forEach((x) => (out = out.slice(0, x.p) + x.s + out.slice(x.p)));
		lines[j] = out;
	});
	return { body: lines.join("\n"), missed };
}

// 표시(형광펜·메모)만 바꾼 지금 파일 글 (12/1 결정: 표시만 바뀌면 새 버전 없이 지금 파일에 바로 저장)
// base = 표시를 뗀 본문 · was = 파일에 있던 표시 · now = 바꾼 표시
// 파일에 있던 표시로 본문을 다시 만들어 파일과 똑같을 때만 씀 — 표시 말고 다른 글자가 바뀌지 않게. 아니면 null
export type Marks = { highlights: HL[]; memos: Memo[] };
export function marksText(text: string, base: string, was: Marks, now: Marks): string | null {
	const nt = text.replace(/\r\n/g, "\n"), { body } = splitFM(nt), lines = toLines(base);
	const build = (m: Marks) => withHighlights(base, m.highlights, memoInserts(lines, m.memos).ins).body;
	if (build(was) !== toLines(body).join("\n")) return null;
	return nt.slice(0, nt.length - body.length) + build(now) + ((body.match(/\n*$/) ?? [""])[0]);
}

// 저장할 파일 전체 글
export function fileText(fm: string, body: string) {
	return `---\n${fm}\n---\n${body.replace(/\n*$/, "\n")}`;
}

// 이전 버전 frontmatter의 status → 구버전 (영어 화면은 superseded, 11/26 사용자 결정). status 줄이 없거나 이미 그 값이면 그대로
// (HTML과 달리 frontmatter 안에서만 찾음 — frontmatter에 status가 없을 때 본문의 「status:」 줄을 바꾸지 않게)
export function markOld(text: string, word = "구버전") {
	return text.replace(/^---\n[\s\S]*?\n---(?:\n|$)/, (fm) => fm.replace(/^status:[^\n]*/m, `status: ${word}`));
}
