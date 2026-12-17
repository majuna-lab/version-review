// Pro 체험·라이선스 판단 계산 (Obsidian 없이 시험할 수 있게 계산만). 저장·인터넷은 pro.ts
// 결정 v5: 처음 Pro 기능을 쓴 날부터 14일 체험 · 키는 켤 때 마지막 확인이 7일 넘었으면 다시 확인 · 기기 3대
// (11/26 사용자 결정) 같은 기기의 다른 vault · 옮긴 vault는 다시 세지 않음 · 3대 유지

export const TRIAL_DAYS = 14;
export const RECHECK_DAYS = 7;
export const MAX_DEVICES = 3;
const DAY = 86_400_000;

// 플러그인 데이터(data.json)에 저장하는 값
export type ProData = {
	trialStart?: number; // 처음 Pro 기능을 쓴 시각
	key?: string; // 확인된 라이선스 키
	checkedAt?: number; // 마지막으로 Gumroad가 답한 시각
	revoked?: "refunded" | "invalid"; // 다시 확인에서 잠긴 이유
};

// 키 기록은 두 곳에: vault 설정 파일(data.json — vault를 옮기면 따라감) · 이 기기 저장소(같은 기기의 다른 vault가 함께 씀)
// 둘 중 한 곳에만 있어도 Pro → 같은 기기 다른 vault · 옮긴 vault에서 키를 다시 넣지 않아 사용 횟수가 안 오름
export type KeyRecord = Pick<ProData, "key" | "checkedAt" | "revoked">;

export const keyRecord = (d: ProData): KeyRecord | null =>
	d.key ? { key: d.key, checkedAt: d.checkedAt, ...(d.revoked ? { revoked: d.revoked } : {}) } : null;

// 두 기록 중 쓸 것: 같은 키면 나중에 확인한 쪽(환불 잠금이 다른 vault에도 퍼지게) · 다른 키면 잠기지 않은 쪽 → 나중에 확인한 쪽
export function pickRecord(a: KeyRecord | null, b: KeyRecord | null): KeyRecord | null {
	if (!a?.key) return b?.key ? b : null;
	if (!b?.key) return a;
	const newer = (b.checkedAt ?? 0) > (a.checkedAt ?? 0) ? b : a;
	if (a.key === b.key) return newer;
	if (!a.revoked !== !b.revoked) return a.revoked ? b : a;
	return newer;
}

// (11/26 사용자 결정) 체험 시작도 기기 단위 → vault 기록과 기기 기록 중 이른 날(새 vault를 만들어도 체험이 새로 시작되지 않게). 깨진 값은 무시
const validTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export function earlierStart(a: unknown, b: unknown): number | undefined {
	const ok = [a, b].filter(validTime);
	return ok.length ? Math.min(...ok) : undefined;
}

export const sameRecord =(a: KeyRecord | null, b: KeyRecord | null) =>
	(a?.key ?? null) === (b?.key ?? null) && (a?.checkedAt ?? null) === (b?.checkedAt ?? null) && (a?.revoked ?? null) === (b?.revoked ?? null);

export type ProState =
	| { kind: "licensed" }
	| { kind: "unstarted" } // 체험 전 (Pro 기능을 아직 안 씀)
	| { kind: "trial"; daysLeft: number }
	| { kind: "expired" }
	| { kind: "revoked"; why: "refunded" | "invalid" };

export function stateOf(d: ProData, now: number): ProState {
	if (d.key && !d.revoked) return { kind: "licensed" };
	if (d.revoked) return { kind: "revoked", why: d.revoked };
	if (d.trialStart === undefined) return { kind: "unstarted" };
	const left = Math.ceil((d.trialStart + TRIAL_DAYS * DAY - now) / DAY);
	return left > 0 ? { kind: "trial", daysLeft: Math.min(left, TRIAL_DAYS) } : { kind: "expired" };
}

export const allowed = (s: ProState) => s.kind === "licensed" || s.kind === "unstarted" || s.kind === "trial";

export const dueForRecheck = (d: ProData, now: number) =>
	!!d.key && !d.revoked && (d.checkedAt === undefined || now - d.checkedAt >= RECHECK_DAYS * DAY);

// 메일에서 복사할 때 붙는 앞뒤 공백·줄바꿈·따옴표를 떼어 냄
export const cleanKey = (raw: string) => raw.trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();

// Gumroad 확인 API 응답 → 결과. status 0 = 인터넷 오류(응답 없음)
// 키가 없으면 404 + success:false (Gumroad 「License keys」 도움말)
export type Verdict = "ok" | "invalid" | "refunded" | "devices" | "offline";
export function interpret(status: number, body: unknown, activating: boolean): Verdict {
	if (status === 404) return "invalid";
	if (status < 200 || status >= 300) return "offline"; // 장애·인터넷 오류는 잠그지 않음
	const b = (body ?? {}) as { success?: boolean; uses?: number; purchase?: { refunded?: boolean; chargebacked?: boolean; disputed?: boolean } };
	if (!b.success) return "invalid";
	const p = b.purchase ?? {};
	if (p.refunded || p.chargebacked || p.disputed) return "refunded";
	// 활성화 때만 사용 횟수를 올림 → 올린 뒤 횟수가 허용 기기 수를 넘으면 거절
	if (activating && typeof b.uses === "number" && b.uses > MAX_DEVICES) return "devices";
	return "ok";
}
