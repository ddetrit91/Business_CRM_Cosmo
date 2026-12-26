import { z } from "zod";

/** Обращение к Google Gemini API. Поля взяты из официального описания: generativelanguage.googleapis.com, v1beta, generateContent. */
const API_URL = "https://generativelanguage.googleapis.com/v1beta/models";
/** Стабильная модель: имена с `latest` Google переключает на новую версию сам. */
const DEFAULT_MODEL = "gemini-3.8-flash";
/** Вместе с размышлениями модели. */
const MAX_TOKENS = 8_000;
const RETRY_AFTER = 1_000;
const RETRIES = 2;

type Json = Record<string, unknown>;
/** Кроме этих полей модель присылает подпись размышлений. Её возвращают вместе с частью без изменений. */
export type Part = { text?: string; thought?: boolean; functionCall?: { id?: string; name: string; args?: Json }; functionResponse?: { id?: string; name: string; response: Json } };
export type Content = { role: "user" | "model"; parts: Part[] };
export type FunctionDeclaration = { name: string; description: string; parametersJsonSchema?: Json };
export type Effort = "LOW" | "MEDIUM";
type Reply = { candidates?: { content?: { parts?: Part[] }; finishReason?: string }[]; promptFeedback?: { blockReason?: string } };

/** В тексте только вид сбоя: сообщение Google может повторять вопрос сотрудника. */
export class GeminiError extends Error {}

let request: typeof fetch = (...args) => fetch(...args);
/** Только для тестов: вместо сети отвечает вымышленная модель. */
export const replaceAiFetch = (next: typeof fetch | undefined) => {
  request = next ?? ((...args) => fetch(...args));
};

const apiKey = () => process.env.GEMINI_API_KEY?.trim() ?? "";
export const isAssistantEnabled = () => Boolean(apiKey());

export function toDeclaration({ name, description, input }: { name: string; description: string; input: z.ZodObject }): FunctionDeclaration {
  if (Object.keys(input.shape).length === 0) return { name, description };
  const { $schema: _, ...schema } = z.toJSONSchema(input);
  return { name, description, parametersJsonSchema: schema };
}

/** Один ответ модели. Временный сбой, например перегрузка у Google, повторяется с растущей паузой. */
export async function generate(input: { system: string; tools: FunctionDeclaration[]; contents: Content[]; effort: Effort }, signal: AbortSignal) {
  const model = process.env.AI_MODEL?.trim() || DEFAULT_MODEL;
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: input.system }] },
    contents: input.contents,
    tools: [{ functionDeclarations: input.tools }],
    // Модель сама решает, вызвать функцию или ответить, но параметры обязаны подходить под схему.
    toolConfig: { functionCallingConfig: { mode: "VALIDATED" } },
    generationConfig: { maxOutputTokens: MAX_TOKENS, thinkingConfig: { thinkingLevel: input.effort } },
  });
  const send = () =>
    request(`${API_URL}/${encodeURIComponent(model)}:generateContent`, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": apiKey() }, body, signal }).catch((error: unknown) => {
      if (signal.aborted) throw error;
      return null;
    });

  let response = await send();
  for (let attempt = 1; attempt <= RETRIES && (!response || response.status === 429 || response.status >= 500); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER * attempt));
    response = await send();
  }
  if (!response) throw new GeminiError("нет связи");
  if (!response.ok) throw new GeminiError(`${response.status} ${await reasonOf(response)}`);
  const { candidates, promptFeedback } = (await response.json()) as Reply;
  return { parts: candidates?.[0]?.content?.parts ?? [], finishReason: candidates?.[0]?.finishReason ?? "", isBlocked: Boolean(promptFeedback?.blockReason) };
}

async function reasonOf(response: Response) {
  const { error } = ((await response.json().catch(() => null)) ?? {}) as { error?: { status?: string; details?: { reason?: string }[] } };
  return error?.details?.find((detail) => detail.reason)?.reason ?? error?.status ?? "";
}
