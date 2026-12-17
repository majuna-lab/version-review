// 시험 전용: src의 확장자 없는 import(./diff)를 Node가 찾도록 .ts를 붙여 봄 (빌드는 esbuild가 처리해서 상관없음)
import { registerHooks } from "node:module";
registerHooks({
	resolve(spec, ctx, next) {
		try {
			return next(spec, ctx);
		} catch (err) {
			if (spec.startsWith(".") && !/\.[a-z]+$/.test(spec)) return next(spec + ".ts", ctx);
			throw err;
		}
	},
});
