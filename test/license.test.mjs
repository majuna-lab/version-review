// Pro 체험·라이선스 판단 시험 (src/license.ts). 실제 Gumroad 응답 모양은 「License keys」 도움말 기준
import { test } from "node:test";
import assert from "node:assert/strict";
import { allowed, cleanKey, dueForRecheck, earlierStart, interpret, keyRecord, pickRecord, sameRecord, stateOf } from "../src/license.ts";

const DAY = 86_400_000;
const now = Date.UTC(2026, 10, 26);

test("체험 전: Pro 열림, 체험 시작 기록 없음", () => {
	const s = stateOf({}, now);
	assert.equal(s.kind, "unstarted");
	assert.ok(allowed(s));
});

test("체험 첫날 14일 남음 · 13일 지나면 1일 · 14일 지나면 끝", () => {
	assert.deepEqual(stateOf({ trialStart: now }, now), { kind: "trial", daysLeft: 14 });
	assert.deepEqual(stateOf({ trialStart: now - 13 * DAY }, now), { kind: "trial", daysLeft: 1 });
	const end = stateOf({ trialStart: now - 14 * DAY }, now);
	assert.equal(end.kind, "expired");
	assert.ok(!allowed(end));
});

test("컴퓨터 시간을 앞으로 돌려도 14일을 넘지 않음", () => {
	assert.deepEqual(stateOf({ trialStart: now + 5 * DAY }, now), { kind: "trial", daysLeft: 14 });
});

test("키가 있으면 체험이 끝나도 Pro · 잠긴 키면 잠김", () => {
	assert.equal(stateOf({ trialStart: now - 100 * DAY, key: "K" }, now).kind, "licensed");
	const r = stateOf({ key: "K", revoked: "refunded" }, now);
	assert.deepEqual(r, { kind: "revoked", why: "refunded" });
	assert.ok(!allowed(r));
});

test("다시 확인: 7일 지났을 때만 · 키 없거나 잠겼으면 안 함", () => {
	assert.ok(!dueForRecheck({ key: "K", checkedAt: now - 6 * DAY }, now));
	assert.ok(dueForRecheck({ key: "K", checkedAt: now - 7 * DAY }, now));
	assert.ok(!dueForRecheck({}, now));
	assert.ok(!dueForRecheck({ key: "K", checkedAt: 0, revoked: "invalid" }, now));
});

test("키 앞뒤 공백·줄바꿈·따옴표 지움", () => {
	assert.equal(cleanKey("  85DB562A-C11D4B06-A2335A6B-8C079166 \n"), "85DB562A-C11D4B06-A2335A6B-8C079166");
	assert.equal(cleanKey("“ABC-123”"), "ABC-123");
	assert.equal(cleanKey("   "), "");
});

test("Gumroad 응답 해석", () => {
	const ok = { success: true, uses: 1, purchase: { refunded: false, chargebacked: false, disputed: false } };
	assert.equal(interpret(200, ok, true), "ok");
	assert.equal(interpret(404, { success: false, message: "That license does not exist for the provided product." }, true), "invalid");
	assert.equal(interpret(200, { ...ok, purchase: { refunded: true } }, false), "refunded");
	assert.equal(interpret(200, { ...ok, purchase: { chargebacked: true } }, false), "refunded");
	// 기기 수: 활성화 때 4번째부터 거절, 다시 확인 때는 횟수로 잠그지 않음
	assert.equal(interpret(200, { ...ok, uses: 3 }, true), "ok");
	assert.equal(interpret(200, { ...ok, uses: 4 }, true), "devices");
	assert.equal(interpret(200, { ...ok, uses: 9 }, false), "ok");
	// 인터넷 오류·장애는 잠그지 않음
	assert.equal(interpret(0, null, false), "offline");
	assert.equal(interpret(500, null, false), "offline");
	assert.equal(interpret(503, "<html>", false), "offline");
});

// (11/26) vault 기록 · 기기 기록 합치기 — 같은 기기 다른 vault · 옮긴 vault에서 키를 다시 넣지 않게
test("한쪽에만 키가 있으면 그 기록을 씀 · 둘 다 없으면 없음", () => {
	const r = { key: "K", checkedAt: now };
	assert.deepEqual(pickRecord(null, r), r);
	assert.deepEqual(pickRecord(r, null), r);
	assert.equal(pickRecord(null, null), null);
	assert.equal(keyRecord({ trialStart: now }), null);
});

test("같은 키면 나중에 확인한 기록 · 다른 vault에서 환불로 잠긴 것도 퍼짐", () => {
	const ok = { key: "K", checkedAt: now - 8 * DAY };
	const refunded = { key: "K", checkedAt: now, revoked: "refunded" };
	assert.deepEqual(pickRecord(ok, refunded), refunded);
	assert.deepEqual(pickRecord(refunded, ok), refunded);
});

test("다른 키면 잠기지 않은 키가 이김 · 둘 다 같은 상태면 나중에 확인한 키", () => {
	const oldRefunded = { key: "OLD", checkedAt: now, revoked: "refunded" };
	const fresh = { key: "NEW", checkedAt: now - DAY };
	assert.deepEqual(pickRecord(oldRefunded, fresh), fresh);
	assert.deepEqual(pickRecord(fresh, oldRefunded), fresh);
	assert.deepEqual(pickRecord({ key: "A", checkedAt: now - DAY }, { key: "B", checkedAt: now }).key, "B");
});

test("기록 비교: 키·확인 시각·잠김이 모두 같아야 같음", () => {
	assert.ok(sameRecord({ key: "K", checkedAt: 1 }, keyRecord({ key: "K", checkedAt: 1, trialStart: 5 })));
	assert.ok(!sameRecord({ key: "K", checkedAt: 1 }, { key: "K", checkedAt: 1, revoked: "invalid" }));
	assert.ok(!sameRecord(null, { key: "K" }));
	assert.ok(sameRecord(null, null));
});

// (11/26 사용자 결정) 체험 시작도 기기 단위: vault 기록과 기기 기록 중 이른 날
test("체험 시작은 두 기록 중 이른 날", () => {
	assert.equal(earlierStart(100, 200), 100);
	assert.equal(earlierStart(200, 100), 100);
	assert.equal(earlierStart(undefined, 100), 100);
	assert.equal(earlierStart(100, undefined), 100);
	assert.equal(earlierStart(undefined, undefined), undefined);
});

test("체험 시작 기록이 깨졌으면 무시", () => {
	assert.equal(earlierStart(Number.NaN, 100), 100);
	assert.equal(earlierStart("abc", 100), 100);
	assert.equal(earlierStart(null, null), undefined);
	assert.equal(earlierStart(Infinity, undefined), undefined);
});

test("새 vault(체험 전)도 기기 체험 날짜를 이어 씀", () => {
	const now = 10 * 86_400_000;
	const deviceStart = now - 3 * 86_400_000; // 다른 vault에서 3일 전 시작
	const s = stateOf({ trialStart: earlierStart(undefined, deviceStart) }, now);
	assert.deepEqual(s, { kind: "trial", daysLeft: 11 });
});
