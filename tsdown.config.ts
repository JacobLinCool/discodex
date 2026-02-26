import { defineConfig } from "tsdown";

export default defineConfig({
    entry: ["src/core/app.ts"],
    outDir: "dist",
    target: "ES2020",
    format: "esm",
    dts: {
        compilerOptions: {
            isolatedDeclarations: true,
        },
    },
});
