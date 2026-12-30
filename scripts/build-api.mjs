import { build } from "vite";

// Vercel traces the function's runtime dependencies. Compile workspace
// TypeScript into one Node entry before tracing, leaving npm packages
// external so native assets and dynamic loaders still resolve normally.
await build({
  configFile: false,
  root: "apps/api",
  envDir: false,
  ssr: { noExternal: /^@pagepilot\// },
  build: {
    ssr: "src/index.ts",
    target: "node22",
    rolldownOptions: { output: { entryFileNames: "index.js" } },
  },
});

// Catch missing modules and initialization errors before deployment.
const { createApp } = await import("@pagepilot/api");
createApp();
