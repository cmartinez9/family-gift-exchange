/**
 * Puts the question translation models in .models/ before a build (see src/server/lists/translation-model.ts).
 * Each file is pinned to a Hugging Face revision and checked against its SHA-256; the large files are stored
 * zstd-compressed, which keeps the functions that translate inside Vercel's 250 MB function limit. Downloads
 * are kept in .next/cache so later builds reuse them. Only model files are downloaded: no question or answer
 * text is ever sent anywhere.
 *
 * Skipped when FGE_TRANSLATION is "fake" or "off" (local browser tests use a stand-in translator).
 */
import {createHash} from "node:crypto";
import {existsSync} from "node:fs";
import {mkdir, readFile, rename, writeFile} from "node:fs/promises";
import {dirname, join} from "node:path";
import {constants, zstdCompressSync} from "node:zlib";

type ModelFile = {path: string; sha256: string; compress?: boolean};
type Model = {name: string; repository: string; revision: string; files: ModelFile[]};

const shared = [
  {path: "generation_config.json", sha256: "b743baabb7da4c1a2f19fe558bd6b4c0c7c3b0762fcb5ca7a48fe5a2c2219803"},
  {path: "tokenizer.json", sha256: "285eb29e7155ee48851a77960797813f86a125f70d2c1a124f613f1fbd2b19c3", compress: true},
];

export const models: Model[] = [
  {
    name: "opus-mt-en-es", repository: "Xenova/opus-mt-en-es", revision: "4b002a4c7edd54a7ced58877258b87f7efd3f892",
    files: [
      {path: "config.json", sha256: "499eae1f97eeba63172fc884f92fd727ae803b7ceb79c0f653aa4b011152af2f"},
      {path: "tokenizer_config.json", sha256: "dfb00189b823fb0f15464e9c4e68dd8594f5e5ef5f8dc497468a37741e73aa1f"},
      {path: "onnx/encoder_model_quantized.onnx", sha256: "03434edd1147e6c49e22066e9dc5888235e99cc35a6711d1c4ea5b06455d5da9", compress: true},
      {path: "onnx/decoder_model_merged_quantized.onnx", sha256: "58ee5ddd6e22d1693d8722b90c1486afb93700a4376cf28fd74175052ad530ae", compress: true},
      ...shared,
    ],
  },
  {
    name: "opus-mt-es-en", repository: "Xenova/opus-mt-es-en", revision: "eadfd7c658a9d8929ac3b8e996b68a68e2c7d480",
    files: [
      {path: "config.json", sha256: "fab3a7f93185bc5aa7b419f6a1e6e74d98c8f2a506c94493d3019bf46da3478d"},
      {path: "tokenizer_config.json", sha256: "e1fac15a910169d5b5ec07a13b0374273626a239b5142db10be229ca66cc52a9"},
      {path: "onnx/encoder_model_quantized.onnx", sha256: "c01e70f8455efc350831aa2af7ed187b16829241f0018ba07d1ba643a391bc18", compress: true},
      {path: "onnx/decoder_model_merged_quantized.onnx", sha256: "4cd91ab30240d295ce907b5100826031838c672005e57e524d711122d75605fa", compress: true},
      ...shared,
    ],
  },
];

const root = process.cwd();
const output = join(root, ".models");
const cache = join(root, ".next", "cache", "fge-models");

function sha256(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function writeAtomically(path: string, bytes: Uint8Array) {
  await mkdir(dirname(path), {recursive: true});
  await writeFile(`${path}.partial`, bytes);
  await rename(`${path}.partial`, path);
}

async function download(model: Model, file: ModelFile) {
  const cached = join(cache, file.sha256);
  if (existsSync(cached)) {
    const bytes = await readFile(cached);
    if (sha256(bytes) === file.sha256) return bytes;
  }
  const url = `https://huggingface.co/${model.repository}/resolve/${model.revision}/${file.path}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {signal: AbortSignal.timeout(300_000)});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (sha256(bytes) !== file.sha256) throw new Error("checksum mismatch");
      await writeAtomically(cached, bytes);
      return bytes;
    } catch (error) {
      if (attempt >= 3) throw new Error(`Could not fetch ${model.repository}/${file.path}: ${(error as Error).message}`);
    }
  }
}

async function main() {
  const mode = process.env.FGE_TRANSLATION;
  if (mode === "fake" || mode === "off") {
    console.log(`Translation models skipped (FGE_TRANSLATION=${mode}).`);
    return;
  }
  for (const model of models) {
    const stamp = join(output, model.name, ".revision");
    const expected = JSON.stringify({revision: model.revision, files: model.files});
    if (existsSync(stamp) && await readFile(stamp, "utf8") === expected) continue;
    for (const file of model.files) {
      const bytes = await download(model, file);
      const target = join(output, model.name, file.path);
      await writeAtomically(file.compress ? `${target}.zst` : target, file.compress
        ? zstdCompressSync(bytes, {params: {[constants.ZSTD_c_compressionLevel]: 3}})
        : bytes);
    }
    await writeAtomically(stamp, Buffer.from(expected));
    console.log(`Translation model ready: ${model.name}`);
  }
}

await main();
