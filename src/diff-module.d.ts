// diff@5.2.2엔 타입 선언이 없어 쓰는 함수만 적음 (새 패키지 @types/diff 설치 대신)
declare module "diff" {
	interface Change<T> { value: T; added?: boolean; removed?: boolean; count?: number }
	export function diffChars(a: string, b: string): Change<string>[];
	export function diffWordsWithSpace(a: string, b: string): Change<string>[];
	export function diffArrays<T>(a: T[], b: T[]): Change<T[]>[];
}
