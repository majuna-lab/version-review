// 수정 칸 안 ⌘Z · ⌘⇧Z 기록 시험 — 이어 친 글자는 한 단계, 서식은 한 번이 한 단계
import { test } from "node:test";
import assert from "node:assert/strict";
import { TextHistory, kindOf } from "../src/textundo.ts";

const st = (v, s = v.length, e = s) => ({ v, s, e });

test("⌘B 한 번 → ⌘Z로 원래 글자와 선택이 돌아옴 → ⌘⇧Z로 다시", () => {
	const h = new TextHistory(st("두 번째"));
	h.select(0, 2);
	h.change({ v: "**두 **번째", s: 2, e: 4 }, "format", 0);
	assert.deepEqual(h.undo(), { v: "두 번째", s: 0, e: 2 });
	assert.equal(h.undo(), null);
	assert.deepEqual(h.redo(), { v: "**두 **번째", s: 2, e: 4 });
});

test("글자 입력 → ⌘B → ⌘Z 두 번이면 서식, 그다음 입력 순서로 돌아감", () => {
	const h = new TextHistory(st("가"));
	h.change(st("가나"), "insert", 0);
	h.change(st("가나다"), "insert", 100); // 이어 침 → 한 단계
	h.select(0, 3);
	h.change({ v: "**가나다**", s: 2, e: 5 }, "format", 200);
	assert.equal(h.undo().v, "가나다");
	assert.deepEqual(h.undo(), st("가"));
	assert.equal(h.undo(), null);
});

test("1초 넘게 쉬거나 커서를 옮기면 다른 단계", () => {
	const h = new TextHistory(st("a"));
	h.change(st("ab"), "insert", 0);
	h.change(st("abc"), "insert", 1500);
	assert.equal(h.undo().v, "ab");
	const g = new TextHistory(st("ab"));
	g.change(st("abc"), "insert", 0);
	g.select(0, 0);
	g.change({ v: "xabc", s: 1, e: 1 }, "insert", 10);
	assert.equal(g.undo().v, "abc");
	assert.equal(g.undo().v, "ab");
});

test("입력 뒤 지우기는 다른 단계 · 서식은 연달아도 한 번씩", () => {
	const h = new TextHistory(st(""));
	h.change(st("ㅠㅠㅠ"), "insert", 0);
	h.change(st("ㅠㅠ"), "delete", 10);
	assert.equal(h.undo().v, "ㅠㅠㅠ");
	const f = new TextHistory(st("x", 0, 1));
	f.change({ v: "**x**", s: 2, e: 3 }, "format", 0);
	f.change({ v: "***x***", s: 3, e: 4 }, "format", 10);
	assert.equal(f.undo().v, "**x**");
	assert.equal(f.undo().v, "x");
});

test("되돌린 뒤 새로 고치면 ⌘⇧Z 기록은 버림", () => {
	const h = new TextHistory(st("a"));
	h.change(st("ab"), "insert", 0);
	h.undo();
	h.change(st("ac"), "insert", 5000);
	assert.equal(h.redo(), null);
});

test("입력 종류 나누기", () => {
	assert.equal(kindOf("insertText"), "insert");
	assert.equal(kindOf("insertCompositionText"), "insert");
	assert.equal(kindOf("deleteContentBackward"), "delete");
	assert.equal(kindOf("insertFromPaste"), "other");
	assert.equal(kindOf("insertLineBreak"), "other");
});
