import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { S3Client } from "@aws-sdk/client-s3";
import { AppError, notFound } from "./errors";

const MAX_BYTES = 10 * 1024 * 1024;
const FORMATS = ["jpeg", "png", "webp"];

// Имя файла — id из базы, поэтому выйти за пределы папки через него нельзя.
const folder = () => process.env.UPLOADS_DIR?.trim() || path.join(process.cwd(), ".data", "uploads");
const fileOf = (photoId: string) => path.join(folder(), `${photoId}.webp`);

/** Проверяет тип по содержимому, уменьшает и убирает данные о месте съёмки. */
export async function preparePhoto(source: Buffer) {
  if (source.byteLength > MAX_BYTES) throw new AppError(400, "image_too_big");
  const { default: sharp } = await import("sharp");
  try {
    const image = sharp(source, { limitInputPixels: 50_000_000 });
    const { format } = await image.metadata();
    if (!FORMATS.includes(format ?? "")) throw new Error("format");
    return await image.rotate().resize(1600, 1600, { fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
  } catch {
    throw new AppError(400, "image_format");
  }
}

const BUCKET = "uploads";
let client: S3Client | undefined;

/** Хранилище Neon. Без его адреса или с явно заданной папкой фото лежат на диске. */
async function openBucket() {
  const endpoint = process.env.AWS_ENDPOINT_URL_S3?.trim();
  if (!endpoint || process.env.UPLOADS_DIR?.trim()) return null;
  const sdk = await import("@aws-sdk/client-s3");
  // Регион и ключи передаём явно: хостинг подставляет в AWS_* свои значения.
  client ??= new sdk.S3Client({
    endpoint,
    region: endpoint.match(/\.([a-z]+-[a-z]+-\d+)\.aws\./)?.[1] ?? process.env.AWS_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? "", secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? "" },
  });
  return { ...sdk, client };
}
const keyOf = (photoId: string) => ({ Bucket: BUCKET, Key: `${photoId}.webp` });

export async function savePhoto(photoId: string, file: Buffer) {
  const bucket = await openBucket();
  if (bucket) {
    await bucket.client.send(new bucket.PutObjectCommand({ ...keyOf(photoId), Body: file, ContentType: "image/webp" }));
    return;
  }
  await mkdir(folder(), { recursive: true });
  await writeFile(fileOf(photoId), file);
}

export async function readPhoto(photoId: string) {
  const bucket = await openBucket();
  if (!bucket) {
    return readFile(fileOf(photoId)).catch(() => {
      throw notFound();
    });
  }
  try {
    const { Body } = await bucket.client.send(new bucket.GetObjectCommand(keyOf(photoId)));
    return Buffer.from(await Body!.transformToByteArray());
  } catch (error) {
    if (error instanceof bucket.NoSuchKey) throw notFound();
    throw error;
  }
}

export async function deletePhoto(photoId: string) {
  const bucket = await openBucket();
  if (bucket) await bucket.client.send(new bucket.DeleteObjectCommand(keyOf(photoId)));
  else await rm(fileOf(photoId), { force: true });
}

/** Тело запроса — сам файл. Читает по частям и останавливается на пределе, чтобы большой файл не занял память. */
export async function readPhotoBody(req: Request) {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = req.body?.getReader();
  for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
    size += part.value.byteLength;
    if (size > MAX_BYTES) {
      await reader?.cancel();
      throw new AppError(400, "image_too_big");
    }
    parts.push(part.value);
  }
  return Buffer.concat(parts);
}

/** Файл под своим адресом не меняется, но хранить его может только браузер сотрудника. */
export const photoResponse = (file: Buffer) =>
  new Response(new Uint8Array(file), { headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=3600" } });
