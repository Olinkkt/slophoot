"use client";

import { FileText, Loader2, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { GoldButton } from "@/components/stage";
import type { QuizInput } from "@/shared/events";

const FIELD = "h-11 w-full rounded border-2 border-line bg-white px-3 text-base text-sh-ink placeholder:text-[#767676]";
const MAX_FILES = 5;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const ACCEPT = ".pdf,.pptx,.docx,.txt,.md";
const LANGUAGE_OPTIONS = [
  ["auto", "Same as the material"],
  ["English", "English"],
  ["Czech", "Czech"],
  ["Slovak", "Slovak"],
  ["German", "German"],
  ["Spanish", "Spanish"],
  ["French", "French"],
] as const;

type Status = { enabled: boolean; needsCode: boolean };

type Props = {
  onGenerated: (quiz: QuizInput, dropped: number) => void;
};

function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AiPanel({ onGenerated }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [topic, setTopic] = useState("");
  const [count, setCount] = useState("10");
  const [difficulty, setDifficulty] = useState("medium");
  const [language, setLanguage] = useState("auto");
  const [code, setCode] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/quizzes/generate")
      .then((response) => (response.ok ? (response.json() as Promise<Status>) : null))
      .then((body) => {
        if (!cancelled) {
          setStatus(body ?? { enabled: false, needsCode: false });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStatus({ enabled: false, needsCode: false });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Hidden until the server says it has an API key, so nobody sees a button that can't work.
  if (!status?.enabled) {
    return null;
  }

  const addFiles = (picked: FileList | null) => {
    if (!picked) {
      return;
    }
    const next = [...files];
    for (const file of Array.from(picked)) {
      if (next.length >= MAX_FILES) {
        setError(`At most ${MAX_FILES} files.`);
        break;
      }
      if (file.size > MAX_FILE_BYTES) {
        setError(`${file.name} is over ${megabytes(MAX_FILE_BYTES)}.`);
        continue;
      }
      if (next.reduce((sum, other) => sum + other.size, file.size) > MAX_TOTAL_BYTES) {
        setError(`Files can be ${megabytes(MAX_TOTAL_BYTES)} in total.`);
        continue;
      }
      if (!next.some((other) => other.name === file.name && other.size === file.size)) {
        next.push(file);
      }
    }
    setFiles(next);
    if (fileInput.current) {
      fileInput.current.value = "";
    }
  };

  const generate = async () => {
    if (busy) {
      return;
    }
    if (!topic.trim() && files.length === 0) {
      setError("Enter a topic or add a file.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("topic", topic);
      form.set("count", count);
      form.set("difficulty", difficulty);
      form.set("language", language);
      for (const file of files) {
        form.append("files", file);
      }

      const response = await fetch("/api/quizzes/generate", {
        method: "POST",
        // Sent as a header so the server can check it before it reads the files.
        headers: status.needsCode ? { "x-ai-code": encodeURIComponent(code) } : {},
        body: form,
      });
      const body = (await response.json().catch(() => null)) as
        | { quiz?: QuizInput; dropped?: number; error?: string }
        | null;
      if (!response.ok || !body?.quiz) {
        setError(body?.error ?? "The AI couldn’t make a quiz this time. Try again.");
        return;
      }
      onGenerated(body.quiz, body.dropped ?? 0);
    } catch {
      setError("Couldn’t reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="ai-heading"
      className="flex flex-col gap-3 rounded-md bg-white p-4 text-sh-ink shadow-[0_4px_0_var(--sh-navy)]"
    >
      <h2 id="ai-heading" className="flex items-center gap-2 text-xl font-black text-sh-blue">
        <Sparkles aria-hidden="true" size={22} /> Make a quiz with AI
      </h2>
      <p className="text-sm font-normal">
        Describe a topic, or add your slides and notes. You can edit every question before saving.
      </p>

      <label className="flex flex-col gap-1 text-sm">
        Topic or focus
        <textarea
          className="min-h-20 rounded border-2 border-line bg-white p-3 text-base text-sh-ink placeholder:text-[#767676]"
          placeholder="e.g. The French Revolution, for 8th grade"
          maxLength={500}
          value={topic}
          disabled={busy}
          onChange={(event) => {
            setTopic(event.target.value);
          }}
        />
      </label>

      <div>
        <button
          type="button"
          className="flex h-11 w-full items-center justify-center gap-2 rounded border-2 border-dashed border-sh-blue text-sh-blue disabled:opacity-50"
          disabled={busy || files.length >= MAX_FILES}
          onClick={() => fileInput.current?.click()}
        >
          <FileText aria-hidden="true" size={18} /> Add slides or notes (PDF, PPTX, DOCX, TXT)
        </button>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept={ACCEPT}
          className="sr-only"
          aria-label="Add files"
          tabIndex={-1}
          onChange={(event) => {
            addFiles(event.target.files);
          }}
        />
        {files.length > 0 ? (
          <ul className="mt-2 flex flex-col gap-1">
            {files.map((file) => (
              <li
                key={`${file.name}-${file.size}`}
                className="flex items-center justify-between gap-2 rounded bg-[#eef3f7] px-3 py-1 text-sm font-normal"
              >
                <span className="truncate">
                  {file.name} <span className="text-[#555]">({megabytes(file.size)})</span>
                </span>
                <button
                  type="button"
                  className="grid size-7 place-items-center rounded"
                  aria-label={`Remove ${file.name}`}
                  disabled={busy}
                  onClick={() => {
                    setFiles((current) => current.filter((other) => other !== file));
                  }}
                >
                  <X aria-hidden="true" size={16} />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm">
          Questions
          <input
            type="number"
            inputMode="numeric"
            min={3}
            max={20}
            className={FIELD}
            value={count}
            disabled={busy}
            onChange={(event) => {
              setCount(event.target.value);
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Difficulty
          <select
            className={FIELD}
            value={difficulty}
            disabled={busy}
            onChange={(event) => {
              setDifficulty(event.target.value);
            }}
          >
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Language
          <select
            className={FIELD}
            value={language}
            disabled={busy}
            onChange={(event) => {
              setLanguage(event.target.value);
            }}
          >
            {LANGUAGE_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {status.needsCode ? (
        <label className="flex flex-col gap-1 text-sm">
          Access code
          <input
            type="password"
            autoComplete="off"
            className={FIELD}
            value={code}
            disabled={busy}
            onChange={(event) => {
              setCode(event.target.value);
            }}
          />
        </label>
      ) : null}

      <GoldButton
        type="button"
        className="sh-gold-join"
        disabled={busy}
        onClick={() => {
          void generate();
        }}
      >
        {busy ? (
          <span className="flex items-center gap-2">
            <Loader2 aria-hidden="true" size={22} className="animate-spin motion-reduce:animate-none" /> Writing questions…
          </span>
        ) : (
          "Generate quiz"
        )}
      </GoldButton>
      {busy ? (
        <p role="status" className="text-center text-sm font-normal">
          This can take up to a minute, longer with big files.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-center text-sm text-sh-error">
          {error}
        </p>
      ) : null}
    </section>
  );
}
