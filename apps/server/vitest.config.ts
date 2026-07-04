import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    exclude: ["test/integration/**"],
    reporters: [
      "default",
      ["junit", { outputFile: "./test-results/junit.xml" }],
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "cobertura"],
    },
  },
});
