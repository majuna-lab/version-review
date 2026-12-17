// 변경 표시 시험 — HTML과 같은 결과가 나오는지 (node 23.6+ 은 .ts를 바로 읽음)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergedMarkdown, stripHL, previousLink } from "../src/diff.ts";

const m = (prev, cur) => mergedMarkdown(prev, cur);

test("바뀐 게 없으면 그대로", () => {
	assert.equal(m("- 가나다\n- 라마바", "- 가나다\n- 라마바"), "- 가나다<i data-l=\"0\"></i>\n- 라마바<i data-l=\"1\"></i>");
});

test("직전 버전 없음 → 표시 없이 그대로", () => {
	assert.ok(!/<ins|<del/.test(mergedMarkdown(null, "- 가나다\n## 제목")));
});

test("새로 넣은 줄은 주황", () => {
	const out = m("- 하나", "- 하나\n- 둘 새 줄");
	assert.match(out, /^- <ins class="chg">둘 새 줄<\/ins>/m);
});

test("지운 줄은 회색 취소선, 다음 줄 앞에 남음", () => {
	const out = m("- 하나\n- 지운 줄 내용\n- 셋", "- 하나\n- 셋");
	assert.match(out, /- <del class="chg">지운 줄 내용<\/del>\n- 셋/);
});

test("말 하나 바꾼 줄: 옛말 취소선 + 새 말 주황", () => {
	const out = m("- 공지는 목록 안에서 빨간 표시로 구분", "- 공지는 목록 안에서 주황 표시로 구분");
	assert.match(out, /<del class="chg old">빨간<\/del><ins class="chg">주황<\/ins>/);
});

test("많이 바뀐 줄(비슷한 정도 0.5~0.6): 수정 전 문장을 위에(.was), 새 문장 통째로 주황", () => {
	const out = m("- 가입하면 홈으로 이동", "- 가입하면 설문부터 진행");
	assert.match(out, /- <span class="was">가입하면 홈으로 이동<\/span><span class="now"><ins class="chg">가입하면 설문부터 진행<\/ins><\/span>/);
});

test("거의 다른 줄(0.5 미만): 옛 줄 지움 + 새 줄 넣음", () => {
	const out = m("- 사과를 먹는다", "- 오늘은 전혀 다른 이야기를 씀");
	assert.match(out, /- <del class="chg">사과를 먹는다<\/del>\n- <ins class="chg">오늘은 전혀 다른 이야기를 씀<\/ins>/);
});

test("표 칸 값이 통째로 바뀌면 칸 안에서만 표시, 표 모양 유지", () => {
	const out = m("| 항목 | 값 |\n|---|---|\n| 가격 | 9달러 |", "| 항목 | 값 |\n|---|---|\n| 가격 | 무료 |");
	const row = out.split("\n")[2];
	assert.equal(row.split("|").length, 4, "칸 수 그대로");
	assert.match(row, /<span class="was">9달러<\/span><span class="now"><ins class="chg">무료<\/ins><\/span>/);
});

test("지운 제목은 섹션을 만들지 않음", () => {
	const out = m("## 옛 섹션\n- 내용", "- 내용");
	assert.ok(!/^## /m.test(out));
	assert.match(out, /<del class="chg">## 옛 섹션<\/del>/);
});

test("참고 줄 말 바뀜", () => {
	const out = m("  참고: 추후 탭 신설 고려", "  참고: 추후 탭 신설 검토");
	assert.match(out, /^  참고: 추후 탭 신설 <del class="chg old">고려<\/del><ins class="chg">검토<\/ins>/);
});

test("하이라이트는 비교 전에 떼어 냄", () => {
	const s = stripHL("- 가 ==중요== 나\n- `==코드==`");
	assert.equal(s.text, "- 가 중요 나\n- `==코드==`");
	assert.deepEqual(s.anchors, [{ j: 0, text: "중요", occ: 0 }]);
});

test("previous 값에서 문서 이름만", () => {
	assert.equal(previousLink('"[[［신규기능］ md 발표 모드_261110_v6]]"'), "［신규기능］ md 발표 모드_261110_v6");
	assert.equal(previousLink('"[[폴더/문서|별칭]]"'), "폴더/문서");
	assert.equal(previousLink(""), "");
});

// 11/27 사용자 결정: 굵게·기울임만 바뀐 건 내용 수정이 아니라 표시하지 않음
test("굵게만 더한 줄(고치는 중): 주황·취소선 없음, 굵게는 그대로 보임", () => {
	const out = mergedMarkdown(null, "- 가나다라 마바사", "- 가**나다**라 마바사");
	assert.ok(!/<ins|<del|class="was"/.test(out), out);
	assert.match(out, /- 가\*\*나다\*\*라 마바사/);
});
test("한 글자 줄을 굵게: 표시 없음", () => {
	assert.ok(!/<ins|<del/.test(mergedMarkdown(null, "- 가", "- **가**")));
});
test("기울임을 뺀 줄: 표시 없음", () => {
	assert.ok(!/<ins|<del/.test(mergedMarkdown(null, "- *가나* 다라", "- 가나 다라")));
});
test("직전 버전과 굵게만 다름: 표시 없음", () => {
	assert.ok(!/<ins|<del/.test(m("- 공지는 목록 안에서 구분", "- 공지는 **목록** 안에서 구분")));
});
test("굵게 + 내용 수정이 함께: 바뀐 말만 주황, 굵게만 한 말은 표시 없음", () => {
	const out = mergedMarkdown(null, "- 공지는 목록 안에서 빨간 표시로 구분", "- 공지는 **목록** 안에서 주황 표시로 구분");
	assert.match(out, /<del class="chg old">빨간<\/del><ins class="chg">주황<\/ins>/);
	assert.match(out, /공지는 \*\*목록\*\* 안에서/);
});
