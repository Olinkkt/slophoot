import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AI_ERRORS,
  AiQuizError,
  createCodeGuard,
  createGenerationGate,
  generateQuiz,
  quizSchema,
  toQuiz,
  type GenerateOptions,
  type ModelQuiz,
} from "./ai-quiz";

const OPTIONS: GenerateOptions = { topic: "Rome", count: 5, difficulty: "medium", language: "auto" };

const question = (correct: boolean[], texts = ["a", "b", "c", "d"]) => ({
  kind: "options" as const,
  text: "Who founded Rome?",
  time: 20,
  explanation: "Legend says so.",
  options: correct.map((value, index) => ({ text: texts[index] as string, correct: value })),
});

const MODEL_QUIZ: ModelQuiz = { title: "Rome", questions: [question([true, false, false, false])] };

const completed = (quiz: ModelQuiz) => ({
  status: "completed",
  output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(quiz) }] }],
});

describe("toQuiz", () => {
  it("keeps the right answer marked after shuffling", () => {
    const result = toQuiz(MODEL_QUIZ, () => 0);
    const first = result?.quiz.questions[0];
    assert.equal(first?.type, "choice");
    if (first?.type === "choice") {
      assert.equal(first.options[first.correct], "a");
      assert.notDeepEqual(first.options, ["a", "b", "c", "d"]);
    }
  });

  it("makes several right options a multi question and drops one with none", () => {
    const result = toQuiz({
      title: "T",
      questions: [question([true, true, false, false]), question([false, false, false, false])],
    });
    assert.deepEqual(result?.quiz.questions.map((q) => q.type), ["multi"]);
    assert.equal(result?.dropped, 1);
  });

  it("puts True before False", () => {
    const result = toQuiz({ title: "T", questions: [question([true, false], ["False", "True"])] });
    const first = result?.quiz.questions[0];
    assert.equal(first?.type, "choice");
    if (first?.type === "choice") {
      assert.deepEqual(first.options, ["True", "False"]);
      assert.equal(first.correct, 1);
    }
  });

  it("returns null when there are no questions", () => {
    assert.equal(toQuiz({ title: "T", questions: [] }), null);
  });
});

describe("generateQuiz", () => {
  const deps = { apiKey: "k", model: "m" };
  const reply = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });

  it("only allows an empty answer when files are attached", async () => {
    const sent: string[] = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      sent.push((JSON.parse(String(init?.body)) as { instructions: string }).instructions);
      return new Response(JSON.stringify(completed(MODEL_QUIZ)));
    };

    await generateQuiz(OPTIONS, [], { ...deps, fetchImpl });
    await generateQuiz(OPTIONS, [{ name: "a.txt", bytes: new Uint8Array([97]) }], { ...deps, fetchImpl });

    assert.doesNotMatch(sent[0] ?? "", /return no questions/);
    assert.match(sent[1] ?? "", /return no questions/);
  });

  it("asks for strict JSON and sends files as they are", async () => {
    let body = "";
    let authorization = "";
    const fetchImpl: typeof fetch = async (_url, init) => {
      body = String(init?.body);
      authorization = (init?.headers as Record<string, string>).authorization ?? "";
      return new Response(JSON.stringify(completed(MODEL_QUIZ)));
    };

    const files = [{ name: "Lesson.PPTX", bytes: new Uint8Array([80, 75]) }];
    const result = await generateQuiz(OPTIONS, files, { ...deps, fetchImpl });
    const sent = JSON.parse(body) as {
      store: boolean;
      text: { format: { type: string; strict: boolean } };
      input: Array<{ content: Array<{ type: string; file_data?: string }> }>;
    };

    assert.equal(result.quiz.questions.length, 1);
    assert.equal(authorization, "Bearer k");
    assert.equal(sent.store, false);
    assert.equal(sent.text.format.type, "json_schema");
    assert.equal(sent.text.format.strict, true);
    assert.deepEqual(sent.input[0]?.content.map((part) => part.type), ["input_file", "input_text"]);
    assert.match(sent.input[0]?.content[0]?.file_data ?? "", /^data:application\/vnd\..*;base64,UEs=$/u);
  });

  it("closes every object, as strict mode requires", () => {
    const visit = (node: unknown): void => {
      if (typeof node !== "object" || node === null) {
        return;
      }
      const schema = node as { type?: string; properties?: object; required?: string[]; additionalProperties?: boolean };
      if (schema.type === "object") {
        assert.equal(schema.additionalProperties, false);
        assert.deepEqual(schema.required, Object.keys(schema.properties ?? {}));
      }
      Object.values(node).forEach(visit);
    };
    visit(quizSchema(5));
  });

  it("rejects other file types before calling the API", async () => {
    for (const name of ["a.exe", "constructor"]) {
      await assert.rejects(
        generateQuiz(OPTIONS, [{ name, bytes: new Uint8Array(1) }], { ...deps, fetchImpl: reply({}) }),
        (error: unknown) => error instanceof AiQuizError && error.userMessage === AI_ERRORS.badFile,
      );
    }
  });

  it("maps failures to friendly errors", async () => {
    const quiet = console.error;
    console.error = () => undefined;
    const fails = async (fetchImpl: typeof fetch, message: string) => {
      await assert.rejects(
        generateQuiz(OPTIONS, [], { ...deps, fetchImpl }),
        (error: unknown) => error instanceof AiQuizError && error.userMessage === message,
      );
    };
    try {
      await fails(reply({}, 429), AI_ERRORS.busy);
      await fails(reply({}, 401), AI_ERRORS.failed);
      await fails(reply({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }), AI_ERRORS.cutOff);
      await fails(
        reply({ status: "completed", output: [{ type: "message", content: [{ type: "refusal" }] }] }),
        AI_ERRORS.refused,
      );
      await fails(reply(completed({ title: "T", questions: [] })), AI_ERRORS.unusable);
    } finally {
      console.error = quiet;
    }
  });
});

describe("limits", () => {
  it("locks the access code after ten wrong tries", () => {
    let now = 0;
    const check = createCodeGuard(() => now);
    for (let i = 0; i < 10; i += 1) {
      assert.equal(check("nope", "secret"), "wrong");
    }
    assert.equal(check("secret", "secret"), "locked");
    now = 600_001;
    assert.equal(check("secret", "secret"), "ok");
  });

  it("limits concurrent runs and runs per hour", () => {
    let now = 0;
    const gate = createGenerationGate({ maxPerHour: 3, maxConcurrent: 2, now: () => now });
    assert.equal(gate.enter(), null);
    assert.equal(gate.enter(), null);
    assert.equal(gate.enter(), AI_ERRORS.busy);
    gate.done();
    assert.equal(gate.enter(), null);
    gate.done();
    gate.done();
    assert.equal(gate.enter(), AI_ERRORS.limit);
    now = 3_600_001;
    assert.equal(gate.enter(), null);
  });
});
