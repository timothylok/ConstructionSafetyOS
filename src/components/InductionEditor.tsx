"use client";

import { useState } from "react";

interface Section { title: string; body: string; mediaUrl?: string }
interface Question { prompt: string; options: string[]; correctIndex: number }
export interface EditorInitial {
  passMark: number; expiryMonths: number | null; declaration: string; sections: Section[]; questions: Question[];
}

/** Structured editor. Serialises the whole draft to JSON in a hidden input for the server action. */
export default function InductionEditor({ initial, action }: { initial: EditorInitial; action: (fd: FormData) => void | Promise<void> }) {
  const [sections, setSections] = useState<Section[]>(initial.sections.length ? initial.sections : [{ title: "", body: "" }]);
  const [questions, setQuestions] = useState<Question[]>(initial.questions);
  const [passMark, setPassMark] = useState(initial.passMark);
  const [expiry, setExpiry] = useState<string>(initial.expiryMonths ? String(initial.expiryMonths) : "");
  const [declaration, setDeclaration] = useState(initial.declaration);

  const payload = JSON.stringify({
    passMark, expiryMonths: expiry ? Number(expiry) : null, declaration,
    sections: sections.map((s) => ({ title: s.title, body: s.body, ...(s.mediaUrl ? { mediaUrl: s.mediaUrl } : {}) })),
    questions,
  });

  const setSec = (i: number, patch: Partial<Section>) => setSections(sections.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const setQ = (i: number, patch: Partial<Question>) => setQuestions(questions.map((q, j) => (j === i ? { ...q, ...patch } : q)));

  return (
    <form action={action} className="flex flex-col gap-6">
      <input type="hidden" name="payload" value={payload} />
      {sections.map((s, i) => (
        <div key={i} className="card flex flex-col gap-2">
          <div className="flex justify-between"><h3 className="font-bold">Section {i + 1}</h3>
            {sections.length > 1 && <button type="button" className="btn" onClick={() => setSections(sections.filter((_, j) => j !== i))}>Remove</button>}
          </div>
          <input className="input" placeholder="Title" aria-label={`Section ${i + 1} title`} value={s.title} onChange={(e) => setSec(i, { title: e.target.value })} />
          <textarea className="input py-3" rows={5} placeholder="Content" aria-label={`Section ${i + 1} content`} value={s.body} onChange={(e) => setSec(i, { body: e.target.value })} />
          <input className="input" placeholder="Video or image link (optional)" aria-label={`Section ${i + 1} link`} value={s.mediaUrl ?? ""} onChange={(e) => setSec(i, { mediaUrl: e.target.value })} />
        </div>
      ))}
      <button type="button" className="btn w-fit" onClick={() => setSections([...sections, { title: "", body: "" }])}>Add section</button>

      <h3 className="text-xl font-bold">Quiz</h3>
      {questions.map((q, i) => (
        <div key={i} className="card flex flex-col gap-2">
          <div className="flex justify-between"><h4 className="font-bold">Question {i + 1}</h4>
            <button type="button" className="btn" onClick={() => setQuestions(questions.filter((_, j) => j !== i))}>Remove</button>
          </div>
          <input className="input" placeholder="Question" aria-label={`Question ${i + 1}`} value={q.prompt} onChange={(e) => setQ(i, { prompt: e.target.value })} />
          {q.options.map((o, j) => (
            <div key={j} className="flex items-center gap-2">
              <input type="radio" aria-label={`Option ${j + 1} is correct`} checked={q.correctIndex === j} onChange={() => setQ(i, { correctIndex: j })} className="h-6 w-6" />
              <input className="input" placeholder={`Option ${j + 1}`} aria-label={`Question ${i + 1} option ${j + 1}`} value={o}
                onChange={(e) => setQ(i, { options: q.options.map((x, k) => (k === j ? e.target.value : x)) })} />
            </div>
          ))}
          {q.options.length < 6 && <button type="button" className="btn w-fit" onClick={() => setQ(i, { options: [...q.options, ""] })}>Add option</button>}
          <p className="muted">Select the radio button beside the correct answer.</p>
        </div>
      ))}
      <button type="button" className="btn w-fit" onClick={() => setQuestions([...questions, { prompt: "", options: ["", ""], correctIndex: 0 }])}>Add question</button>

      <div className="card flex flex-col gap-3">
        <label className="label" htmlFor="passMark">Pass mark (%)</label>
        <input id="passMark" type="number" min={0} max={100} className="input" value={passMark} onChange={(e) => setPassMark(Number(e.target.value))} />
        <label className="label" htmlFor="expiry">Re-induct after (months, blank = never)</label>
        <input id="expiry" type="number" min={1} max={120} className="input" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
        <label className="label" htmlFor="decl">Declaration workers sign</label>
        <textarea id="decl" className="input py-3" rows={2} value={declaration} onChange={(e) => setDeclaration(e.target.value)} />
      </div>
      <button className="btn btn-primary" type="submit" name="intent" value="save">Save draft</button>
    </form>
  );
}
