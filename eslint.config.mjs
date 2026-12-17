// 공식 목록 자동 심사와 같은 검사 도구(eslint-plugin-obsidianmd 권장 설정). 실행: npm run lint
// 제외: 빌드 결과물 · 빌드·시험 스크립트 · 시험 vault (공식 심사도 같은 것들을 뺌)
import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
	globalIgnores(["node_modules", "main.js", "esbuild.config.mjs", "test", "test-vault", "tools", ".test-obsidian"]),
	...obsidianmd.configs.recommended,
	{
		languageOptions: {
			parserOptions: {
				projectService: { allowDefaultProject: ["eslint.config.*"] },
			},
		},
	},
]);
