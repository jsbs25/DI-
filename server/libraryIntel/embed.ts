/**
* ONE LIBRARY INTELLIGENCE · 服务端核心 embed.ts
* 职责：Transformers.js all-MiniLM-L6-v2 q8 批量嵌入（384 维），供入库与查询向量。
*
*
* - @huggingface/transformers 未安装 / 模型文件下载失败 / onnxruntime 不可用 →
* embedTexts 返回全 null，isEmbedAvailable()=false，上层自动降级纯 FTS5+同义词，
* 文档状态不标记为"已向量化"，检索不走向量路。绝不返回随机/零向量冒充真向量。
* - 模型缓存目录：环境变量 ONE_LIBRARY_MODEL_CACHE 优先，否则
* <EARTH_ONE_DATA_DIR>/models（独立缓存，不进部署包；首次需联网下载约 23MB 量化模型，
* Boss 环境无外网时请预置该目录，见 tech-selection 降级表）。
* - 多语言短板（如实）：all-MiniLM-L6-v2 以英文为主，中文/阿拉伯语语义质量有限；
* 馆内召回评测不达标时可换同维多语言小模型（接口不变，改 MODEL_ID 常量+全量重嵌）。
*
* （package.json 现未装，动态导入）
* - @huggingface/transformers（Transformers.js，Apache-2.0；Node 侧含 onnxruntime-node，
* 安装体积大，部署脚本需裁剪为 linux-x64 运行时，见 tech-selection 第 4 节）
*
* 本地模型零 API 费；不接任何付费 embedding API（免费 API 备选默认关，
* 本文件不实现，避免额度耗尽转付费）。
*/
import path from 'node:path';
import { EMBEDDING_DIM} from './db.ts';

export const EMBED_MODEL_ID = 'Xenova/all-MiniLM-L6-v2';
export const EMBED_MODEL_DIM = EMBEDDING_DIM; // 384，与 db.ts vec0 表一致

const DATA_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
const MODEL_CACHE_DIR = process.env.ONE_LIBRARY_MODEL_CACHE || path.join(DATA_DIR, 'models');

/** 单条文本截断上限：MiniLM 上下文 512 token，chunk 已在 800-1200 字，保险截断防超长。 */
const MAX_TEXT_CHARS = 4000;
/** 批量大小：入库串行小批量，避免 Enzonic 单机内存峰值。 */
const BATCH_SIZE = 16;

type FeatureExtractor = (
texts: string | string[],
opts: { pooling: 'mean'; normalize: boolean},
) => Promise<{ data: Float32Array | number[]; dims?: number[]}>;

let extractorPromise: Promise<FeatureExtractor | null> | null = null;
let embedUnavailableReason: string | null = null;

/** 嵌入是否可用（首次调用后才有结论；未探测时返回 false 需先调 ensureEmbedder）。 */
export function isEmbedAvailable(): boolean {
return extractorPromise!== null && embedUnavailableReason === null;
}

export function embedUnavailable(): string | null {
return embedUnavailableReason;
}

/**
* 懒加载嵌入管线（单例）。失败返回 null 并记录原因，不抛错拖垮入库主流程。
*/
export async function ensureEmbedder(): Promise<FeatureExtractor | null> {
if (extractorPromise) return extractorPromise;
extractorPromise = (async () => {
try {
const mod: any = await import('@huggingface/transformers').catch(() => null);
if (!mod || typeof mod.pipeline!== 'function') {
embedUnavailableReason = '@huggingface/transformers 未安装（待 Boss 批准安装），向量嵌入降级关闭';
return null;
}
// 缓存目录指向数据目录，模型不进代码仓库/部署包
if (mod.env) {
mod.env.cacheDir = MODEL_CACHE_DIR;
// 允许远程下载首次模型；Boss 环境若禁外网，预置缓存目录后仍可离线加载
mod.env.allowRemoteModels = true;
}
const extractor = await mod.pipeline('feature-extraction', EMBED_MODEL_ID, {
dtype: 'q8', // 量化版约 23MB，CPU 批量可接受
});
embedUnavailableReason = null;
return extractor as FeatureExtractor;
} catch (err) {
embedUnavailableReason = `嵌入模型加载失败：${err instanceof Error? err.message: String(err)}`;
return null;
}
})();
return extractorPromise;
}

/** 把管线输出（单条/批量两种形状）规整为 number[][]，维度不符直接判失败（不凑数）。 */
function normalizeOutput(out: { data: Float32Array | number[]; dims?: number[]}, count: number): number[][] | null {
const flat = Array.from(out.data as Iterable<number>);
if (flat.length!== count * EMBED_MODEL_DIM) return null;
const rows: number[][] = [];
for (let i = 0; i < count; i += 1) {
rows.push(flat.slice(i * EMBED_MODEL_DIM, (i + 1) * EMBED_MODEL_DIM));
}
return rows;
}

/**
* 批量嵌入：返回与输入等长的数组，失败条目为 null（模型不可用则全 null）。
* 调用方（ingest.ts）只对非 null 向量写 vec 表，null 条目保持无向量（检索降级覆盖）。
*/
export async function embedTexts(texts: string[]): Promise<Array<number[] | null>> {
const clean = texts.map((t) => String(t || '').slice(0, MAX_TEXT_CHARS));
if (clean.length === 0) return [];
const extractor = await ensureEmbedder();
if (!extractor) return clean.map(() => null);

const out: Array<number[] | null> = [];
for (let i = 0; i < clean.length; i += BATCH_SIZE) {
const batch = clean.slice(i, i + BATCH_SIZE);
try {
const res = await extractor(batch, { pooling: 'mean', normalize: true});
const rows = normalizeOutput(res, batch.length);
if (rows) out.push(...rows);
else out.push(...batch.map(() => null));
} catch {
// 单批失败不拖垮整批入库：该批记 null，继续下一批
out.push(...batch.map(() => null));
}
}
return out;
}

/** 单条查询嵌入（search.ts 用）；不可用返回 null，检索自动只走 FTS 路。 */
export async function embedQuery(text: string): Promise<number[] | null> {
const [vec] = await embedTexts([text]);
return vec?? null;
}

/** 向量 → sqlite-vec 可绑定的 Float32 字节（vec0 float[384] 接受 Float32Array 绑定）。 */
export function vectorToBlob(vec: number[]): Float32Array {
return new Float32Array(vec);
}
