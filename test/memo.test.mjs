// AI 메모 시험 — 파일에서 떼었다 다시 넣으면 원문 그대로인지 · 고친 뒤에도 메모 구간이 제자리인지
import { test } from "node:test";
import assert from "node:assert/strict";
import { toLines } from "../src/diff.ts";
import { memoInserts, pinFromShown, remapMemos, stripAll, cleanNote, nextNo } from "../src/memo.ts";
import { withHighlights } from "../src/save.ts";

const build = (text, anchors, memos) => withHighlights(text, anchors, memoInserts(toLines(text), memos).ins).body;
const round = (body) => {
	const r = stripAll(body);
	return build(r.text, r.anchors, r.memos);
};
// 메모 구간 글자 (다시 넣은 글에서 %%>n%% ~ %%<n 사이)
const spanOf = (body, n) => {
	const m = body.match(new RegExp(`%%>${n}%%([\\s\\S]*?)%%<${n}(?: ([^%]*))?%%`));
	return m ? { text: m[1], note: m[2] ?? "" } : null;
};

const SAMPLES = {
	한줄: "## 목표\n- %%>1%%원페이저 1개를 섹션 단위로 끊어 검토%%<1 @claude 숫자 기준 넣어 줘%%\n- 다음 줄",
	여러줄: "## 정의\n- 첫 %%>1%%줄 끝부분\n- 가운데 줄\n- 마지막%%<1 @codex 세 줄 합쳐 줘%% 줄",
	같은글자: "- 슬퍼서 ㅠ%%>1%%ㅠㅠ%%<1 @claude 하나만%% 울었음\n- 명명%%>2%%명명%%<2 @claude 이름%% 끝",
	링크: "- 자세한 건 %%>1%%[리서치 문서](https://example.com/a) 참고%%<1 @claude 링크 고쳐 줘%%\n- [[위키|별칭]] %%>2%%뒤%%<2%%\n- 앞 %%>3%%[[위키]]%%<3 링크만%% 뒤",
	코드: "- `%%>1%%코드 안%%<1 x%%`는 메모 아님\n```\n%%>2%%울타리 안%%<2 y%%\n```",
	표: "| 항목 | 값 |\n| --- | --- |\n| 가격 | %%>1%%월 9,900원%%<1 @claude 연 단위로%% |",
	형광펜: "- ==형광 %%>1%%펜== 걸친%%<1 @claude 겹침%% 메모\n- %%>2%%==통째==%%<2 둘 다%%",
	굵게: "- %%>1%%**굵게** 시작%%<1 @claude 굵게%%\n- 끝은 *기울임*%%<3 짝 없음%%",
	번호: "- %%>2%%두 번째 먼저%%<2 @claude 나중%%\n- %%>1%%첫 번째%%<1 @claude 먼저%%",
};

for (const [name, body] of Object.entries(SAMPLES)) {
	test(`떼었다 다시 넣으면 원문 그대로 — ${name}`, () => assert.equal(round(body), body));
}

test("비교·수정용 글엔 메모 표시가 없음", () => {
	const r = stripAll(SAMPLES.한줄);
	assert.equal(r.text, "## 목표\n- 원페이저 1개를 섹션 단위로 끊어 검토\n- 다음 줄");
	assert.equal(r.memos.length, 1);
	assert.equal(r.memos[0].note, "@claude 숫자 기준 넣어 줘");
});

test("인라인 코드 · 코드 블록 안 %%는 메모로 안 읽음", () => {
	const r = stripAll(SAMPLES.코드);
	assert.equal(r.memos.length, 0);
	assert.equal(r.text, SAMPLES.코드);
});

test("짝 없는 표시는 글 그대로", () => {
	const r = stripAll(SAMPLES.굵게);
	assert.equal(r.memos.length, 1);
	assert.match(r.text, /%%<3 짝 없음%%/);
});

test("「ㅠㅠㅠ」 앞에 ㅠ를 더 넣어도 메모 구간이 같은 글자에", () => {
	const r = stripAll(SAMPLES.같은글자), o = toLines(r.text);
	const n = o.slice();
	n[0] = "- 슬퍼서 ㅠ" + o[0].slice("- 슬퍼서 ".length); // 맨 앞 ㅠ 앞에 ㅠ 하나 더 (커서는 넣은 ㅠ 뒤)
	const memos = remapMemos(r.memos, o, n, "- 슬퍼서 ㅠ".length);
	const out = build(n.join("\n"), [], memos);
	assert.equal(out.split("\n")[0], "- 슬퍼서 ㅠㅠ%%>1%%ㅠㅠ%%<1 @claude 하나만%% 울었음");
	assert.equal(out.split("\n")[1], "- 명명%%>2%%명명%%<2 @claude 이름%% 끝");
});

test("「명명명명」 뒤쪽 메모 — 앞 「명명」을 지워도 남은 「명명」에", () => {
	const r = stripAll(SAMPLES.같은글자), o = toLines(r.text), n = o.slice();
	n[1] = "- 명명 끝";
	const out = build(n.join("\n"), [], remapMemos(r.memos, o, n, "- ".length));
	assert.deepEqual(spanOf(out, 2), { text: "명명", note: "@claude 이름" });
});

test("메모 단 줄 앞에 줄을 넣어도 메모 유지 (⌘S 새 버전)", () => {
	const r = stripAll(SAMPLES.여러줄), o = toLines(r.text), n = [o[0], "- 새로 넣은 줄", ...o.slice(1)];
	const out = build(n.join("\n"), [], remapMemos(r.memos, o, n));
	assert.equal(out, "## 정의\n- 새로 넣은 줄\n- 첫 %%>1%%줄 끝부분\n- 가운데 줄\n- 마지막%%<1 @codex 세 줄 합쳐 줘%% 줄");
});

test("메모 구간 글자를 고쳐도 메모는 그 줄에 남고 목록 기호는 안 깨짐", () => {
	const r = stripAll(SAMPLES.한줄), o = toLines(r.text), n = o.slice();
	n[1] = "- 완전히 새 문장";
	const out = build(n.join("\n"), [], remapMemos(r.memos, o, n, n[1].length));
	assert.equal(out.split("\n")[1], "- %%>1%%완전히 새 문장%%<1 @claude 숫자 기준 넣어 줘%%");
});

test("메모 단 줄을 지우면 그 자리 줄로 옮겨 메모 글은 남음", () => {
	const r = stripAll(SAMPLES.한줄), o = toLines(r.text), n = [o[0], o[2]];
	const out = build(n.join("\n"), [], remapMemos(r.memos, o, n));
	assert.deepEqual(spanOf(out, 1), { text: "다음 줄", note: "@claude 숫자 기준 넣어 줘" });
	assert.match(out, /^- %%>1%%/m);
});

test("표 칸 메모 — 앞 칸을 고쳐도 같은 칸에", () => {
	const r = stripAll(SAMPLES.표), o = toLines(r.text), n = o.slice();
	n[2] = "| 가격(부가세 포함) | 월 9,900원 |";
	const out = build(n.join("\n"), [], remapMemos(r.memos, o, n));
	assert.equal(out.split("\n")[2], "| 가격(부가세 포함) | %%>1%%월 9,900원%%<1 @claude 연 단위로%% |");
});

test("화면에서 고른 글자 → 원문 자리 (링크가 낀 줄)", () => {
	// 화면 글자 「자세한 건 리서치 문서 참고」에서 「리서치 문서 참고」를 고름
	const raw = "- 자세한 건 [리서치 문서](https://example.com/a) 참고", R = "자세한 건 리서치 문서 참고";
	const a = R.indexOf("리서치"), b = R.length;
	const memo = { n: 1, note: "@claude 링크", s: pinFromShown(0, R, raw, a, b, "s", raw), e: pinFromShown(0, R, raw, a, b, "e", raw) };
	const out = build(raw, [], [memo]);
	assert.equal(out, "- 자세한 건 %%>1%%[리서치 문서](https://example.com/a) 참고%%<1 @claude 링크%%"); // 링크 안이 아니라 링크 앞에
	assert.equal(stripAll(out).text, raw);
});

test("구간 끝이 링크 글자 안이면 링크 뒤로 (화면에서 「건 리서치 문서」만 고름)", () => {
	const raw = "- 자세한 건 [리서치 문서](https://example.com/a) 참고", R = "자세한 건 리서치 문서 참고";
	const a = R.indexOf("건 "), b = R.indexOf(" 참고");
	const memo = { n: 6, note: "@claude 링크 [고쳐] 줘", s: pinFromShown(0, R, raw, a, b, "s", raw), e: pinFromShown(0, R, raw, a, b, "e", raw) };
	const out = build(raw, [], [memo]);
	assert.equal(out, "- 자세한 %%>6%%건 [리서치 문서](https://example.com/a)%%<6 @claude 링크 [고쳐] 줘%% 참고");
	assert.equal(stripAll(out).text, raw);
	assert.equal(round(out), out);
});

test("화면에서 고른 「ㅠㅠ」가 「ㅠㅠㅠ」 뒤쪽이면 뒤쪽에", () => {
	const raw = "- 슬퍼서 ㅠㅠㅠ 울었음", R = "슬퍼서 ㅠㅠㅠ 울었음", a = 5, b = 7;
	const memo = { n: 1, note: "", s: pinFromShown(0, R, raw, a, b, "s", raw), e: pinFromShown(0, R, raw, a, b, "e", raw) };
	assert.equal(build(raw, [], [memo]), "- 슬퍼서 ㅠ%%>1%%ㅠㅠ%%<1%% 울었음");
});

test("메모 글 정리 · 다음 번호", () => {
	assert.equal(cleanNote(" 50%%로\n줄여 줘 "), "50％％로 줄여 줘");
	assert.equal(nextNo(stripAll(SAMPLES.번호).memos), 3);
});
