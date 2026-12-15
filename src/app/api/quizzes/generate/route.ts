import { createHash, timingSafeEqual } from "node:crypto";
import { connection } from "next/server";
import {
  AI_ERRORS,
  AI_LIMITS,
  DIFFICULTIES,
  LANGUAGES,
  AiQuizError,
  createGenerationGate,
  generateQuiz,
  type Difficulty,
  type GenerationGate,
  type UploadedFile,
} from "@/server/ai-quiz";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const DEFAULT_MODEL = "claude-sonnet-5-5";
// A little above the file limit, for the form fields and multipart framing.
const MAX_REQUEST_BYTES = AI_LIMITS.totalBytes + 512 * 1024;

let gate: GenerationGate | null = null;

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function getGate(): GenerationGate {
  gate ??= createGenerationGate({
    maxPerHour: positiveInt(process.env.AI_MAX_PER_HOUR, 30),
    maxConcurrent: positiveInt(process.env.AI_MAX_CONCURRENT, 2),
  });
  return gate;
}

function failure(message: string, status: number): Response {
  return Response.json({ error: message }, { status, headers: NO_STORE });
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function codeMatches(given: string, expected: string): boolean {
  return timingSafeEqual(digest(given), digest(expected));
}

/** Tells the editor whether AI generation is available and whether it needs an access code. */
export async function GET(): Promise<Response> {
  await connection();

  return Response.json(
    {
      enabled: Boolean(process.env.ANTHROPIC_API_KEY),
      needsCode: Boolean(process.env.AI_ACCESS_CODE),
    },
    { headers: NO_STORE },
  );
}

export async function POST(request: Request): Promise<Response> {
  await connection();

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return failure(AI_ERRORS.disabled, 503);
  }

  const declared = Number.parseInt(request.headers.get("content-length") ?? "0", 10);
  if (Number.isFinite(declared) && declared > MAX_REQUEST_BYTES) {
    return failure(AI_ERRORS.tooBig, 413);
  }
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")) {
    return failure(AI_ERRORS.needsInput, 415);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return failure(AI_ERRORS.needsInput, 400);
  }

  const expectedCode = process.env.AI_ACCESS_CODE;
  if (expectedCode) {
    const code = form.get("code");
    if (typeof code !== "string" || !codeMatches(code, expectedCode)) {
      return failure(AI_ERRORS.code, 403);
    }
  }

  const topicValue = form.get("topic");
  const topic = typeof topicValue === "string" ? topicValue.replace(/\s+/gu, " ").trim() : "";
  if (Array.from(topic).length > AI_LIMITS.topicChars) {
    return failure(AI_ERRORS.needsInput, 400);
  }

  const countValue = Number.parseInt(String(form.get("count") ?? ""), 10);
  const count = Number.isInteger(countValue)
    ? Math.min(AI_LIMITS.questionsMax, Math.max(AI_LIMITS.questionsMin, countValue))
    : AI_LIMITS.questionsDefault;

  const difficultyValue = String(form.get("difficulty") ?? "medium");
  const difficulty: Difficulty = (DIFFICULTIES as readonly string[]).includes(difficultyValue)
    ? (difficultyValue as Difficulty)
    : "medium";

  const languageValue = String(form.get("language") ?? "auto");
  const language = (LANGUAGES as readonly string[]).includes(languageValue) ? languageValue : "auto";

  const files: UploadedFile[] = [];
  for (const entry of form.getAll("files")) {
    if (typeof entry === "string" || entry.size === 0) {
      continue;
    }
    if (entry.size > AI_LIMITS.fileBytes) {
      return failure(AI_ERRORS.tooBig, 413);
    }
    files.push({ name: entry.name, bytes: new Uint8Array(await entry.arrayBuffer()) });
  }

  if (!topic && files.length === 0) {
    return failure(AI_ERRORS.needsInput, 400);
  }

  const slots = getGate();
  const blocked = slots.enter();
  if (blocked) {
    return failure(blocked, 429);
  }

  try {
    const { quiz, dropped } = await generateQuiz(
      { topic, count, difficulty, language },
      files,
      { apiKey, model: process.env.ANTHROPIC_MODEL || DEFAULT_MODEL },
    );
    return Response.json({ quiz, dropped }, { headers: NO_STORE });
  } catch (error: unknown) {
    if (error instanceof AiQuizError) {
      return failure(error.userMessage, error.status);
    }
    console.error("Quiz generation failed", error);
    return failure(AI_ERRORS.failed, 500);
  } finally {
    slots.done();
  }
}
