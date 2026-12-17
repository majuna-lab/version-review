// 바로 수정 — HTML(md 발표 모드.html)의 lineTarget · shownTextBefore · mapOffset · finishLineEdit 계산 부분을 옮김
// 화면 요소를 바꾸는 일은 view.ts가 하고, 여기는 「어느 줄 · 커서 어디 · 고친 값을 본문에 어떻게 넣나」만
import { diffChars } from "diff";
import { cellAt, joinRow, toLines } from "./diff";
import { LINE_SEL, cellKey, lineKey } from "./highlight";

export interface Cover { pre: string; type: string; topic: string; version: string; date: string; [k: string]: string }
export const META = ["version", "date"];

// 클릭한 화면 요소 → 그 줄 요소와 원본 줄 번호
export function lineTarget(track: HTMLElement, target: HTMLElement) {
	const el = target.closest<HTMLElement>(LINE_SEL);
	if (!el || !track.contains(el)) return null;
	const m = el.querySelector<HTMLElement>(":scope > i[data-l], :scope > .now > i[data-l], :scope > p > i[data-l]");
	return m ? { el, j: lineKey(m.dataset.l ?? "") } : null;
}

// 클릭한 자리까지 화면 글자 수 (수정 전 문장·하위 목록·지운 글자·참고 줄은 빼고 셈)
export function shownTextBefore(el: HTMLElement, node: Node, offset: number) {
	const skip = (x: Node) => {
		for (let p = x.parentElement; p && p !== el; p = p.parentElement) if (p.matches(".was, ul, ol, del, rt, .vr-note, .vr-memo-card")) return true;
		return false;
	};
	const w = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
	let text = "", n = -1;
	for (let x = w.nextNode(); x; x = w.nextNode()) {
		if (skip(x)) continue;
		if (x === node) n = text.length + offset;
		text += x.textContent ?? "";
	}
	return { text, n: n < 0 ? text.length : n };
}

// 화면 글자 위치 → 원본(md) 글자 위치 (굵게 ** 같은 기호 때문에 둘이 다름)
export function mapOffset(shown: string, raw: string, n: number) {
	let a = 0, b = 0;
	for (const p of diffChars(shown, raw)) {
		const len = p.value.length;
		if (p.added) { if (a >= n) break; b += len; continue; }
		if (p.removed) { if (a + len >= n) return b; a += len; continue; }
		if (a + len >= n) return b + (n - a);
		a += len; b += len;
	}
	return Math.min(b, raw.length);
}

// 수정 칸에 넣을 원본 글: 줄 앞 기호(- · 1. · ##)는 빼고 내용만
export function rawOf(work: string, cover: Cover, j: number | string) {
	const lines = toLines(work), ck = cellKey(j);
	const raw = ck ? (cellAt(lines[ck.j] ?? "", ck.k)?.text ?? "").replace(/\\\|/g, "|") : typeof j === "string" ? (cover[j] ?? "") : (lines[j] ?? "");
	const head = typeof j === "string" ? "" : (raw.match(/^(\s*(?:[-*+]\s+|\d+\.\s+|#{1,6}\s+)?)/) ?? [""])[0];
	return { head, content: raw.slice(head.length) };
}

// 고친 값을 본문(work)·표지(cover)에 넣은 결과. warn은 표지 버전·날짜 형식이 틀렸을 때 "version"·"date" (알림 문구는 view.ts에서 i18n으로)
export function applyLine(work: string, cover: Cover, j: number | string, head: string, value: string) {
	const ck = cellKey(j);
	const next = { work, cover: { ...cover }, warn: "" };
	if (ck) { // 표 칸: 그 칸만 바꿈 (|는 \|로)
		const lines = toLines(work), c = cellAt(lines[ck.j] ?? "", ck.k);
		if (c) {
			c.r.cells[ck.k] = ` ${value.replace(/\n/g, " ").trim().replace(/(?<!\\)\|/g, "\\|")} `;
			lines[ck.j] = joinRow(c.r, c.r.cells);
			next.work = lines.join("\n") + "\n";
		}
	} else if (typeof j === "string") { // 표지 (타입·주제·버전·날짜)
		let v = value.replace(/\n/g, " ").trim();
		if (j === "version" && /^v?\d+$/i.test(v)) v = "v" + parseInt(v.replace(/v/i, ""));
		else if (j === "date" && /^\d{2,4}[-./]?\d{1,2}[-./]?\d{1,2}$/.test(v)) {
			const m = v.match(/^(\d{2})(\d{2})(\d{2})$/) ?? v.match(/^(\d{2,4})[-./]?(\d{1,2})[-./]?(\d{1,2})$/);
			if (m) v = `${(m[1] ?? "").length === 2 ? "20" + m[1] : m[1]}-${(m[2] ?? "").padStart(2, "0")}-${(m[3] ?? "").padStart(2, "0")}`;
		} else if (META.includes(j)) {
			if (v && v !== cover[j]) next.warn = j === "version" ? "version" : "date";
			v = "";
		}
		next.cover[j] = v || (cover[j] ?? "");
	} else {
		const lines = toLines(work);
		lines[j] = head + value.replace(/\n/g, " ");
		next.work = lines.join("\n") + "\n";
	}
	return next;
}
