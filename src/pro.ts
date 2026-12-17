// Pro(바로 고치기 · ⌘S 저장 · 형광펜 저장) 열림 판단은 이 파일 한 곳에서. 계산은 license.ts
// 인터넷은 키 확인 때만 api.gumroad.com (README 「Network use」)
import { App, Modal, Notice, requestUrl } from "obsidian";
import { KeyRecord, ProData, ProState, Verdict, allowed, cleanKey, dueForRecheck, earlierStart, interpret, keyRecord, pickRecord, sameRecord, stateOf } from "./license";
import { t } from "./i18n";

// Gumroad 상품을 만들면 채움 (상품 ID는 상품 편집 화면 「License key」 칸에 나옴). 비어 있으면 키 확인을 안 함
export const PRODUCT_ID = "lPLnP6LlToK4nC1TYVfleQ==";
export const BUY_URL = "https://majuna.gumroad.com/l/version-review";
let productId = PRODUCT_ID;

type Store = { load: () => Promise<unknown>; save: (d: ProData) => Promise<void> };
let data: ProData = {};
let store: Store | null = null;
const listeners = new Set<() => void>();

// 시험용: 가짜 Gumroad 응답을 넣을 수 있게 (status 0 = 인터넷 오류)
export type VerifyFn = (key: string, increment: boolean) => Promise<{ status: number; body: unknown }>;
let verifyFn: VerifyFn = gumroadVerify;
export const setVerifyForTest = (f: VerifyFn | null) => (verifyFn = f ?? gumroadVerify);

async function gumroadVerify(key: string, increment: boolean) {
	try {
		const r = await requestUrl({
			url: "https://api.gumroad.com/v2/licenses/verify",
			method: "POST",
			contentType: "application/x-www-form-urlencoded",
			body: new URLSearchParams({ product_id: productId, license_key: key, increment_uses_count: String(increment) }).toString(),
			throw: false,
		});
		let body: unknown = null;
		try {
			body = r.json;
		} catch {
			body = null;
		}
		return { status: r.status, body };
	} catch {
		return { status: 0, body: null }; // 인터넷 오류
	}
}

// 시험용 고리: tools/main-test.ts(VR_TEST=1 빌드)만 씀. 평소 빌드에선 쓰는 곳이 없어 빠짐
export const testHooks = {
	setVerify: setVerifyForTest,
	setProduct: (id: string) => (productId = id),
	get: () => ({ ...data }),
	device: () => readDevice(),
	clearDevice: () => {
		window.localStorage.removeItem(DEVICE_KEY);
		window.localStorage.removeItem(TRIAL_KEY);
	},
	deviceTrial: () => readTrial(),
	activate: (k: string) => activate(k),
	recheck: () => recheckIfDue(),
	set: async (d: ProData) => {
		data = d;
		await persist();
	},
};

// 이 기기 저장소: Obsidian의 app.saveLocalStorage는 vault마다 따로라 쓰지 않고, 모든 vault 창이 함께 쓰는 window.localStorage에 키 기록만
const DEVICE_KEY = "version-review:license";

function readDevice(): KeyRecord | null {
	try {
		const v: unknown = JSON.parse(window.localStorage.getItem(DEVICE_KEY) ?? "null");
		return v && typeof v === "object" && typeof (v as KeyRecord).key === "string" ? v : null;
	} catch {
		return null;
	}
}

function writeDevice(r: KeyRecord | null) {
	if (r && !sameRecord(r, readDevice())) window.localStorage.setItem(DEVICE_KEY, JSON.stringify(r));
}

// 체험 시작 기록도 같은 기기 저장소에 (vault마다 체험이 새로 시작되지 않게)
const TRIAL_KEY = "version-review:trial";

function readTrial(): number | undefined {
	return earlierStart(Number(window.localStorage.getItem(TRIAL_KEY) ?? Number.NaN), undefined);
}

function writeTrial(start: number | undefined) {
	if (start !== undefined && start !== readTrial()) window.localStorage.setItem(TRIAL_KEY, String(start));
}

// vault 기록과 기기 기록 중 쓸 것을 vault 데이터에 반영. 바뀌었으면 true
function adopt(r: KeyRecord | null) {
	const start = earlierStart(data.trialStart, readTrial());
	const trialChanged = start !== data.trialStart;
	if (trialChanged) data.trialStart = start;
	if (!r || sameRecord(r, keyRecord(data))) return trialChanged;
	data.key = r.key;
	data.checkedAt = r.checkedAt;
	if (r.revoked) data.revoked = r.revoked;
	else delete data.revoked;
	return true;
}

export async function initPro(s: Store, onUnload: (f: () => void) => void) {
	store = s;
	const raw = await s.load();
	data = raw && typeof raw === "object" ? raw : {};
	// 같은 기기 다른 vault에서 넣은 키 → 이 vault도 Pro · 옮겨 온 vault의 키 → 이 기기의 다른 vault도 Pro (둘 다 Gumroad 횟수 안 오름)
	const changed = adopt(pickRecord(keyRecord(data), readDevice()));
	writeDevice(keyRecord(data));
	writeTrial(data.trialStart);
	if (changed) await store.save(data);
	// 다른 vault 창에서 키를 넣거나 잠기거나 체험을 시작하면 열려 있는 이 vault에도 바로 반영
	const onStorage = (e: StorageEvent) => {
		if (e.key !== DEVICE_KEY && e.key !== TRIAL_KEY) return;
		if (adopt(pickRecord(keyRecord(data), readDevice()))) void persist();
	};
	window.addEventListener("storage", onStorage);
	onUnload(() => window.removeEventListener("storage", onStorage));
}

async function persist() {
	await store?.save(data);
	writeDevice(keyRecord(data));
	writeTrial(data.trialStart);
	listeners.forEach((f) => f());
}

export const proState = (): ProState => stateOf(data, Date.now());
export const proAllowed = () => allowed(proState());
export const onProChange = (f: () => void) => {
	listeners.add(f);
	return () => listeners.delete(f);
};

// Pro 기능을 실제로 쓸 때 부름 → 체험 전이면 지금부터 14일
export async function touchPro() {
	if (proState().kind !== "unstarted") return;
	data.trialStart = Date.now();
	await persist();
}

export type ActivateResult = Verdict | "empty" | "noProduct";

// 키 넣고 「확인」: 이 기기 활성화 (Gumroad 사용 횟수 +1)
export async function activate(raw: string): Promise<ActivateResult> {
	const key = cleanKey(raw);
	if (!key) return "empty";
	if (!productId) return "noProduct";
	const r = await verifyFn(key, true);
	const v = interpret(r.status, r.body, true);
	if (v === "ok") {
		data.key = key;
		data.checkedAt = Date.now();
		delete data.revoked;
		await persist();
	}
	return v;
}

// 켤 때: 마지막 확인이 7일 넘었으면 1번. 없는 키·환불이면 잠금, 인터넷 오류·장애면 그대로
export async function recheckIfDue() {
	if (!productId || !dueForRecheck(data, Date.now()) || !data.key) return;
	const r = await verifyFn(data.key, false);
	const v = interpret(r.status, r.body, false);
	if (v === "offline") return;
	if (v === "invalid" || v === "refunded") data.revoked = v;
	data.checkedAt = Date.now();
	await persist();
}

export const resultText = (r: ActivateResult) =>
	({ ok: t.proActivated, empty: t.keyEmpty, noProduct: t.keyNotReady, invalid: t.keyInvalid, refunded: t.keyRefunded, devices: t.keyDevices, offline: t.keyOffline })[r];

// 지금 상태 한 줄 (시작 화면·설정)
export function stateText(s: ProState = proState()) {
	if (s.kind === "licensed") return t.proLicensed;
	if (s.kind === "unstarted") return t.proUnstarted;
	if (s.kind === "trial") return t.proTrialLeft(s.daysLeft);
	if (s.kind === "revoked") return s.why === "refunded" ? t.proRevokedRefund : t.proRevokedInvalid;
	return t.proExpired;
}

// 키 넣는 칸 + 「확인」 (설정 화면 · 잠김 창이 함께 씀)
export function keyForm(parent: HTMLElement, done?: () => void) {
	const row = parent.createDiv({ cls: "vr-key-row" });
	const input = row.createEl("input", { type: "text", attr: { placeholder: t.keyPlaceholder, "aria-label": t.keyLabel, spellcheck: "false" } });
	const btn = row.createEl("button", { cls: "mod-cta", text: t.keyCheck });
	const msg = parent.createDiv({ cls: "vr-key-msg", attr: { role: "status" } });
	const run = async () => {
		btn.disabled = true;
		msg.setText(t.keyChecking);
		const r = await activate(input.value);
		btn.disabled = false;
		msg.setText(resultText(r));
		msg.toggleClass("vr-key-bad", r !== "ok");
		if (r === "ok") {
			new Notice(t.proActivated, 3000);
			done?.();
		}
	};
	btn.onclick = () => void run();
	input.addEventListener("keydown", (e) => {
		if (e.key === "Enter" && !e.isComposing) {
			e.preventDefault();
			void run();
		}
	});
	return input;
}

export function buyButton(parent: HTMLElement) {
	if (!BUY_URL) return;
	const b = parent.createEl("button", { text: t.buy });
	b.onclick = () => window.open(BUY_URL);
}

// 잠긴 Pro 기능을 눌렀을 때: 이유 · 무료로 되는 것 · 구매하기 · 키 넣기 · 닫기
export class ProLockModal extends Modal {
	constructor(app: App, private onUnlocked: () => void) {
		super(app);
	}
	onOpen() {
		this.modalEl.addClass("vr-pro-modal");
		this.titleEl.setText(stateText());
		this.contentEl.createEl("p", { text: t.lockBody });
		const input = keyForm(this.contentEl, () => {
			this.close();
			this.onUnlocked();
		});
		const btns = this.contentEl.createDiv({ cls: "vr-pro-btns" });
		buyButton(btns);
		const close = btns.createEl("button", { text: t.lockClose });
		close.onclick = () => this.close();
		window.setTimeout(() => input.focus());
	}
	onClose() {
		this.contentEl.empty();
	}
}
