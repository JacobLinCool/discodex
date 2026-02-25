import { defineConfig } from "tsdown";

export default defineConfig({
    entry: ["src/core/app.ts", "src/task/task.ts", "src/task/cli.ts"],
    outDir: "dist",
    target: "ES2020",
    format: "esm",
    dts: {
        compilerOptions: {
            isolatedDeclarations: true,
        },
    },
});
