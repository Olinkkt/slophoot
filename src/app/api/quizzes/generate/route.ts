import { connection } from "next/server";
import {
  AI_ERRORS,
  AI_LIMITS,
  DIFFICULTIES,
  LANGUAGES,
  AiQuizError,
  createCodeGuard,
  createGenerationGate,
  generateQuiz,
  type Difficulty,
  type GenerationGate,
  type UploadedFile,
} from "@/server/ai-quiz";
import { isHostAllowed } from "@/server/host-auth";
import { HOST_ERRORS } from "@/shared/validation";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const DEFAULT_MODEL = "gpt-6-luna";
// A little above the file limit, for the form fields and multipart framing.
const MAX_REQUEST_BYTES = AI_LIMITS.totalBytes + 512 * 1024;

let gate: GenerationGate | null = null;
const checkCode = createCodeGuard();

function getGate(): GenerationGate {
  const perHour = Number.parseInt(process.env.AI_MAX_PER_HOUR ?? "", 10);
  gate ??= createGenerationGate({ maxPerHour: perHour > 0 ? perHour : 30, maxConcurrent: 2 });
  return gate;
}

function failure(message: string, status: number): Response {
  return Response.json({ error: message }, { status, headers: NO_STORE });
}

function accessCode(request: Request): string {
  try {
    return decodeURIComponent(request.headers.get("x-ai-code") ?? "");
  } catch {
    return "";
  }
}

/** Tells the editor whether AI generation is available and whether it needs an access code. */
export async function GET(): Promise<Response> {
  await connection();

  return Response.json(
    {
      enabled: Boolean(process.env.OPENAI_API_KEY),
      needsCode: Boolean(process.env.AI_ACCESS_CODE),
    },
    { headers: NO_STORE },
  );
}

export async function POST(request: Request): Promise<Response> {
  await connection();

  if (!isHostAllowed(request.headers.get("cookie"))) {
    return failure(HOST_ERRORS.signIn, 401);
  }

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return failure(AI_ERRORS.disabled, 503);
  }

  // Everything up to `formData` runs before a byte of the upload is kept in memory.
  const expectedCode = process.env.AI_ACCESS_CODE;
  if (expectedCode) {
    const result = checkCode(accessCode(request), expectedCode);
    if (result !== "ok") {
      return result === "locked" ? failure(AI_ERRORS.codeLocked, 429) : failure(AI_ERRORS.code, 403);
    }
  }

  // Node never reads past a declared length, so requiring one caps the upload.
  const declared = Number(request.headers.get("content-length") ?? Number.NaN);
  if (!Number.isInteger(declared)) {
    return failure(AI_ERRORS.needsInput, 411);
  }
  if (declared > MAX_REQUEST_BYTES) {
    return failure(AI_ERRORS.tooBig, 413);
  }

  const slots = getGate();
  const blocked = slots.enter();
  if (blocked) {
    return failure(blocked, 429);
  }

  try {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return failure(AI_ERRORS.needsInput, 400);
    }
    return await generate(form, apiKey);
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

async function generate(form: FormData, apiKey: string): Promise<Response> {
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

  const entries = form.getAll("files").filter((entry) => typeof entry !== "string" && entry.size > 0) as File[];
  const total = entries.reduce((sum, entry) => sum + entry.size, 0);
  if (
    entries.length > AI_LIMITS.files ||
    total > AI_LIMITS.totalBytes ||
    entries.some((entry) => entry.size > AI_LIMITS.fileBytes)
  ) {
    return failure(AI_ERRORS.tooBig, 413);
  }

  const files: UploadedFile[] = [];
  for (const entry of entries) {
    files.push({ name: entry.name, bytes: new Uint8Array(await entry.arrayBuffer()) });
  }

  if (!topic && files.length === 0) {
    return failure(AI_ERRORS.needsInput, 400);
  }

  const { quiz, dropped } = await generateQuiz({ topic, count, difficulty, language }, files, {
    apiKey,
    model: process.env.OPENAI_MODEL || DEFAULT_MODEL,
  });
  return Response.json({ quiz, dropped }, { headers: NO_STORE });
}
