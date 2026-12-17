// 형광펜 자리 시험 — 같은 글자가 이어지는 말(ㅠㅠ·명명)에서도 칠한 자리 그대로인지
import { test } from "node:test";
import assert from "node:assert/strict";
import { stripHL, nthIndex, occAt } from "../src/diff.ts";
import { remapHighlights } from "../src/highlight.ts";

// 형광펜이 칠해지는 글자 위치
const at = (lines, a) => {
	const m = typeof a.j === "string" ? a.j.match(/^(\d+):(\d+)$/) : null;
	if (m) {
		const cells = lines[+m[1]].split("|").slice(1, -1).map((c) => c.trim());
		return [+m[1], nthIndex(cells[+m[2]], a.text, a.occ), "칸"];
	}
	return [a.j, nthIndex(lines[a.j], a.text, a.occ)];
};
const lines = (s) => s.split("\n");

test("occAt — 겹쳐 나오는 것도 nthIndex와 같게 셈", () => {
	assert.equal(occAt("ㅠㅠㅠ", "ㅠㅠ", 1), 1);
	assert.equal(nthIndex("ㅠㅠㅠ", "ㅠㅠ", occAt("ㅠㅠㅠ", "ㅠㅠ", 1)), 1);
	assert.equal(occAt("명명 명명", "명", 3), 2);
	assert.equal(occAt("가나다", "나", 1), 0);
});

test("파일의 ==형광펜==이 「ㅠㅠㅠ」 뒤쪽이면 뒤쪽에 칠함", () => {
	const { text, anchors } = stripHL("슬퍼서 ㅠ==ㅠㅠ== 울었음");
	assert.equal(nthIndex(text, anchors[0].text, anchors[0].occ), 5);
});

test("표 칸 안 「ㅠㅠㅠ」 뒤쪽 형광펜도 제자리", () => {
	const { text, anchors } = stripHL("| 항목 | ㅠ==ㅠㅠ== |");
	assert.equal(anchors[0].j, "0:1");
	assert.deepEqual(at(lines(text), anchors[0]), [0, 1, "칸"]);
});

test("줄 끝에 글자를 더해도 형광펜 그대로", () => {
	const o = lines("## 정의\n- 첫 줄에 형광펜 하나"), n = lines("## 정의\n- 첫 줄에 형광펜 하나 추가");
	const r = remapHighlights([{ j: 1, text: "형광펜", occ: 0 }], o, n);
	assert.deepEqual(r.map((a) => at(n, a)), [[1, n[1].indexOf("형광펜")]]);
});

test("앞에 같은 글자를 넣어도 칠한 「명」이 옆으로 안 옮겨 감", () => {
	const o = lines("- 명명 명명 단어"), n = lines("- 명 명명 명명 단어");
	const r = remapHighlights([{ j: 0, text: "명", occ: 2 }], o, n); // 원래 5번 자리(셋째 「명」)
	assert.deepEqual(r.map((a) => at(n, a)), [[0, 7]]);
});

test("앞에 「ㅠㅠ」를 넣어도 칠한 「ㅠㅠ」 제자리", () => {
	const o = lines("- 슬퍼서 ㅠㅠㅠ 울었음"), n = lines("- ㅠㅠ 슬퍼서 ㅠㅠㅠ 울었음");
	const r = remapHighlights([{ j: 0, text: "ㅠㅠ", occ: occAt(o[0], "ㅠㅠ", 7) }], o, n); // 뒤쪽 ㅠㅠ
	assert.deepEqual(r.map((a) => at(n, a)), [[0, 10]]);
});

test("형광펜 글자를 지우면 그 형광펜만 사라지고 같은 줄 다른 형광펜은 남음", () => {
	const o = lines("- 사과 배 포도"), n = lines("- 사과 포도");
	const r = remapHighlights([{ j: 0, text: "배", occ: 0 }, { j: 0, text: "포도", occ: 0 }], o, n);
	assert.deepEqual(r.map((a) => [a.text, ...at(n, a)]), [["포도", 0, 5]]);
});

test("형광펜 글자 안을 고치면 그 형광펜은 사라짐", () => {
	const r = remapHighlights([{ j: 0, text: "형광펜", occ: 0 }], ["- 형광펜 줄"], ["- 형광X펜 줄"]);
	assert.deepEqual(r, []);
});

test("E 수정: 위에 줄을 넣고 형광펜 줄도 고침 → 줄 번호와 자리 모두 따라감", () => {
	const o = lines("## 정의\n- 가 ==\n- 명명 단어\n- 끝"), n = lines("## 정의\n- 새 줄\n- 가 ==\n- 명 명명 단어\n- 끝");
	const r = remapHighlights([{ j: 2, text: "명", occ: 1 }, { j: 3, text: "끝", occ: 0 }], o, n);
	assert.deepEqual(r.map((a) => at(n, a)), [[3, 5], [4, 2]]); // 둘째 「명」(3) → 앞에 「명 」 두 글자 → 5
});

test("E 수정: 여러 줄을 한꺼번에 고쳐도 줄마다 제 형광펜", () => {
	const o = lines("- 하나 사과\n- 둘 배"), n = lines("- 하나 사과 고침\n- 둘 배 고침");
	const r = remapHighlights([{ j: 0, text: "사과", occ: 0 }, { j: 1, text: "배", occ: 0 }], o, n);
	assert.deepEqual(r.map((a) => at(n, a)), [[0, 5], [1, 4]]);
});

test("줄을 통째로 지우면 그 줄 형광펜 사라짐 · 아래 줄은 따라 올라감", () => {
	const o = lines("- 지울 줄\n- 남는 줄"), n = lines("- 남는 줄");
	const r = remapHighlights([{ j: 0, text: "지울", occ: 0 }, { j: 1, text: "남는", occ: 0 }], o, n);
	assert.deepEqual(r.map((a) => at(n, a)), [[0, 2]]);
});

test("표 칸을 고쳐도 칸 형광펜 제자리", () => {
	const o = lines("| 색 | ㅠㅠㅠ |"), n = lines("| 색 | ㅠ ㅠㅠㅠ |");
	const r = remapHighlights([{ j: "0:1", text: "ㅠㅠ", occ: 1 }], o, n);
	assert.deepEqual(r.map((a) => [a.j, ...at(n, a).slice(1)]), [["0:1", 3, "칸"]]);
});

test("표지 항목 형광펜은 그대로", () => {
	const a = { j: "title", text: "제목", occ: 0 };
	assert.deepEqual(remapHighlights([a], ["- 가"], ["- 나"]), [a]);
});

test("같은 글자를 바로 옆에 넣으면 커서 자리로 고친 곳을 가림", () => {
	const o = ["ㅠㅠ"], n = ["ㅠㅠㅠ"], hl = [{ j: 0, text: "ㅠ", occ: 1 }]; // 뒤쪽 ㅠ에 칠함
	assert.deepEqual(remapHighlights(hl, o, n, 1).map((a) => at(n, a)), [[0, 2]]); // 맨 앞에 넣음
	assert.deepEqual(remapHighlights(hl, o, n, 2).map((a) => at(n, a)), [[0, 2]]); // 사이에 넣음
	assert.deepEqual(remapHighlights(hl, o, n, 3).map((a) => at(n, a)), [[0, 1]]); // 끝에 넣음
});

test("명명: 칠한 「명」 바로 앞에 「명」을 넣어도 칠한 글자 그대로", () => {
	const o = ["- 명명 단어"], n = ["- 명명명 단어"], hl = [{ j: 0, text: "명", occ: 0 }]; // 첫 「명」
	assert.deepEqual(remapHighlights(hl, o, n, 3).map((a) => at(n, a)), [[0, 3]]); // 첫 명 앞(2)에 넣고 커서 3
});

test("한 줄 두 군데를 고쳐도 사이의 형광펜 제자리", () => {
	const o = ["- 가 ㅠㅠ 나"], n = ["- 가가 ㅠㅠ 나나"];
	const r = remapHighlights([{ j: 0, text: "ㅠㅠ", occ: 0 }], o, n, 10);
	assert.deepEqual(r.map((a) => at(n, a)), [[0, 5]]);
});

test("링크가 있는 줄을 고쳐도 링크 뒤 형광펜 제자리 (주소 안으로 안 들어감)", () => {
	const o = lines("- [자료](자료.md) 자료"), n = lines("- 앞 [자료](자료.md) 자료");
	const r = remapHighlights([{ j: 0, text: "자료", occ: 1 }], o, n);
	assert.deepEqual(r, [{ j: 0, text: "자료", occ: 1 }]);
	// 앞 글자 「자료」에 링크를 씌워도 뒤 「자료」 그대로 (화면 순번 1)
	const r2 = remapHighlights([{ j: 0, text: "자료", occ: 1 }], lines("- 자료 자료"), lines("- [자료](자료.md) 자료"), 15);
	assert.deepEqual(r2, [{ j: 0, text: "자료", occ: 1 }]);
});
