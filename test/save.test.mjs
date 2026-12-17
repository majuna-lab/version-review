// ⌘S 저장 계산 시험 — 다음 버전 이름·frontmatter · 형광펜 ==로 되돌려 넣기 · 구버전 처리
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileText, markOld, nextVersion, withHighlights } from "../src/save.ts";
import { stripHL } from "../src/diff.ts";

const cover = { pre: "(~12／1) ", type: "신규기능", topic: "형광펜 시험", version: "v2", date: "2026-11-20" };
const FM = "type: 신규기능\nstatus: 기획중\ndate: 2026-11-20\nversion: v2\nprevious: \"[[옛 이름]]\"";
const NOW = new Date(2026, 10, 24);
const OLD = "(~12／1) ［신규기능］ 형광펜 시험_261120_v2"; // 지금 파일 이름 (표지는 이 이름에서 나옴)

test("다음 버전: 버전 +1 · 오늘 날짜 · previous는 지금 파일", () => {
	const r = nextVersion(FM, cover, { ...cover }, OLD, NOW);
	assert.equal(r.name, "(~12／1) ［신규기능］ 형광펜 시험_261124_v3");
	assert.match(r.fm, /^version: v3$/m);
	assert.match(r.fm, /^date: 2026-11-24$/m);
	assert.match(r.fm, /^previous: "\[\[\(~12／1\) ［신규기능］ 형광펜 시험_261120_v2\]\]"$/m);
	assert.match(r.fm, /^status: 기획중$/m); // 새 버전 status는 그대로
});

test("표지에서 버전·날짜를 고쳤으면 그 값", () => {
	const r = nextVersion(FM, { ...cover, version: "v5", date: "2026-12-01" }, cover, OLD, NOW);
	assert.equal(r.name, "(~12／1) ［신규기능］ 형광펜 시험_261201_v5");
});

test("표지에서 종류를 고치면 frontmatter type도", () => {
	const r = nextVersion(FM, { ...cover, type: "개선" }, cover, OLD, NOW);
	assert.match(r.fm, /^type: 개선$/m);
	assert.ok(r.name.startsWith("(~12／1) ［개선］ "));
});

test("version이 없는 문서 → 끝에 _v2, 날짜는 안 넣음 · frontmatter에 version 추가", () => {
	const c = { pre: "", type: "", topic: "메모", version: "", date: "" };
	const r = nextVersion("status: 기획중", c, { ...c }, "메모", NOW);
	assert.equal(r.name, "메모_v2");
	assert.match(r.fm, /^version: v2$/m);
	assert.doesNotMatch(r.fm, /^date:/m);
});

// 다른 이름 규칙 (11/26 사용자 결정): 끝의 버전 숫자만 바꾸고, 날짜는 원래 있을 때만
const plain = (name, fm = "") => {
	const c = { pre: "", type: "", topic: name, version: (fm.match(/^version:\s*(.*)$/m) ?? ["", ""])[1].trim(), date: "" };
	return nextVersion(fm, c, { ...c }, name, NOW);
};
test("이름 끝 _v3 · 공백 v3 · -v3 → 그 숫자만 +1", () => {
	assert.equal(plain("Proposal_Acme_v3", "version: v3").name, "Proposal_Acme_v4");
	assert.equal(plain("Roadmap v2").name, "Roadmap v3");
	assert.equal(plain("spec-V7").name, "spec-v8");
});
test("버전은 이름과 frontmatter 중 큰 쪽 +1 (거꾸로 가지 않음)", () => {
	assert.equal(plain("Proposal_Acme_v3").name, "Proposal_Acme_v4"); // frontmatter 없음
	assert.equal(plain("Proposal_Acme_v3", "version: v6").name, "Proposal_Acme_v7");
});
test("version: 3 (v 없음) → 숫자로 읽고 같은 모양으로 씀", () => {
	const r = plain("spec-v3", "version: 3");
	assert.equal(r.name, "spec-v4");
	assert.match(r.fm, /^version: 4$/m);
});
test("날짜 없는 이름에도 frontmatter date가 있으면 date만 오늘로", () => {
	const r = plain("Meeting notes", "date: 2026-01-02");
	assert.equal(r.name, "Meeting notes_v2");
	assert.match(r.fm, /^date: 2026-11-24$/m);
});
test("frontmatter 없던 파일 → 빈 줄 없이 version부터", () => {
	assert.ok(plain("Proposal_Acme_v3").fm.startsWith("version: v4\n"));
});
test("이름 중간의 v는 버전으로 안 봄", () => {
	assert.equal(plain("v2 migration plan").name, "v2 migration plan_v2");
});

test("형광펜 → 원래 글과 같은 자리에 ==", () => {
	const body = "- 첫 ==줄== 그리고 ==줄==\n| 가 | ==나== |\n- `a==b==c` 코드";
	const s = stripHL(body);
	const r = withHighlights(s.text, s.anchors);
	assert.equal(r.body, body);
	assert.equal(r.missed, 0);
});

test("같은 글자가 여러 번이면 몇 번째인지대로", () => {
	const r = withHighlights("가 나 가 나", [{ j: 0, text: "가", occ: 1 }]);
	assert.equal(r.body, "가 나 ==가== 나");
});

test("맞닿거나 겹친 형광펜은 하나로 (==ㅠ====ㅠ== 안 됨)", () => {
	const two = [{ j: 0, text: "ㅠ", occ: 0 }, { j: 0, text: "ㅠ", occ: 1 }];
	assert.equal(withHighlights("너무 ㅠㅠ 좋아", two).body, "너무 ==ㅠㅠ== 좋아");
	assert.equal(withHighlights("ㅠㅠㅠ", [...two, { j: 0, text: "ㅠ", occ: 2 }]).body, "==ㅠㅠㅠ==");
	assert.equal(withHighlights("명명 명", [{ j: 0, text: "명", occ: 1 }, { j: 0, text: "명", occ: 0 }]).body, "==명명== 명");
	assert.equal(withHighlights("가나다", [{ j: 0, text: "가나", occ: 0 }, { j: 0, text: "나다", occ: 0 }]).body, "==가나다==");
	assert.equal(withHighlights("| ㅠㅠ |", [{ j: "0:0", text: "ㅠ", occ: 0 }, { j: "0:0", text: "ㅠ", occ: 1 }]).body, "| ==ㅠㅠ== |");
	// 그대로: 떨어진 형광펜은 따로
	assert.equal(withHighlights("가 나", [{ j: 0, text: "가", occ: 0 }, { j: 0, text: "나", occ: 0 }]).body, "==가== ==나==");
});

test("글자를 못 찾으면 넣지 않고 셈 · 표지 형광펜은 파일에 안 넣음", () => {
	const r = withHighlights("- 하나", [{ j: 0, text: "없음", occ: 0 }, { j: "topic", text: "제목", occ: 0 }]);
	assert.equal(r.body, "- 하나");
	assert.equal(r.missed, 1);
});

test("파일 글: frontmatter + 본문, 끝 줄바꿈 하나", () => {
	assert.equal(fileText("a: 1", "본문\n\n\n"), "---\na: 1\n---\n본문\n");
});

test("구버전 처리: frontmatter status만", () => {
	assert.equal(markOld("---\nstatus: 기획중\n---\n본문"), "---\nstatus: 구버전\n---\n본문");
	// frontmatter에 status가 없으면 본문의 status: 줄은 건드리지 않음
	const t = "---\ntype: 개선\n---\nstatus: 본문 글";
	assert.equal(markOld(t), t);
	assert.equal(markOld("frontmatter 없음"), "frontmatter 없음");
	// 영어 화면은 superseded
	assert.equal(markOld("---\nstatus: draft\n---\n", "superseded"), "---\nstatus: superseded\n---\n");
});

// 링크 주소 · 위키 링크 대상 · 그림 · HTML 태그는 화면에 안 보이므로 순번에서 뺌 (11/27 발견: 링크 안에 ==가 들어가 링크가 깨짐)
test("링크 뒤 같은 글자를 칠하면 링크 밖에 저장", () => {
	assert.equal(withHighlights("[자료](자료.md) 자료", [{ j: 0, text: "자료", occ: 1 }]).body, "[자료](자료.md) ==자료==");
	assert.equal(withHighlights("[자료](자료.md) 자료", [{ j: 0, text: "자료", occ: 0 }]).body, "[==자료==](자료.md) 자료");
});

test("위키 링크 별칭: 대상 파일명 안에는 넣지 않음", () => {
	assert.equal(withHighlights("[[보기|보기]] 보기", [{ j: 0, text: "보기", occ: 1 }]).body, "[[보기|보기]] ==보기==");
	const l = "- (디자인) [[와이어프레임/결 흐름 와이어프레임_v9.html|결 흐름 와이어프레임 v9]] — 회색 와이어프레임";
	assert.equal(
		withHighlights(l, [{ j: 0, text: "와이어프레임", occ: 0 }]).body,
		"- (디자인) [[와이어프레임/결 흐름 와이어프레임_v9.html|결 흐름 ==와이어프레임== v9]] — 회색 와이어프레임",
	);
	// 별칭 없는 위키 링크는 대상이 그대로 보임
	assert.equal(withHighlights("[[자료]] 자료", [{ j: 0, text: "자료", occ: 1 }]).body, "[[자료]] ==자료==");
});

test("그림 · HTML 태그 안 글자도 순번에서 뺌", () => {
	assert.equal(withHighlights("![자료](자료.png) 자료", [{ j: 0, text: "자료", occ: 0 }]).body, "![자료](자료.png) ==자료==");
	assert.equal(withHighlights("![[자료.png]] 자료", [{ j: 0, text: "자료", occ: 0 }]).body, "![[자료.png]] ==자료==");
	assert.equal(withHighlights('<a href="자료.md">보기</a> 자료', [{ j: 0, text: "자료", occ: 0 }]).body, '<a href="자료.md">보기</a> ==자료==');
});

test("표 칸 안 링크 뒤 글자", () => {
	assert.equal(withHighlights("| [자료](자료.md) 자료 | 나 |", [{ j: "0:0", text: "자료", occ: 1 }]).body, "| [자료](자료.md) ==자료== | 나 |");
});

test("링크 옆 형광펜을 파일에서 읽고 다시 저장하면 그대로", () => {
	const body = "- [자료](자료.md) ==자료==\n- [[보기|보기]] ==보기==\n| [자료](자료.md) ==자료== | 나 |";
	const s = stripHL(body);
	assert.deepEqual(s.anchors.map((a) => [a.j, a.occ]), [[0, 1], [1, 1], ["2:0", 1]]); // 화면 순번과 같음
	const r = withHighlights(s.text, s.anchors);
	assert.equal(r.body, body);
	assert.equal(r.missed, 0);
});

// ── 표시(형광펜·메모)만 바뀌면 지금 파일에 바로 저장 (12/1 결정) — marksText
import { marksText } from "../src/save.ts";
import { stripAll } from "../src/memo.ts";

const HEAD = "---\ntype: 신규기능\nstatus: 기획중\n---\n";
const marksOf = (body) => {
	const r = stripAll(body);
	return { text: r.text, m: { highlights: r.anchors, memos: r.memos } };
};
// 파일 글(file)에서 표시를 target 본문처럼 바꿔 저장하면 → HEAD + target
const expectMarks = (fileBody, targetBody) => {
	const was = marksOf(fileBody), now = marksOf(targetBody);
	assert.equal(was.text, now.text); // 시험 전제: 글은 같고 표시만 다름
	return marksText(HEAD + fileBody, was.text, was.m, now.m);
};

test("표시 저장: 「ㅠㅠㅠ」 가운데 · 「명명명」 끝 형광펜이 같은 글자에", () => {
	const file = "- 슬퍼서 ㅠㅠㅠ 울었음\n- 명명명 끝\n";
	const target = "- 슬퍼서 ㅠ==ㅠ==ㅠ 울었음\n- 명명==명== 끝\n";
	assert.equal(expectMarks(file, target), HEAD + target);
});

test("표시 저장: 형광펜 지우기 — 메모와 다른 형광펜은 그대로", () => {
	const file = "- ==첫째== 줄 %%>1%%고칠 곳%%<1 짧게%%\n- ==둘째== 줄\n";
	const target = "- 첫째 줄 %%>1%%고칠 곳%%<1 짧게%%\n- ==둘째== 줄\n";
	assert.equal(expectMarks(file, target), HEAD + target);
});

test("표시 저장: 메모와 형광펜을 함께 더함 · frontmatter와 끝 빈 줄 그대로", () => {
	const file = "- 하나 둘 셋\n\n표 아래\n\n";
	const target = "- ==하나== %%>1%%둘%%<1 다르게%% 셋\n\n표 아래\n\n";
	assert.equal(expectMarks(file, target), HEAD + target);
});

test("표시 저장: 바뀐 게 없으면 원문 그대로", () => {
	const file = "- ==첫째== 줄 %%>1%%고칠 곳%%<1 짧게%%\n";
	assert.equal(expectMarks(file, file), HEAD + file);
});

test("표시 저장: 파일이 알던 것과 다르면 쓰지 않음 (null)", () => {
	const known = marksOf("- 첫째 줄\n");
	const now = marksOf("- ==첫째== 줄\n");
	// 그사이 밖에서 「둘째」 줄이 생긴 파일
	assert.equal(marksText(HEAD + "- 첫째 줄\n- 둘째\n", known.text, known.m, now.m), null);
	// 알던 표시로 다시 만들 수 없는 파일 (밖에서 형광펜이 생김)
	assert.equal(marksText(HEAD + "- ==첫째== 줄\n", known.text, known.m, now.m), null);
});

test("표시 저장: 메모만 저장할 땐 파일에 있던 형광펜 그대로 (보관 중인 형광펜은 ⌘S 때)", () => {
	const file = "- ==첫째== 줄\n- 둘째 줄\n";
	const was = marksOf(file);
	const pending = marksOf("- ==첫째== 줄\n- ==둘째== 줄\n"); // 화면에서 둘째를 칠했지만 아직 ⌘S 안 함
	const withMemo = marksOf("- ==첫째== 줄\n- ==둘째== %%>1%%줄%%<1 짧게%%\n");
	// 메모 저장: 형광펜은 파일에 있던 것만
	const memoOnly = marksText(HEAD + file, was.text, was.m, { highlights: was.m.highlights, memos: withMemo.m.memos });
	assert.equal(memoOnly, HEAD + "- ==첫째== 줄\n- 둘째 %%>1%%줄%%<1 짧게%%\n");
	assert.equal(pending.m.highlights.length, 2);
});
