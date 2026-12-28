import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.smoke.ts",
  outputDir: "dist/smoke-results",
  reporter: "list"
});
