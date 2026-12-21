"use client";

import { useEffect, useMemo, useState } from "react";
import {
  createEmptyQuestion,
  DEFAULT_QUIZ_SETTINGS,
  validateActivityTotalPoints,
  QUIZ_QUESTION_TYPES,
  type QuizQuestion,
  type QuizQuestionType,
  type QuizSettings
} from "@/lib/lms-workspace";
import { QuizStudentTemplate } from "./QuizStudentTemplate";
import FeedbackDialog from "@/components/FeedbackDialog";
import { WorkspacePreviewNotice } from "./AddActivityModal";
import styles from "./lms-workspace.module.css";
import { LmsPortalLayer } from "./LmsPortalLayer";

const asLines = (value: string) => value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
const textAreaValue = (values: string[]) => values.join("\n");

function QuestionEditor({
  question,
  index,
  onChange,
  onRemove,
  lockQuestionStructure = false
}: {
  question: QuizQuestion;
  index: number;
  onChange: (question: QuizQuestion) => void;
  onRemove: () => void;
  lockQuestionStructure?: boolean;
}) {
  const updateTextList = (value: string, field: "correctAnswers" | "acceptedAnswers") => {
    const list = asLines(value);
    if (question.type === "FILL_BLANK" && field === "correctAnswers") onChange({ ...question, correctAnswers: list });
    if (question.type === "SHORT_ANSWER" && field === "acceptedAnswers") onChange({ ...question, acceptedAnswers: list });
  };

  return (
    <fieldset id={"lms-quiz-question-" + question.id} tabIndex={-1} className="lms-studio-card d-grid gap-3">
      <legend className="visually-hidden">Question {index + 1}</legend>
      <div className={styles.questionHeader}>
        <h3 className={styles.questionTitle}>Question {index + 1}</h3>
        <button type="button" className={styles.questionRemove} onClick={onRemove} disabled={lockQuestionStructure}>Remove</button>
      </div>
      <div className="row g-2">
        <div className="col-12 col-md-7">
          <label className="form-label small fw-semibold">Question type
            <select className="form-select" value={question.type} disabled={lockQuestionStructure}
              onChange={event => {
                const next = createEmptyQuestion(event.target.value as QuizQuestionType, index + 1);
                onChange({ ...next, id: question.id,
                  learningTopic: question.learningTopic,
                  learningObjective: question.learningObjective
                });
              }}>
              {QUIZ_QUESTION_TYPES.map(type => <option key={type.value} value={type.value}>{type.group} — {type.label}</option>)}
            </select>
          </label>
        </div>
        <div className="col-6 col-md-2">
          <label className="form-label small fw-semibold">Points
            <input className="form-control" type="number" min="0.25" max="1000" step="0.25" value={question.points} disabled={lockQuestionStructure}
              onChange={event => onChange({ ...question, points: Number(event.target.value) } as QuizQuestion)} />
          </label>
        </div>
        <div className="col-6 col-md-3">
          <label className="form-label small fw-semibold">Wrong answer deduction
            <input className="form-control" type="number" min="0" max="1000" step="0.25" value={question.negativeMarking ?? 0}
              onChange={event => onChange({ ...question, negativeMarking: Number(event.target.value) } as QuizQuestion)} />
          </label>
        </div>
      </div>
      <label className="form-label small fw-semibold">Question statement
        <textarea className="form-control" rows={2} maxLength={3000} value={question.prompt}
          placeholder={question.type === "FILL_BLANK" ? "Use {dash} where the student should type an answer." : "Write the question prompt…"}
          onChange={event => onChange({ ...question, prompt: event.target.value } as QuizQuestion)} />
        {question.type === "FILL_BLANK" && <small className="text-secondary">Use the literal marker {"{dash}"} for each blank.</small>}
      </label>
      <div className="row g-2">
        <div className="col-12 col-md-5">
          <label className="form-label small fw-semibold">Learning topic
            <input className="form-control" type="text" maxLength={100}
              value={question.learningTopic ?? ""}
              placeholder="e.g. Ohm’s law"
              onChange={event => onChange({ ...question, learningTopic: event.target.value } as QuizQuestion)} />
          </label>
        </div>
        <div className="col-12 col-md-7">
          <label className="form-label small fw-semibold">Learning objective
            <input className="form-control" type="text" maxLength={240}
              value={question.learningObjective ?? ""}
              placeholder="e.g. Apply Ohm’s law to calculate circuit quantities"
              onChange={event => onChange({ ...question, learningObjective: event.target.value } as QuizQuestion)} />
          </label>
        </div>
        <p className="small text-secondary mb-0">
          Optional. Apply consistent labels before students begin. Questions lock after the first attempt so historical scores keep their original topic tags.
        </p>
      </div>

      {(question.type === "SINGLE_CHOICE" || question.type === "MULTIPLE_CHOICE" || question.type === "TRUE_FALSE" || question.type === "IMAGE_CHOICE") && (
        <div className="d-grid gap-2">
          <div className="d-flex justify-content-between align-items-center">
            <strong className="small">{question.type === "MULTIPLE_CHOICE" ? "Answer choices · select all correct" : "Answer choices · select the correct answer"}</strong>
            {question.type !== "TRUE_FALSE" && <button type="button" className="btn btn-sm btn-outline-primary"
              onClick={() => onChange({ ...question, options: [...question.options, { id: question.id + "-option-" + (question.options.length + 1), label: "New option" }] })}>Add choice</button>}
          </div>
          {question.options.map(option => (
            <div className="row g-2 align-items-center" key={option.id}>
              <div className="col-auto">
                <input className="form-check-input" type={question.type === "MULTIPLE_CHOICE" ? "checkbox" : "radio"}
                  name={"correct-" + question.id} aria-label={"Mark " + option.label + " as correct"}
                  checked={question.correctOptionIds.includes(option.id)}
                  onChange={event => onChange({ ...question,
                    correctOptionIds: question.type === "MULTIPLE_CHOICE"
                      ? event.target.checked ? [...question.correctOptionIds, option.id] : question.correctOptionIds.filter(id => id !== option.id)
                      : [option.id]
                  })} />
              </div>
              <div className="col">
                <input className="form-control" value={option.label} aria-label={"Choice " + option.id}
                  onChange={event => onChange({ ...question, options: question.options.map(item => item.id === option.id ? { ...item, label: event.target.value } : item) })} />
              </div>
              {question.type === "IMAGE_CHOICE" && <div className="col-12 col-md-4">
                <input className="form-control form-control-sm" type="url" placeholder="Option image URL (optional)" aria-label="Option image URL"
                  value={option.imageUrl ?? ""} onChange={event => onChange({ ...question, options: question.options.map(item => item.id === option.id ? { ...item, imageUrl: event.target.value } : item) })} />
              </div>}
              {question.type !== "TRUE_FALSE" && <div className="col-auto">
                <button type="button" className="btn btn-sm btn-outline-secondary" aria-label="Remove choice"
                  disabled={question.options.length <= 2} onClick={() => onChange({ ...question,
                    options: question.options.filter(item => item.id !== option.id),
                    correctOptionIds: question.correctOptionIds.filter(id => id !== option.id)
                  })}>×</button>
              </div>}
            </div>
          ))}
        </div>
      )}

      {question.type === "FILL_BLANK" && <label className="form-label small fw-semibold">Expected answers, one per blank (in order)
        <textarea className="form-control" rows={2} value={textAreaValue(question.correctAnswers)}
          onChange={event => updateTextList(event.target.value, "correctAnswers")} />
        <small className="text-secondary">Partial credit can award a fraction for each correct blank.</small>
      </label>}

      {question.type === "SHORT_ANSWER" && <div className="d-grid gap-2">
        <label className="form-label small fw-semibold">Grading method
          <select className="form-select" value={question.gradingMode ?? "MANUAL"}
            onChange={event => onChange({ ...question, gradingMode: event.target.value as "AUTO" | "MANUAL" })}>
            <option value="MANUAL">Manual teacher review</option>
            <option value="AUTO">Automatic exact-answer checking</option>
          </select>
        </label>
        <label className="form-label small fw-semibold">Accepted answers, one per line
          <textarea className="form-control" rows={3} value={textAreaValue(question.acceptedAnswers)}
            onChange={event => updateTextList(event.target.value, "acceptedAnswers")} />
          <small className="text-secondary">Automatic checking ignores letter case and repeated spaces. Add every acceptable wording; otherwise choose manual review.</small>
        </label>
      </div>}

      {question.type === "ESSAY" && <div className="row g-2">
        <div className="col">
          <label className="form-label small fw-semibold">Minimum characters
            <input className="form-control" type="number" min="0" value={question.minCharacters ?? 0}
              onChange={event => onChange({ ...question, minCharacters: Number(event.target.value) })} />
          </label>
        </div>
        <div className="col">
          <label className="form-label small fw-semibold">Maximum characters
            <input className="form-control" type="number" min="100" max="20000" value={question.maxCharacters ?? 5000}
              onChange={event => onChange({ ...question, maxCharacters: Number(event.target.value) })} />
          </label>
        </div>
        <p className="small text-secondary mb-0">Essay responses are marked as pending manual grading.</p>
      </div>}

      {question.type === "MATCHING" && <div className="row g-2">
        <div className="col-md-6">
          <label className="form-label small fw-semibold">Left column, one item per line
            <textarea className="form-control" rows={4} value={textAreaValue(question.leftItems.map(item => item.label))}
              onChange={event => {
                const labels = asLines(event.target.value);
                const leftItems = labels.map((label, itemIndex) => ({ id: question.leftItems[itemIndex]?.id ?? question.id + "-left-" + itemIndex, label }));
                const rightIds = question.rightItems.map(item => item.id);
                onChange({ ...question, leftItems, correctPairs: Object.fromEntries(leftItems.map((item, itemIndex) => [item.id, rightIds[itemIndex] ?? ""])) });
              }} />
          </label>
        </div>
        <div className="col-md-6">
          <label className="form-label small fw-semibold">Right column, one item per line
            <textarea className="form-control" rows={4} value={textAreaValue(question.rightItems.map(item => item.label))}
              onChange={event => {
                const labels = asLines(event.target.value);
                const rightItems = labels.map((label, itemIndex) => ({ id: question.rightItems[itemIndex]?.id ?? question.id + "-right-" + itemIndex, label }));
                onChange({ ...question, rightItems, correctPairs: Object.fromEntries(question.leftItems.map((item, itemIndex) => [item.id, rightItems[itemIndex]?.id ?? ""])) });
              }} />
          </label>
        </div>
        <small className="text-secondary">Pairs are initially matched by line order. Advanced pair editing will follow in the full question-bank workflow.</small>
      </div>}

      {question.type === "ORDERING" && <label className="form-label small fw-semibold">Correct sequence, one item per line
        <textarea className="form-control" rows={4} value={textAreaValue(question.correctOrder.map(id => question.items.find(item => item.id === id)?.label ?? id))}
          onChange={event => {
            const labels = asLines(event.target.value);
            const items = labels.map((label, itemIndex) => ({ id: question.items[itemIndex]?.id ?? question.id + "-item-" + itemIndex, label }));
            onChange({ ...question, items, correctOrder: items.map(item => item.id) });
          }} />
        <small className="text-secondary">The line order is the expected answer order.</small>
      </label>}

      {question.type === "IMAGE_MARKING" && <div className="d-grid gap-2">
        <label className="form-label small fw-semibold">Image URL
          <input className="form-control" type="url" value={question.imageUrl}
            onChange={event => onChange({ ...question, imageUrl: event.target.value })} placeholder="https://…" />
        </label>
        <label className="form-label small fw-semibold">Target marker positions (X,Y percentages), one per line
          <textarea className="form-control" rows={3} value={question.markers.map(marker => marker.x + "," + marker.y).join("\n")}
            onChange={event => {
              const markers = asLines(event.target.value).map((line, markerIndex) => {
                const [x, y] = line.split(",").map(Number);
                return { id: question.markers[markerIndex]?.id ?? question.id + "-marker-" + markerIndex,
                  x: Number.isFinite(x) ? Math.max(0, Math.min(100, x)) : 50,
                  y: Number.isFinite(y) ? Math.max(0, Math.min(100, y)) : 50 };
              });
              onChange({ ...question, markers });
            }} />
        </label>
        <label className="form-label small fw-semibold">Tolerance (%)
          <input className="form-control" type="number" min="0.5" max="25" step="0.5" value={question.tolerancePercent ?? 5}
            onChange={event => onChange({ ...question, tolerancePercent: Number(event.target.value) })} />
        </label>
      </div>}

      {question.type === "RANGE_SLIDER" && <div className="row g-2">
        {(["min", "max", "step", "correctValue", "tolerance"] as const).map(field => (
          <div className="col-6 col-md" key={field}>
            <label className="form-label small fw-semibold">{field === "correctValue" ? "Correct value" : field[0].toUpperCase() + field.slice(1)}
              <input className="form-control" type="number" value={question[field]}
                onChange={event => onChange({ ...question, [field]: Number(event.target.value) })} />
            </label>
          </div>
        ))}
      </div>}

      <label className="form-label small fw-semibold mb-0">Explanation / teaching feedback
        <textarea className="form-control" rows={2} maxLength={3000} value={question.explanation ?? ""}
          onChange={event => onChange({ ...question, explanation: event.target.value })} />
      </label>
    </fieldset>
  );
}

export function QuizBuilderWorkspace({
  title,
  onTitleChange,
  initialQuestions,
  initialSettings,
  isEditing = false,
  initialPreview = false,
  previewOnly = false,
  lockQuestionStructure = false,
  keepPublishedState = false,
  focusQuestionId,
  onClose,
  onSave
}: {
  title: string;
  onTitleChange: (title: string) => void;
  initialQuestions?: QuizQuestion[];
  initialSettings?: QuizSettings;
  isEditing?: boolean;
  initialPreview?: boolean;
  previewOnly?: boolean;
  lockQuestionStructure?: boolean;
  keepPublishedState?: boolean;
  focusQuestionId?: string;
  onClose: () => void;
  onSave: (input: { questions: QuizQuestion[]; settings: QuizSettings; publish: boolean }) => Promise<void>;
}) {
  const [questions, setQuestions] = useState<QuizQuestion[]>(() =>
    initialQuestions?.length ? initialQuestions : [createEmptyQuestion("SINGLE_CHOICE", 1)]);
  const [settings, setSettings] = useState<QuizSettings>(() => ({
    ...DEFAULT_QUIZ_SETTINGS,
    ...(initialSettings ?? {})
  }));
  const [preview, setPreview] = useState(initialPreview);
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState<{ variant: "success" | "error"; title: string; message: string } | null>(null);
  const questionPoints = useMemo(() => questions.reduce((sum, question) => sum + question.points, 0), [questions]);
  const updateSettings = (patch: Partial<QuizSettings>) => setSettings(current => ({ ...current, ...patch }));
  const updateQuestion = (question: QuizQuestion) => setQuestions(current => current.map(item => item.id === question.id ? question : item));

  useEffect(() => {
    if (!focusQuestionId || preview) return;
    const target = document.getElementById("lms-quiz-question-" + focusQuestionId);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    target?.focus({ preventScroll: true });
  }, [focusQuestionId, preview]);

  async function save(publish: boolean) {
    if (saving) return;
    if (!title.trim()) {
      setDialog({ variant: "error", title: "Quiz could not be saved", message: "Enter a quiz title before saving." });
      return;
    }
    const scoreValidation = validateActivityTotalPoints("QUIZ", questions);
    if (!scoreValidation.valid) {
      setDialog({
        variant: "error",
        title: "Quiz could not be saved",
        message: "The quiz must have a positive total score."
      });
      return;
    }
    if (lockQuestionStructure) {
      const original = initialQuestions ?? [];
      const originalById = new Map(original.map(question => [question.id, question]));
      const structureChanged = questions.length !== original.length || questions.some(question => {
        const prior = originalById.get(question.id);
        return !prior || prior.type !== question.type || prior.points !== question.points;
      });
      if (structureChanged) {
        setDialog({ variant: "error", title: "Quiz structure is protected",
          message: "After student attempts exist, keep the same question count, question types, and point values. You can still revise wording, choices, answer keys, and explanations for future attempts." });
        return;
      }
    }
    if (questions.some(question => !question.prompt.trim())) {
      setDialog({
        variant: "error",
        title: "Quiz could not be saved",
        message: "Complete every question prompt before saving the quiz."
      });
      return;
    }
    setSaving(true);
    setDialog(null);
    try {
      await onSave({ questions, settings, publish });
      setDialog({
        variant: "success",
        title: publish ? "Quiz published" : "Quiz draft saved",
        message: publish
          ? "The quiz and its server-side grading configuration are saved and available to enrolled students."
          : "The quiz configuration and answer key are saved securely. You can return to this draft and continue editing."
      });
    } catch (cause) {
      setDialog({
        variant: "error",
        title: "Quiz could not be saved",
        message: cause instanceof Error ? cause.message : "Check the quiz and try again."
      });
    } finally {
      setSaving(false);
    }
  }

  if (preview) {
    return <LmsPortalLayer lockScroll>
      <div className={`${styles.workspace} ${styles.studioFullscreen}`}>
      <div className="d-flex justify-content-between align-items-center gap-2 mb-3">
        <div><p className="lms-eyebrow mb-1">STUDENT PREVIEW</p><h3 className="h5 mb-0">{title}</h3></div>
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => previewOnly ? onClose() : setPreview(false)}>
          {previewOnly ? "Close preview" : "← Back to builder"}
        </button>
      </div>
      <QuizStudentTemplate title={title} questions={questions} settings={settings} onExit={() => previewOnly ? onClose() : setPreview(false)} />
      </div>
    </LmsPortalLayer>;
  }

  return (
    <LmsPortalLayer lockScroll>
      <div className={`${styles.workspace} ${styles.studioFullscreen}`}>
      <div className="lms-studio-shell">
        <div className="lms-studio-header">
          <div className={styles.quizHeaderMain}>
            <p className="lms-eyebrow mb-0">{isEditing ? "EDIT QUIZ" : "CREATE QUIZ"}</p>
            <input type="text" value={title} maxLength={120} aria-label="Quiz title"
              onChange={event => onTitleChange(event.target.value)}
              placeholder="Enter quiz title..." className={styles.quizTitleInput} />
            <span className={styles.quizSummary}>{questions.length} question(s) · {questionPoints.toFixed(1)} total points</span>
          </div>
          <div className="d-flex gap-2 flex-wrap">
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onClose} disabled={saving}>Close editor</button>
            <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => setPreview(true)}
              disabled={!questions.length || questions.some(question => !question.prompt.trim())}>Preview student view →</button>
            {lockQuestionStructure
              ? <button type="button" className="btn btn-primary btn-sm" disabled={saving || !questions.length || questions.some(question => !question.prompt.trim())}
                  onClick={() => void save(Boolean(keepPublishedState))}>{saving ? "Saving…" : "Save changes"}</button>
              : <>
                  <button type="button" className="btn btn-outline-primary btn-sm" disabled={saving || !questions.length || questions.some(question => !question.prompt.trim())}
                    onClick={() => void save(false)}>{saving ? "Saving…" : "Save draft"}</button>
                  <button type="button" className="btn btn-primary btn-sm" disabled={saving || !questions.length || questions.some(question => !question.prompt.trim())}
                    onClick={() => void save(true)}>{saving ? "Saving…" : "Publish quiz"}</button>
                </>}
          </div>
        </div>
        <WorkspacePreviewNotice>
          Quiz settings and answer keys are saved through the teacher-only LMS API. Objective and automatic short-answer responses are scored by the server; manual-mode short answers and essays remain pending instructor review.
        </WorkspacePreviewNotice>
        {lockQuestionStructure && <div className="alert alert-info small mb-0" role="status">
          Previous and in-progress attempts keep their original question, answer-key, and scoring snapshots. Revisions apply to future attempts. Question count, question type, and point values are locked to protect existing grade records.
        </div>}
        <div className="lms-studio-grid">
          <section className="d-grid gap-3" aria-label="Quiz questions">
            {questions.map((question, index) => (
              <QuestionEditor key={question.id} question={question} index={index}
                lockQuestionStructure={lockQuestionStructure}
                onChange={updateQuestion}
                onRemove={() => setQuestions(current => current.filter(item => item.id !== question.id))} />
            ))}
            <div className="d-flex flex-wrap gap-2">
              <button type="button" className="btn btn-outline-primary" disabled={lockQuestionStructure || questions.length >= 50}
                onClick={() => setQuestions(current => [...current, { ...createEmptyQuestion("SINGLE_CHOICE", current.length + 1), id: "question-" + crypto.randomUUID() }])}>
                Add Question
              </button>
            </div>
          </section>
          <aside className="lms-studio-card d-grid gap-3" aria-label="Quiz engine settings">
            <div><p className="lms-eyebrow mb-1">DELIVERY</p><h4 className="h6 mb-0">Quiz controls</h4></div>
            <label className="form-label small fw-semibold mb-0">Time limit (minutes)
              <input className="form-control" type="number" min="1" max="360"
                value={settings.timeLimitSeconds === null ? "" : settings.timeLimitSeconds / 60}
                onChange={event => updateSettings({ timeLimitSeconds: event.target.value ? Number(event.target.value) * 60 : null })} placeholder="No time limit" />
            </label>
            <label className="form-check">
              <input className="form-check-input" type="checkbox" checked={settings.hideTimer}
                onChange={event => updateSettings({ hideTimer: event.target.checked })} />
              <span className="form-check-label">Hide timer in student view</span>
            </label>
            <label className="form-label small fw-semibold mb-0">Display mode
              <select className="form-select" value={settings.displayMode} onChange={event => updateSettings({ displayMode: event.target.value as QuizSettings["displayMode"] })}>
                <option value="SINGLE">Single question</option><option value="FULL_PAGE">Full page</option>
              </select>
            </label>
            <label className="form-check">
              <input className="form-check-input" type="checkbox" checked={settings.allowBacktracking}
                onChange={event => updateSettings({ allowBacktracking: event.target.checked })} />
              <span className="form-check-label">Allow Previous / backtracking</span>
            </label>
            <hr className="my-0" />
            <div><p className="lms-eyebrow mb-1">QUESTION SELECTION</p>
              <label className="form-check mb-2">
                <input className="form-check-input" type="checkbox" checked={settings.randomizeQuestions}
                  onChange={event => updateSettings({ randomizeQuestions: event.target.checked })} />
                <span className="form-check-label">Randomize question order</span>
              </label>
              <label className="form-check mb-2">
                <input className="form-check-input" type="checkbox" checked={settings.shuffleChoices}
                  onChange={event => updateSettings({ shuffleChoices: event.target.checked })} />
                <span className="form-check-label">Shuffle answer choices</span>
              </label>
              <label className="form-label small fw-semibold mb-0">Draw from question pool
                <input className="form-control" type="number" min="1" max={Math.max(1, questions.length)}
                  value={settings.questionPoolSize ?? ""} placeholder={"All " + questions.length + " questions"}
                  onChange={event => updateSettings({ questionPoolSize: event.target.value ? Number(event.target.value) : null })} />
              </label>
            </div>
            <hr className="my-0" />
            <div><p className="lms-eyebrow mb-1">FEEDBACK & SCORING</p>
              <label className="form-label small fw-semibold">Feedback mode
                <select className="form-select" value={settings.feedbackMode} onChange={event => updateSettings({ feedbackMode: event.target.value as QuizSettings["feedbackMode"] })}>
                  <option value="AFTER_SUBMIT">After complete submission</option><option value="INSTANT_REVEAL">Instant reveal</option>
                  {settings.feedbackMode === "RETRY" && <option value="RETRY">Retry mode (preserve existing setting)</option>}
                </select>
              </label>
              <label className="form-check mb-2">
                <input className="form-check-input" type="checkbox" checked={settings.releaseAnswers}
                  onChange={event => updateSettings({ releaseAnswers: event.target.checked })} />
                <span className="form-check-label">Release correct answers and explanations after submission</span>
                <small className="d-block text-secondary">turn this on after grading to release review later; leave it off to keep answer keys hidden.</small>
              </label>
              <label className="form-label small fw-semibold">Allowed attempts
                <input className="form-control" type="number" min="1" max="20" value={settings.maxAttempts}
                  onChange={event => updateSettings({ maxAttempts: Number(event.target.value) })} />
              </label>
              <label className="form-label small fw-semibold">Passing score (%)
                <input className="form-control" type="number" min="0" max="100" value={settings.passPercent}
                  onChange={event => updateSettings({ passPercent: Number(event.target.value) })} />
              </label>
              <label className="form-check mb-2">
                <input className="form-check-input" type="checkbox" checked={settings.partialCredit}
                  onChange={event => updateSettings({ partialCredit: event.target.checked })} />
                <span className="form-check-label">Allow partial / fractional scoring</span>
              </label>
              <label className="form-label small fw-semibold mb-0">Default wrong-answer deduction
                <input className="form-control" type="number" min="0" max="1" step="0.05" value={settings.defaultNegativeMarking}
                  onChange={event => updateSettings({ defaultNegativeMarking: event.target.value === "" ? 0 : Number(event.target.value) })} />
                <small className="text-secondary">Use 0–1 as a fraction of each question&apos;s points. For example, 0.25 deducts 25% of that question&apos;s points for an incorrect answer.</small>
              </label>
            </div>
          </aside>
        </div>
      </div>
      <FeedbackDialog open={Boolean(dialog)} variant={dialog?.variant ?? "error"}
        title={dialog?.title ?? ""} message={dialog?.message ?? ""}
        onClose={() => setDialog(null)} />
      </div>
    </LmsPortalLayer>
  );
}
