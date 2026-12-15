import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { QuizQuestion } from "../../shared/events";
import { validateQuizInput } from "../../shared/quiz";
import { blankDraft, draftFromQuestion, isBlankDraft, toQuestionInput } from "./draft";

const QUESTIONS: QuizQuestion[] = [
  { type: "choice", points: "standard", text: "A?", options: ["a", "b", "c"], correct: 2, time: 20, explanation: "Because." },
  { type: "choice", points: "standard", text: "T?", options: ["True", "False"], correct: 1, time: 10 },
  { type: "multi", points: "double", text: "M?", options: ["a", "b", "c"], correct: [0, 2], time: 25 },
  { type: "text", points: "standard", text: "X?", answers: ["x", "y"], time: 15 },
  { type: "slider", points: "standard", text: "N?", min: 0, max: 100, correct: 40, tolerance: 5, time: 20 },
  { type: "order", points: "standard", text: "O?", items: ["1", "2", "3"], time: 30 },
  { type: "pairs", points: "standard", text: "P?", pairs: [{ left: "a", right: "1" }, { left: "b", right: "2" }], time: 30 },
  { type: "poll", points: "none", text: "V?", options: ["a", "b"], time: 20 },
];

describe("draftFromQuestion", () => {
  it("round-trips every question type through the editor", () => {
    for (const question of QUESTIONS) {
      const draft = draftFromQuestion(1, question);
      const back = validateQuizInput({ title: "T", questions: [toQuestionInput(draft)] });
      assert.ok(back.ok, `${question.type}`);
      assert.deepEqual(back.quiz.questions[0], question);
    }
  });

  it("opens true / false questions as true / false", () => {
    assert.equal(draftFromQuestion(1, QUESTIONS[1] as QuizQuestion).type, "truefalse");
  });
});

describe("isBlankDraft", () => {
  it("is true only for the untouched starter question", () => {
    assert.equal(isBlankDraft(blankDraft(0)), true);
    assert.equal(isBlankDraft({ ...blankDraft(0), text: "Hi" }), false);
    assert.equal(isBlankDraft({ ...blankDraft(0), options: ["", "x", "", ""] }), false);
  });
});
