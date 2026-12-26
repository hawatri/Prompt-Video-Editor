// Models that run on this computer and are fetched once, only after the person said yes to their name and size.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { EditError } from "../shared/ops.ts";
import { CACHE } from "./store.ts";

const SAM = "https://huggingface.co/diffusionstudio/sam2.1-tiny-video-onnx-fp16/resolve/66673b5db39371b7dd7847f4d3bc0d4f4179b79e/", CLIP = "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523/";
export const MODELS = {
  track: { label: "Follow an object (SAM 2.1 Tiny)", mb: 83, license: "Apache-2.0", files: {
    "sam2-constants.json": [SAM + "constants.json", "67583810f4b80b762285377a5cc1066bbe19cdf8ef7fc87ff6aa78fc79830ef2"], "sam2-vision-encoder.onnx": [SAM + "onnx/vision_encoder.onnx", "24e9ccf5994be5c8dd93ebe771a4cc4f8bb122d0524555ac3ba4e7141710b133"], "sam2-mask-decoder.onnx": [SAM + "onnx/mask_decoder.onnx", "6bc158b0d028777ca2e25203ece0f27429c436de39a5c7fe301b3858d6059789"],
    "sam2-memory-encoder.onnx": [SAM + "onnx/memory_encoder.onnx", "8b2bb6810444cee684ef938b7464c5645653f236014f5497c3db3654818cc7ce"], "sam2-memory-attention.onnx": [SAM + "onnx/memory_attention.onnx", "67c4e4da01bc7f501b88294bb19a8200362915ece04e9d7e367a437658f342c9"], "sam2-pointer-tpos.onnx": [SAM + "onnx/pointer_tpos.onnx", "3ab5bfce40ed01208301b2d8f596b9c9f7f493dcd7e09ef01ec22e5be3694bd7"] } },
  find: { label: "Find footage by what it shows (CLIP)", mb: 153, license: "MIT", files: {
    "clip-vision.onnx": [CLIP + "onnx/vision_model_uint8.onnx", "b95448754a6ae56964ec80c570c80bb9863787ee85f51b664abed8c0e5f22a7a"], "clip-text.onnx": [CLIP + "onnx/text_model_uint8.onnx", "cbe64fd9eaa6324d49006ce99c104107fdf6b26d25bebff96ecbb5d8a24c5e54"], "clip-tokenizer.json": [CLIP + "tokenizer.json", "f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd"] } },
  sharp: { label: "Make video sharper (Real-ESRGAN, small)", mb: 5, license: "BSD-3-Clause", files: {
    "realesr-general-x4v3.pth": ["https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-general-x4v3.pth", "8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292"] } },
} as const satisfies Record<string, { label: string; mb: number; license: string; files: Record<string, readonly [url: string, sha256: string]> }>;
export type ModelId = keyof typeof MODELS;
export const FOLDER = process.env.EDITOR_MODELS ?? path.join(CACHE, "models");
export const hasModel = (id: ModelId) => Object.keys(MODELS[id].files).every((f) => existsSync(path.join(FOLDER, f)));
export const modelList = () => (Object.keys(MODELS) as ModelId[]).map((id) => ({ id, label: MODELS[id].label, mb: MODELS[id].mb, license: MODELS[id].license, ready: hasModel(id) }));
const coming = new Map<ModelId, Promise<void>>();
export function getModel(id: ModelId): Promise<void> {
  if (!(id in MODELS)) throw new EditError("No such model");
  let j = coming.get(id);
  if (!j) coming.set(id, (j = (async () => {
    await mkdir(FOLDER, { recursive: true });
    for (const [name, [url, sum]] of Object.entries(MODELS[id].files)) {
      const to = path.join(FOLDER, name);
      if (existsSync(to)) continue;
      const r = await fetch(url, { signal: AbortSignal.timeout(600_000) }).catch(() => null);
      if (!r?.ok) throw new EditError("The model could not be downloaded. Check the internet connection and try again.");
      const b = Buffer.from(await r.arrayBuffer());
      if (createHash("sha256").update(b).digest("hex") !== sum) throw new EditError("The downloaded model is not the expected file, so it was not used.");
      await writeFile(to + ".tmp", b).catch(async (e) => { await rm(to + ".tmp", { force: true }); throw e; });
      await rename(to + ".tmp", to);
    }
  })().finally(() => coming.delete(id))));
  return j;
}
export const needModel = (id: ModelId) => { if (!hasModel(id)) throw new EditError(`This needs a model that is not installed yet: ${MODELS[id].label}, ${MODELS[id].mb} MB. The person can install it in Settings, under Models.`); };
