// 수정 칸(줄 · E 섹션) 안 ⌘Z · ⌘⇧Z 기록
// ⌘B·⌘I·⌘K는 setRangeText로 바꾸는데(execCommand는 공식 심사 검사가 막음), 그러면 브라우저가 칸의 되돌리기 기록을 통째로 버림
// → 칸마다 직접 기록: 이어 친 글자는 한 단계(1초 안 · 같은 종류 · 커서를 옮기지 않았을 때), 서식은 한 번이 한 단계
export interface TextState {
	v: string;
	s: number;
	e: number;
}
export type ChangeKind = "insert" | "delete" | "format" | "other";

const JOIN_MS = 1000;
const MAX = 200;

export function kindOf(inputType: string): ChangeKind {
	if (/^insert(Text|CompositionText|ReplacementText)$/.test(inputType)) return "insert";
	if (inputType.startsWith("delete")) return "delete";
	return "other"; // 붙여넣기 · 줄바꿈 · 끌어다 놓기 등은 한 번이 한 단계
}

export class TextHistory {
	private past: TextState[] = [];
	private future: TextState[] = [];
	private cur: TextState;
	private lastKind: ChangeKind | "" = "";
	private lastAt = -Infinity;

	constructor(init: TextState) {
		this.cur = { ...init };
	}

	/** 바뀌기 직전의 선택 위치 (글은 아직 그대로). 커서를 옮겼으면 이어 치기를 끊음 */
	select(s: number, e: number) {
		if (s !== this.cur.s || e !== this.cur.e) this.lastKind = "";
		this.cur = { ...this.cur, s, e };
	}

	/** 바뀐 뒤 상태를 기록 */
	change(next: TextState, kind: ChangeKind, now: number) {
		if (next.v === this.cur.v) {
			this.cur = { ...next };
			return;
		}
		const join = (kind === "insert" || kind === "delete") && kind === this.lastKind && now - this.lastAt < JOIN_MS;
		if (!join) {
			this.past.push(this.cur);
			if (this.past.length > MAX) this.past.shift();
		}
		this.future = [];
		this.cur = { ...next };
		this.lastKind = kind;
		this.lastAt = now;
	}

	/** 한 단계 전 상태. 없으면 null */
	undo(): TextState | null {
		const p = this.past.pop();
		if (!p) return null;
		this.future.push(this.cur);
		this.cur = p;
		this.lastKind = "";
		return { ...p };
	}

	/** 되돌린 것 다시. 없으면 null */
	redo(): TextState | null {
		const f = this.future.pop();
		if (!f) return null;
		this.past.push(this.cur);
		this.cur = f;
		this.lastKind = "";
		return { ...f };
	}
}
