import "server-only";
import {existsSync} from "node:fs";
import {mkdir, readdir, readFile, rename, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, relative} from "node:path";
import {zstdDecompressSync} from "node:zlib";
import type {QuestionLanguage} from "./translate";

/**
 * The open-source Opus-MT models (Helsinki-NLP, CC BY 4.0, ONNX exports by Xenova), run on this server through
 * Transformers.js and ONNX Runtime. No question or answer text leaves the server. scripts/translation-models.ts
 * fetches them at build time, checks their hashes and stores the large files zstd-compressed under .models/,
 * which next.config.ts traces into the functions that translate. On first use an instance unpacks them into its
 * own /tmp (about 240 MB of Vercel's 500 MB), so ONNX Runtime reads them from disk rather than holding a second
 * copy in memory. Nothing is fetched at run time.
 */
// next.config.ts adds the models to the functions that translate; the comment keeps every other route from tracing them
export const modelDirectory = join(/* turbopackIgnore: true */ process.cwd(), ".models");
const unpacked = join(tmpdir(), "fge-translation-models");

export const translationModels = {
  "en-es": "opus-mt-en-es",
  "es-en": "opus-mt-es-en",
} as const;

type Direction = keyof typeof translationModels;
type Output = Array<{translation_text?: string}> | {translation_text?: string};
type Translate = (text: string, options: Record<string, unknown>) => Promise<Output>;
type Runtime = {pipeline: (task: "translation", model: string, options: Record<string, unknown>) => Promise<Translate>};

async function filesUnder(directory: string): Promise<string[]> {
  const entries = await readdir(directory, {withFileTypes: true});
  const nested = await Promise.all(entries.map((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(path) : Promise.resolve([path]);
  }));
  return nested.flat();
}

/** Unpacks one model into /tmp once per instance; a file is renamed into place only when it is whole. */
async function unpack(model: string) {
  const source = join(modelDirectory, model);
  const stamp = join(unpacked, model, ".revision");
  const revision = await readFile(join(source, ".revision"), "utf8");
  if (existsSync(stamp) && await readFile(stamp, "utf8") === revision) return;
  for (const file of await filesUnder(source)) {
    const name = relative(source, file);
    if (name === ".revision") continue;
    const packed = name.endsWith(".zst");
    const target = join(unpacked, model, packed ? name.slice(0, -4) : name);
    const bytes = await readFile(file);
    await mkdir(join(target, ".."), {recursive: true});
    await writeFile(`${target}.partial`, packed ? zstdDecompressSync(bytes) : bytes);
    await rename(`${target}.partial`, target);
  }
  await writeFile(stamp, revision);
}

let runtime: Promise<Runtime> | undefined;
const pipelines = new Map<Direction, Promise<Translate>>();

async function loadRuntime(): Promise<Runtime> {
  // Loaded on first use, so requests that never translate never load the model runtime. ONNX Runtime is a direct
  // dependency imported here first: Transformers.js requires it in a way the build's file tracing cannot follow,
  // and this import is what puts it in the functions that translate.
  await import("onnxruntime-node");
  const transformers = await import("@huggingface/transformers");
  const {env} = transformers;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = `${unpacked}/`;
  env.useFSCache = false;
  env.useBrowserCache = false;
  return transformers as unknown as Runtime;
}

function translator(direction: Direction) {
  let loading = pipelines.get(direction);
  if (!loading) {
    const model = translationModels[direction];
    runtime ??= loadRuntime();
    loading = Promise.all([runtime, unpack(model)]).then(([{pipeline}]) => pipeline("translation", model, {
      dtype: "q8", device: "cpu",
      // one vCPU on Vercel Hobby; no arena or memory pattern, which keeps the instance well inside its 2 GB
      session_options: {intraOpNumThreads: 1, interOpNumThreads: 1, enableCpuMemArena: false, enableMemPattern: false},
    }));
    // a failed load is tried again on the next request rather than remembered
    loading.catch(() => pipelines.delete(direction));
    pipelines.set(direction, loading);
  }
  return loading;
}

/** One model pass. Greedy decoding, so the same words always give the same result. */
export async function modelTranslate(text: string, from: QuestionLanguage, to: QuestionLanguage) {
  const translate = await translator(`${from}-${to}` as Direction);
  const output = await translate(text, {max_new_tokens: 256});
  const first = Array.isArray(output) ? output[0] : output;
  return first?.translation_text ?? "";
}
