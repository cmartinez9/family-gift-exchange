import type {NextConfig} from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin();

/*
 * Questions are rewritten into English and Spanish on this server by open-source models (see
 * src/server/lists/translation-model.ts). Only the two functions that translate carry the models and ONNX
 * Runtime: the questions board, whose actions check questions and answers, and the daily job, which retries
 * answers. ONNX Runtime ships every platform's binary, so only the one these functions run on is kept (Vercel:
 * linux-x64; FGE_TRACE_PLATFORM lets a local check trace its own). That keeps them inside the 250 MB limit.
 */
const platform = process.env.FGE_TRACE_PLATFORM ?? "linux/x64";
const translating = ["/[[]locale]/lists/questions", "/api/cron/notifications"];
const translation = [
  ".models/**/*",
  // tracing picks the build machine's ONNX Runtime binary; this names the one the functions run on
  `node_modules/.pnpm/onnxruntime-node@*/node_modules/onnxruntime-node/bin/napi-v*/${platform}/*`,
];
const runtimes = ["darwin/arm64", "darwin/x64", "linux/arm64", "linux/x64", "win32/arm64", "win32/x64"];
const unused = [
  ...runtimes.filter((other) => other !== platform)
    .map((other) => `node_modules/.pnpm/**/onnxruntime-node/bin/napi-v*/${other}/**`),
  // Transformers.js's browser and CommonJS builds; Node loads transformers.node.mjs
  "node_modules/.pnpm/@huggingface+transformers@*/node_modules/@huggingface/transformers/dist/{transformers.js,transformers.min.js,transformers.web*.js,transformers.node.cjs,transformers.node.min.*,ort-wasm*}",
  "node_modules/.pnpm/onnxruntime-web@*/**",
  "node_modules/.pnpm/@img+sharp-*linuxmusl*/**",
];

export default withNextIntl({
  agentRules: false,
  poweredByHeader: false,
  experimental: {serverActions: {bodySizeLimit: "4.5mb"}},
  serverExternalPackages: ["@huggingface/transformers", "onnxruntime-node"],
  outputFileTracingIncludes: Object.fromEntries(translating.map((route) => [route, translation])),
  outputFileTracingExcludes: {"*": unused},
} satisfies NextConfig);
