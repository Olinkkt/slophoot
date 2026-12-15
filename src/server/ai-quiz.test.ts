import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { strToU8, zipSync } from "fflate";
import {
  AI_ERRORS,
  AiQuizError,
  buildSources,
  buildUserText,
  createGenerationGate,
  extractDocxText,
  extractPptxText,
  fileKind,
  generateQuiz,
  sanitizeQuiz,
  shuffleOptions,
  type GenerateOptions,
} from "./ai-quiz";

const OPTIONS: GenerateOptions = { topic: "Rome", count: 5, difficulty: "medium", language: "auto" };

function pptx(slides: string[][]): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  slides.forEach((paragraphs, index) => {
    const body = paragraphs
      .map((text) => `<a:p><a:r><a:t>${text}</a:t></a:r></a:p>`)
      .join("");
    files[`ppt/slides/slide${index + 1}.xml`] = strToU8(`<p:sld><p:txBody>${body}</p:txBody></p:sld>`);
  });
  files["ppt/presentation.xml"] = strToU8("<x/>");
  return zipSync(files);
}

const choice = (extra: Record<string, unknown> = {}) => ({
  type: "choice",
  text: "Who founded Rome?",
  options: ["Romulus", "Caesar", "Nero", "Augustus"],
  correct: 0,
  time: 20,
  ...extra,
});

describe("file reading", () => {
  it("classifies files by extension", () => {
    assert.equal(fileKind("Notes.PDF"), "pdf");
    assert.equal(fileKind("deck.pptx"), "pptx");
    assert.equal(fileKind("a.docx"), "docx");
    assert.equal(fileKind("a.md"), "text");
    assert.equal(fileKind("a.exe"), null);
    assert.equal(fileKind("noext"), null);
  });

  it("reads slide text in slide order and decodes entities", () => {
    const text = extractPptxText(pptx([["First", "Tom &amp; Jerry"], ["Second"], ["Third"]]));
    assert.equal(text, "Slide 1:\nFirst\nTom & Jerry\n\nSlide 2:\nSecond\n\nSlide 3:\nThird");
  });

  it("puts slide 10 after slide 2", () => {
    const slides = Array.from({ length: 10 }, (_, i) => [`s${i + 1}`]);
    const text = extractPptxText(pptx(slides));
    assert.ok(text.indexOf("s2") < text.indexOf("s10"));
  });

  it("reads docx paragraphs", () => {
    const xml = "<w:document><w:p><w:r><w:t>Hello</w:t></w:r><w:r><w:t xml:space=\"preserve\"> world</w:t></w:r></w:p><w:p><w:r><w:t>Line two</w:t></w:r></w:p></w:document>";
    const bytes = zipSync({ "word/document.xml": strToU8(xml) });
    assert.equal(extractDocxText(bytes), "Hello world\nLine two");
  });

  it("sends a PDF as a document and text files as text", () => {
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
    const { blocks } = buildSources([
      { name: "lesson.pdf", bytes: pdf },
      { name: "notes.txt", bytes: strToU8("Caesar crossed the Rubicon.") },
    ]);
    assert.equal(blocks.length, 2);
    assert.equal(blocks[0]?.type, "document");
    assert.match((blocks[1] as { text: string }).text, /Caesar crossed the Rubicon/u);
  });

  it("rejects wrong types, fake PDFs, and too many or too big files", () => {
    const bad = (files: Parameters<typeof buildSources>[0]) => {
      assert.throws(() => buildSources(files), AiQuizError);
    };
    bad([{ name: "a.exe", bytes: new Uint8Array(1) }]);
    bad([{ name: "a.pdf", bytes: strToU8("not a pdf") }]);
    bad([{ name: "a.pptx", bytes: strToU8("not a zip") }]);
    bad([{ name: "a.pptx", bytes: strToU8("PK but broken") }]);
    bad(Array.from({ length: 6 }, (_, i) => ({ name: `${i}.txt`, bytes: strToU8("x") })));
    bad([{ name: "big.txt", bytes: new Uint8Array(8 * 1024 * 1024 + 1) }]);
  });

  it("skips files with no text", () => {
    const { blocks } = buildSources([{ name: "empty.txt", bytes: strToU8("   ") }]);
    assert.equal(blocks.length, 0);
  });
});

describe("prompt", () => {
  it("names the language, count and topic", () => {
    const text = buildUserText({ ...OPTIONS, language: "Czech" }, false);
    assert.match(text, /5 questions/u);
    assert.match(text, /Czech/u);
    assert.match(text, /Topic: Rome/u);
  });

  it("treats the topic as a focus when files are attached", () => {
    assert.match(buildUserText(OPTIONS, true), /Focus: Rome/u);
  });
});

describe("shuffleOptions", () => {
  it("keeps correct pointing at the same answer", () => {
    for (let seed = 0; seed < 50; seed += 1) {
      let state = seed + 1;
      const random = () => {
        state = (state * 16807) % 2147483647;
        return state / 2147483647;
      };
      const original = {
        type: "multi" as const,
        points: "standard" as const,
        text: "Q",
        time: 20,
        options: ["a", "b", "c", "d"],
        correct: [0, 2],
      };
      const result = shuffleOptions(original, random);
      assert.equal(result.type, "multi");
      if (result.type === "multi") {
        assert.deepEqual(result.correct.map((i) => result.options[i]).sort(), ["a", "c"]);
      }
    }
  });

  it("leaves true / false alone", () => {
    const question = {
      type: "choice" as const,
      points: "standard" as const,
      text: "Q",
      time: 10,
      options: ["True", "False"],
      correct: 1,
    };
    assert.deepEqual(shuffleOptions(question, () => 0), question);
  });
});

describe("sanitizeQuiz", () => {
  it("keeps good questions, drops bad ones, and counts them", () => {
    const result = sanitizeQuiz(
      { title: "Rome", questions: [choice(), choice({ correct: 9 }), "junk", choice({ text: "Second?" })] },
      10,
      () => 0.5,
    );
    assert.ok(result);
    assert.equal(result.quiz.questions.length, 2);
    assert.equal(result.dropped, 2);
    assert.equal(result.quiz.title, "Rome");
  });

  it("stops at the requested count", () => {
    const result = sanitizeQuiz({ title: "T", questions: [choice(), choice(), choice()] }, 2);
    assert.equal(result?.quiz.questions.length, 2);
  });

  it("clamps time, trims long text, and fills a missing title", () => {
    const result = sanitizeQuiz({ questions: [choice({ time: 999, text: "x".repeat(300) })] }, 5);
    const question = result?.quiz.questions[0];
    assert.equal(question?.time, 120);
    assert.equal(Array.from(question?.text ?? "").length, 200);
    assert.equal(result?.quiz.title, "AI quiz");
  });

  it("turns a one-answer multi into a choice and unwraps a one-item correct array", () => {
    const result = sanitizeQuiz(
      { title: "T", questions: [choice({ type: "multi", correct: [1] }), choice({ correct: [2] })] },
      5,
      () => 0.99,
    );
    assert.deepEqual(
      result?.quiz.questions.map((q) => q.type),
      ["choice", "choice"],
    );
  });

  it("accepts text questions", () => {
    const result = sanitizeQuiz(
      { title: "T", questions: [{ type: "text", text: "Capital of Italy?", answers: ["Rome", "Roma"], time: 15 }] },
      5,
    );
    assert.equal(result?.quiz.questions[0]?.type, "text");
  });

  it("returns null when nothing is usable", () => {
    assert.equal(sanitizeQuiz({ title: "T", questions: [{ nope: true }] }, 5), null);
    assert.equal(sanitizeQuiz(null, 5), null);
    assert.equal(sanitizeQuiz({ title: "T" }, 5), null);
  });
});

describe("generateQuiz", () => {
  const deps = { apiKey: "k", model: "m", random: () => 0.5 };
  const reply = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });

  it("sends the key, forces the tool, and returns a checked quiz", async () => {
    let seen: { headers: Record<string, string>; body: { tool_choice: unknown; messages: Array<{ content: unknown[] }> } } | null = null;
    const fetchImpl: typeof fetch = async (_url, init) => {
      seen = {
        headers: init?.headers as Record<string, string>,
        body: JSON.parse(String(init?.body)),
      };
      return new Response(
        JSON.stringify({
          content: [{ type: "tool_use", name: "submit_quiz", input: { title: "Rome", questions: [choice()] } }],
        }),
      );
    };

    const result = await generateQuiz(OPTIONS, [], { ...deps, fetchImpl });
    assert.equal(result.quiz.questions.length, 1);
    assert.equal(seen!.headers["x-api-key"], "k");
    assert.deepEqual(seen!.body.tool_choice, { type: "tool", name: "submit_quiz" });
    assert.equal(seen!.body.messages[0]?.content.length, 1);
  });

  it("attaches file blocks before the instructions", async () => {
    let blocks = 0;
    const fetchImpl: typeof fetch = async (_url, init) => {
      blocks = (JSON.parse(String(init?.body)) as { messages: Array<{ content: unknown[] }> }).messages[0]?.content.length ?? 0;
      return new Response(
        JSON.stringify({ content: [{ type: "tool_use", name: "submit_quiz", input: { title: "T", questions: [choice()] } }] }),
      );
    };
    await generateQuiz(OPTIONS, [{ name: "n.txt", bytes: strToU8("Some notes") }], { ...deps, fetchImpl });
    assert.equal(blocks, 2);
  });

  it("needs a topic or readable material", async () => {
    await assert.rejects(generateQuiz({ ...OPTIONS, topic: "" }, [], { ...deps, fetchImpl: reply({}) }), (error: unknown) => {
      return error instanceof AiQuizError && error.userMessage === AI_ERRORS.needsInput;
    });
    await assert.rejects(
      generateQuiz({ ...OPTIONS, topic: "" }, [{ name: "e.txt", bytes: strToU8(" ") }], { ...deps, fetchImpl: reply({}) }),
      (error: unknown) => error instanceof AiQuizError && error.userMessage === AI_ERRORS.empty,
    );
  });

  it("maps API failures to friendly errors", async () => {
    const quiet = console.error;
    console.error = () => undefined;
    try {
      await assert.rejects(generateQuiz(OPTIONS, [], { ...deps, fetchImpl: reply({}, 429) }), (error: unknown) => {
        return error instanceof AiQuizError && error.userMessage === AI_ERRORS.busy;
      });
      await assert.rejects(generateQuiz(OPTIONS, [], { ...deps, fetchImpl: reply({}, 500) }), (error: unknown) => {
        return error instanceof AiQuizError && error.userMessage === AI_ERRORS.failed;
      });
      await assert.rejects(
        generateQuiz(OPTIONS, [], {
          ...deps,
          fetchImpl: async () => {
            throw new Error("offline");
          },
        }),
        (error: unknown) => error instanceof AiQuizError && error.userMessage === AI_ERRORS.failed,
      );
      await assert.rejects(generateQuiz(OPTIONS, [], { ...deps, fetchImpl: reply({ content: [] }) }), (error: unknown) => {
        return error instanceof AiQuizError && error.userMessage === AI_ERRORS.unusable;
      });
    } finally {
      console.error = quiet;
    }
  });
});

describe("createGenerationGate", () => {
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
