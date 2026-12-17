// 수정 칸 ⌘B · ⌘I · ⌘K 계산 시험 — 고른 글자를 감싸고, 이미 감싸져 있으면 풂
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatEdit } from "../src/format.ts";

// 결과를 적용한 글과 새 선택 범위
const run = (v, s, e, kind) => {
	const r = formatEdit(v, s, e, kind);
	return { v: v.slice(0, r.a) + r.text + v.slice(r.b), sel: [r.s, r.e] };
};

test("굵게: 고른 글자를 ** 로 감싸고 그 글자를 계속 고름", () => {
	assert.deepEqual(run("가나다라", 1, 3, "bold"), { v: "가**나다**라", sel: [3, 5] });
});
test("굵게: 이미 굵은 글자 안쪽을 고르고 다시 누르면 풂", () => {
	assert.deepEqual(run("가**나다**라", 3, 5, "bold"), { v: "가나다라", sel: [1, 3] });
});
test("굵게: ** 까지 같이 고르고 누르면 풂", () => {
	assert.deepEqual(run("가**나다**라", 1, 7, "bold"), { v: "가나다라", sel: [1, 3] });
});
test("굵게: 고른 게 없으면 **** 넣고 커서를 가운데", () => {
	assert.deepEqual(run("가나", 1, 1, "bold"), { v: "가****나", sel: [3, 3] });
});
test("기울임: * 로 감쌈", () => {
	assert.deepEqual(run("가나다", 1, 2, "italic"), { v: "가*나*다", sel: [2, 3] });
});
test("기울임: 굵은 글자 안에서 누르면 굵게를 풀지 않고 기울임을 더함", () => {
	assert.deepEqual(run("**나**", 2, 3, "italic"), { v: "***나***", sel: [3, 4] });
});
test("기울임: 굵게+기울임(***)에서 누르면 기울임만 풂", () => {
	assert.deepEqual(run("***나***", 3, 4, "italic"), { v: "**나**", sel: [2, 3] });
});
test("굵게: 기울임 글자 안에서 누르면 굵게를 더함", () => {
	assert.deepEqual(run("*나*", 1, 2, "bold"), { v: "***나***", sel: [3, 4] });
});
test("링크: 고른 글자를 [글자]() 로, 커서는 괄호 안", () => {
	assert.deepEqual(run("가나다", 1, 2, "link"), { v: "가[나]()다", sel: [5, 5] });
});
test("링크: 고른 게 없으면 []() 넣고 커서는 대괄호 안", () => {
	assert.deepEqual(run("가", 1, 1, "link"), { v: "가[]()", sel: [2, 2] });
});
