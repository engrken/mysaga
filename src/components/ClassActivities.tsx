"use client";
import FeedbackDialog from "./FeedbackDialog";

import { FormEvent, useEffect, useRef, useState } from "react";
import { StudentR2Uploader } from "@/components/StudentR2Uploader";
import { TeacherSubmissionViewer } from "@/components/TeacherSubmissionViewer";
import { ActivityRichEditor } from "@/components/ActivityRichEditor";
import { AddActivityModal } from "@/components/lms/AddActivityModal";
import { QuizBuilderWorkspace } from "@/components/lms/QuizBuilderWorkspace";
import { LessonEditorWorkspace } from "@/components/lms/LessonEditorWorkspace";
import { DocumentAttachmentViewer, safeExternalAttachmentUrl } from "@/components/lms/DocumentAttachmentViewer";
import { containsExternalStorageLink } from "@/lib/drive-link";
import { AssignmentEditorWorkspace } from "@/components/lms/AssignmentEditorWorkspace";
import { ResourceEditorWorkspace } from "@/components/lms/ResourceEditorWorkspace";
import { ActivityListItem } from "@/components/lms/ActivityListItem";
import styles from "./lms/lms-workspace.module.css";
import type { ActivityStudioDraft } from "@/components/lms/ActivityStudioWorkspace";
import type { LessonAttachment } from "@/lib/lms-workspace";
import type { ContentImageDraft } from "@/lib/content-images";
import { LmsStudentActivities } from "@/components/lms/LmsStudentActivities";
import { LiveQuizTeaser } from "@/components/lms/LiveQuizTeaser";
import { LiveQuizHostLauncher } from "@/components/lms/LiveQuizClient";
import { RubricGradingPanel } from "@/components/lms/RubricGradingPanel";
import { RubricReadOnly } from "@/components/lms/RubricReadOnly";
import { LmsQuizItemAnalysis } from "@/components/lms/LmsQuizItemAnalysis";
import { createDefaultActivityRubric, type ActivityRubricConfig, type ActivityRubricEvaluation } from "@/lib/activity-rubric";
import {
  DEFAULT_QUIZ_SETTINGS,
  estimateReadMinutes,
  type LessonDocument,
  type LessonMediaConfig,
  type QuizQuestion,
  type QuizSettings,
  needsManualQuizGrading
} from "@/lib/lms-workspace";
import { activitiesExplorationOnly, activitiesPublishEnabled, activitiesReadOnly, activitiesStudentReadOnly } from "@/lib/activity-feature-flags.client";

type ClassInfo = { id: string; code: string; title: string; term: string; academicYear: string; gradeStatus: string; teacher: { fullName: string } };
type CategoryOption = { id: string; label: string };
type QuestionType = "MULTIPLE_CHOICE" | "TRUE_FALSE" | "ESSAY" | "SHORT_ANSWER";
type LessonPage = { id: string; title: string; content: string; nextPageId: string | null; branches: { label: string; targetPageId: string }[] };
type Attachment = { pathname: string; filename: string; contentType: string; size: number };
type InlineQuestion = { type: QuestionType; prompt: string; choices: string; answer: string; answerText: string; points: string };
type Question = { id: string; type: QuestionType; prompt: string; options: string[]; answer?: number; answerText?: string; points: number };
type BankQuestionItem = Pick<Question, "id" | "prompt" | "type" | "points"> & { topic: string | null };
type StorageProvider = "GOOGLE_DRIVE" | "CLOUDFLARE_R2" | "EXTERNAL_LINK";
type SubmissionAttachment = { id: string; storageProvider: StorageProvider;
  fileUrl: string | null; fileName: string; fileSize: number; mimeType: string; createdAt: string };
type Submission = { id: string; text: string | null; driveUrl: string | null; files?: Attachment[];
  attachments?: SubmissionAttachment[];
  storageProvider?: StorageProvider | null; fileUrl?: string | null;
  fileName?: string | null; fileSize?: number | null; mimeType?: string | null; offline?: boolean;
  points: number | null; feedback: string | null; submittedAt: string; graded?: boolean; gradedAt?: string | null;
  rubricEvaluation?: ActivityRubricEvaluation | null;
  answers?: Record<string, string | number> };
type TeacherSubmission = Submission & { id: string; enrollment: { id: string; studentName: string; studentNumber: string | null } };
type RosterStudent = { id: string; studentName: string; studentNumber: string | null };
type QuizAttempt = { id: string; enrollmentId: string; attemptNumber: number; answers: Record<string, string | number>;
  points: number | null; feedback: string | null; manualGrades?: Record<string, number>; startedAt: string; submittedAt: string | null;
  gradedAt: string | null; enrollment: { studentName: string; studentNumber: string | null } };
type QuizStats = { title: string; attempts: number; gradedAttempts: number; students: number; classAverage: number | null;
  maxScore: number; distribution: { range: string; count: number }[];
  questions: { id: string; prompt: string; type: QuestionType; attempts: number; discriminationAttempts: number; facilityIndex: number | null;
    standardDeviation: number; discriminationIndex: number | null }[] };
type LmsPersistedQuestion = {
  id: string;
  questionType: string;
  prompt: string;
  points: number;
  configJson: Record<string, unknown>;
};
type LmsPersistedAttempt = {
  id: string;
  attemptNumber: number;
  startedAt: string;
  submittedAt: string | null;
  scoreRaw: number | null;
  questionSnapshot?: unknown;
  status: string;
  student: { id: string; fullName: string; studentNumber: string | null };
  enrollment: { id: string; studentName: string; studentNumber: string | null } | null;
  responses: Array<{
    id: string;
    questionId: string;
    studentAnswerJson: unknown;
    pointsEarned: number | null;
    instructorFeedback: string | null;
  }>;
};
type LmsPersistedActivity = {
  id: string;
  type: "QUIZ" | "LESSON";
  title: string;
  assessedScoreCount?: number;
  studentAttemptCount?: number;
  lessonProgressCount?: number;
  orderIndex: number;
  isPublished: boolean;
  practice: boolean;
  categoryId: string | null;
  itemWeight: number | null;
  availableAt: string | null;
  dueAt: string | null;
  moduleId: string;
  quiz: ( {
    id: string;
    timeLimitMinutes: number | null;
    hideTimer: boolean;
    displayMode: "SINGLE" | "FULL";
    preventBacktracking: boolean;
    randomizeQuestions: boolean;
    shuffleChoices: boolean;
    questionPoolSize: number | null;
    feedbackMode: "DEFAULT" | "INSTANT" | "RETRY";
    releaseAnswers: boolean;
    passThresholdPercent: number;
    partialCredit: boolean;
    maxAttempts: number;
    gradingMethod: string;
    negativeMarkingFactor: number;
    questions: LmsPersistedQuestion[];
    attempts: LmsPersistedAttempt[];
  } ) | null;
  lesson: ({
    id: string;
    content: string;
    videoType: string | null;
    videoUrl: string | null;
    videoDuration: number | null;
    videoPosterUrl: string | null;
    isPreview: boolean;
    isLocked: boolean;
    prerequisiteId: string | null;
    completionTrigger: "MANUAL" | "SCROLL_90" | "VIDEO_COMPLETE";
    attachments: Array<{
      id: string;
      fileName: string;
      fileKey: string | null;
      fileUrl: string | null;
      driveFileId: string | null;
      storageProvider: StorageProvider;
      fileType: string;
      fileSize: number;
    }>;
  }) | null;
};
type LmsPersistedModule = {
  id: string;
  title: string;
  description: string | null;
  orderIndex: number;
  classId: string;
  activities: LmsPersistedActivity[];
};

type LmsManualGradingTarget = {
  quizId: string;
  activityTitle: string;
  attempt: LmsPersistedAttempt;
  questions: LmsPersistedQuestion[];
};
type LmsAttemptReviewTarget = {
  activityTitle: string;
  attempt: LmsPersistedAttempt;
  questions: LmsPersistedQuestion[];
};

type Activity = {
  id: string; title: string; kind: "QUIZ" | "ASSIGNMENT" | "RESOURCE" | "LESSON"; topic?: string | null;
  instructions: string; maxScore: number; status: "DRAFT" | "OPEN" | "CLOSED"; practice: boolean;
  dueAt: string | null; publishAt?: string | null; availableAt?: string | null; materialUrl?: string | null; attachments?: LessonAttachment[]; categoryId?: string | null;
  itemWeight?: number | null; questions?: Question[]; lessonPages?: LessonPage[];
  gradingMode?: "POINTS" | "RUBRIC"; rubric?: ActivityRubricConfig | null; rubricLockedAt?: string | null;
  timeLimitMinutes?: number | null; attemptsAllowed?: number; gradingMethod?: string; releaseGrade?: boolean;
  releaseAnswers?: boolean; attempts?: { id: string; attemptNumber: number; startedAt: string;
    submittedAt: string | null; points: number | null; graded: boolean; feedback?: string | null }[];
  attemptsRemaining?: number; submission?: Submission | null; subject?: ClassInfo;
  assessedScoreCount?: number;
  _count?: { submissions: number; quizAttempts?: number };
};
const activityLabels = { ASSIGNMENT: "Assignment", QUIZ: "Quiz", RESOURCE: "Resource", LESSON: "Lesson" };
const teacherPath = "/api/teacher/activities";
const studentPath = "/api/student/activities";
const formatDate = (value: string) => new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila"
}).format(new Date(value));
function dateInput(value?: string | null) {
  return value ? new Date(new Date(value).getTime() + 8 * 3600000).toISOString().slice(0, 16) : "";
}
function learningAssessmentTarget(categoryId: string | null | undefined, practice: boolean, categories: CategoryOption[]) {
  if (practice) return "Practice only";
  if (!categoryId) return "Assessment target not selected";
  const category = categories.find(item => item.id === categoryId);
  return category ? `Record Scores in ${category.label}` : "Assessment category unavailable";
}

function legacyQuizQuestionToEditor(question: Question): QuizQuestion {
  const base = { id: question.id, prompt: question.prompt, points: question.points };
  if (question.type === "ESSAY") return { ...base, type: "ESSAY" };
  if (question.type === "SHORT_ANSWER") {
    return { ...base, type: "SHORT_ANSWER", acceptedAnswers: [question.answerText ?? ""] };
  }
  const labels = question.type === "TRUE_FALSE" ? ["True", "False"] : question.options;
  const options = labels.map((label, index) => ({ id: `${question.id}-option-${index + 1}`, label }));
  const correctOption = options[question.answer ?? 0];
  return {
    ...base,
    type: question.type === "TRUE_FALSE" ? "TRUE_FALSE" : "MULTIPLE_CHOICE",
    options,
    correctOptionIds: correctOption ? [correctOption.id] : []
  };
}

function legacyQuizQuestionFromEditor(question: QuizQuestion): InlineQuestion {
  if (question.type === "ESSAY") {
    return { type: "ESSAY", prompt: question.prompt, choices: "", answer: "1", answerText: "", points: String(question.points) };
  }
  if (question.type === "SHORT_ANSWER") {
    const accepted = question.acceptedAnswers.map(value => value.trim()).filter(Boolean);
    if (!accepted.length) throw new Error(`Add an accepted answer for “${question.prompt}”.`);
    if (accepted.length > 1) throw new Error("Legacy quizzes support one expected short answer per question. Use an LMS Quiz for multiple accepted answers.");
    return { type: "SHORT_ANSWER", prompt: question.prompt, choices: "", answer: "1", answerText: accepted[0], points: String(question.points) };
  }
  if (question.type === "TRUE_FALSE" || question.type === "SINGLE_CHOICE" || question.type === "MULTIPLE_CHOICE") {
    const options = question.type === "TRUE_FALSE" ? ["True", "False"] : question.options.map(option => option.label);
    const answerIndex = options.findIndex((_, index) => question.correctOptionIds.includes(question.options[index]?.id ?? ""));
    return {
      type: question.type === "TRUE_FALSE" ? "TRUE_FALSE" : "MULTIPLE_CHOICE",
      prompt: question.prompt,
      choices: options.join("\n"),
      answer: String(Math.max(1, answerIndex + 1)),
      answerText: "",
      points: String(question.points)
    };
  }
  throw new Error(`The legacy quiz format cannot store the “${question.type}” question type. Convert this quiz to a new LMS Quiz to use that question type.`);
}

function legacyQuizSettings(activity?: Activity): QuizSettings {
  return {
    ...DEFAULT_QUIZ_SETTINGS,
    timeLimitSeconds: activity?.timeLimitMinutes ? activity.timeLimitMinutes * 60 : null,
    maxAttempts: activity?.attemptsAllowed ?? 1
  };
}


async function request(url: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(url, { signal, cache: "no-store", ...(body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  } : {}) });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || "Could not load or save this learning item. Try again.");
  return data;
}

const baseDraft = {
  kind: "ASSIGNMENT" as Activity["kind"], title: "", topic: "", instructions: "", practice: false,
  categoryId: "", due: "", opens: "", materialUrl: "", attachments: [] as LessonAttachment[], maxScore: "20", itemWeight: "", questionIds: [] as string[],
  gradingMode: "POINTS" as ActivityStudioDraft["gradingMode"], rubric: createDefaultActivityRubric(), rubricLocked: false,
  inline: [] as InlineQuestion[], timeLimitMinutes: "", attemptsAllowed: "1", gradingMethod: "HIGHEST",
  releaseGrade: true, releaseAnswers: false,
  lessonPages: [{ id: "page-1", title: "Introduction", content: "<p></p>", nextPageId: null, branches: [] }] as LessonPage[]
};

function persistedQuizQuestion(question: LmsPersistedQuestion): QuizQuestion {
  return {
    ...question.configJson,
    id: question.id,
    type: question.questionType,
    prompt: question.prompt,
    points: question.points
  } as QuizQuestion;
}

function attemptQuizQuestions(
  attempt: LmsPersistedAttempt,
  fallback: LmsPersistedQuestion[]
): LmsPersistedQuestion[] {
  if (!Array.isArray(attempt.questionSnapshot)) return fallback;
  const questions: LmsPersistedQuestion[] = [];
  for (const value of attempt.questionSnapshot) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const question = value as Record<string, unknown>;
    if (typeof question.id !== "string" ||
        typeof question.questionType !== "string" ||
        typeof question.prompt !== "string" ||
        typeof question.points !== "number" ||
        !question.configJson || typeof question.configJson !== "object" ||
        Array.isArray(question.configJson)) continue;
    questions.push({
      id: question.id,
      questionType: question.questionType,
      prompt: question.prompt,
      points: question.points,
      configJson: question.configJson as Record<string, unknown>
    });
  }
  return questions.length ? questions : fallback;
}

function persistedQuizSettings(quiz: NonNullable<LmsPersistedActivity["quiz"]>): QuizSettings {
  return {
    timeLimitSeconds: quiz.timeLimitMinutes === null ? null : quiz.timeLimitMinutes * 60,
    hideTimer: quiz.hideTimer,
    displayMode: quiz.displayMode === "FULL" ? "FULL_PAGE" : "SINGLE",
    allowBacktracking: !quiz.preventBacktracking,
    questionPoolSize: quiz.questionPoolSize,
    randomizeQuestions: quiz.randomizeQuestions,
    shuffleChoices: quiz.shuffleChoices,
    feedbackMode: quiz.feedbackMode === "INSTANT" ? "INSTANT_REVEAL" : quiz.feedbackMode === "RETRY" ? "RETRY" : "AFTER_SUBMIT",
    releaseAnswers: quiz.releaseAnswers,
    maxAttempts: quiz.maxAttempts,
    passPercent: quiz.passThresholdPercent,
    partialCredit: quiz.partialCredit,
    defaultNegativeMarking: quiz.negativeMarkingFactor
  };
}

function persistedLessonDocument(activity: LmsPersistedActivity): LessonDocument | undefined {
  const lesson = activity.lesson;
  if (!lesson) return undefined;
  return {
    id: lesson.id,
    title: activity.title,
    slug: activity.title.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
    moduleId: activity.moduleId,
    orderIndex: activity.orderIndex,
    body: lesson.content,
    estimatedReadMinutes: estimateReadMinutes(lesson.content),
    media: lesson.videoType && lesson.videoUrl ? {
      sourceType: lesson.videoType as NonNullable<LessonMediaConfig>["sourceType"],
      sourceUrl: lesson.videoUrl,
      durationSeconds: lesson.videoDuration,
      posterUrl: lesson.videoPosterUrl ?? ""
    } : null,
    attachments: lesson.attachments.map(file => ({
      id: file.id,
      name: file.fileName,
      url: file.storageProvider === "CLOUDFLARE_R2"
        ? "/api/lms/lesson-attachments/" + encodeURIComponent(file.id) + "/download"
        : file.fileUrl ?? "",
      fileKey: file.fileKey,
      driveFileId: file.driveFileId ?? null,
      storageProvider: file.storageProvider,
      fileType: file.fileType,
      sizeBytes: Number(file.fileSize),
      extension: file.fileName.split(".").pop()?.toLowerCase() ?? ""
    })),
    isPreview: lesson.isPreview,
    isLocked: lesson.isLocked,
    prerequisiteLessonId: lesson.prerequisiteId,
    completionTrigger: lesson.completionTrigger
  };
}

export function TeacherActivities({
  subjectId, categories, gradeStatus, readOnly, initialActivityId,
  initialSubmissionId, initialQuizAttemptId, initialLmsAttemptId,
  onRecordChange, onOpenFinalGrades
}: {
  subjectId: string; categories: CategoryOption[]; gradeStatus: string; readOnly?: boolean;
  initialActivityId?: string; initialSubmissionId?: string; initialQuizAttemptId?: string;
  initialLmsAttemptId?: string; onRecordChange: () => Promise<void>; onOpenFinalGrades?: () => void;
}) {
  const [activities, setActivities] = useState<Activity[]>([]);
  const [bank, setBank] = useState<BankQuestionItem[]>([]);
  const [topics, setTopics] = useState<string[]>([]);
  const [activitySearch, setActivitySearch] = useState("");
  const [activityStatus, setActivityStatus] = useState("ALL");
  const [choosing, setChoosing] = useState(false);
  const [quizStudioOpen, setQuizStudioOpen] = useState(false);
  const [lessonStudioOpen, setLessonStudioOpen] = useState(false);
  const [assignmentStudioOpen, setAssignmentStudioOpen] = useState(false);
  const [resourceStudioOpen, setResourceStudioOpen] = useState(false);
  const [legacyPreview, setLegacyPreview] = useState<Activity | null>(null);
  const [lmsActivityId, setLmsActivityId] = useState<string | null>(null);
  const [lmsModules, setLmsModules] = useState<LmsPersistedModule[]>([]);
  const [editingLmsModuleId, setEditingLmsModuleId] = useState<string | null>(null);
  const [lmsModuleTitleDraft, setLmsModuleTitleDraft] = useState("");
  const [editingLms, setEditingLms] = useState<LmsPersistedActivity | null>(null);
  const [lmsPreviewOnly, setLmsPreviewOnly] = useState(false);
  const [lmsFocusQuestionId, setLmsFocusQuestionId] = useState<string | null>(null);
  const [manualGrading, setManualGrading] = useState<LmsManualGradingTarget | null>(null);
  const [lmsAttemptReview, setLmsAttemptReview] = useState<LmsAttemptReviewTarget | null>(null);
  const handledInitialLmsAttempt = useRef<string | null>(null);
  const [manualScores, setManualScores] = useState<Record<string, string>>({});
  const [manualFeedback, setManualFeedback] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState(baseDraft);
  const [legacyContentImages, setLegacyContentImages] = useState<Record<string, ContentImageDraft[]>>({});
  const updateLegacyContentImages = (key: string, images: ContentImageDraft[]) => {
    setLegacyContentImages(current => ({ ...current, [key]: images }));
  };
  const allLegacyContentImages = Object.values(legacyContentImages).flat();
  const [editing, setEditing] = useState<string | null>(null);
  const [useBank, setUseBank] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [publishTarget, setPublishTarget] = useState<string | null>(null);
  const [publishMode, setPublishMode] = useState<"NOW" | "SCHEDULE">("NOW");
  const [publishAtInput, setPublishAtInput] = useState("");
  const [lockNoticeOpen, setLockNoticeOpen] = useState(false);
  const [active, setActive] = useState(initialActivityId || "");
  const [rows, setRows] = useState<TeacherSubmission[]>([]);
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [quizAttempts, setQuizAttempts] = useState<QuizAttempt[]>([]);
  const [stats, setStats] = useState<QuizStats | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submissionLoading, setSubmissionLoading] = useState(!!initialActivityId);
  const [clockNow, setClockNow] = useState(0);
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");
  const [questionKind, setQuestionKind] = useState<QuestionType>("MULTIPLE_CHOICE");
  const query = `${teacherPath}?subjectId=${encodeURIComponent(subjectId)}`;
  const selected = activities.find(activity => activity.id === active);
  const publicationTarget = activities.find(activity => activity.id === publishTarget);
  const isRescheduling = !!publicationTarget?.publishAt && Date.parse(publicationTarget.publishAt) > clockNow;
  const searchTerm = activitySearch.trim().toLocaleLowerCase();
  const isScheduled = (activity: Activity) =>
    activity.status === "OPEN" && !!activity.publishAt && Date.parse(activity.publishAt) > clockNow;
  const activityStage = (activity: Activity) =>
    isScheduled(activity) ? "SCHEDULED" : activity.status === "OPEN" ? "PUBLISHED" : activity.status;
  const visibleActivities = activities.filter(activity => {
    const categoryLabel = categories.find(category => category.id === activity.categoryId)?.label ?? "";
    const matchesText = !searchTerm || `${activity.title} ${activity.topic ?? ""} ${categoryLabel}`.toLocaleLowerCase().includes(searchTerm);
    const matchesStatus = activityStatus === "ALL" || activityStage(activity) === activityStatus;
    return matchesText && matchesStatus;
  });
  const locked = gradeStatus !== "DRAFT";
  const featureReadOnly = !!readOnly || activitiesReadOnly;
  const explorationOnly = activitiesExplorationOnly;
  const disabled = busy || locked || featureReadOnly;
  const gradeStatusLabel = gradeStatus === "VERIFIED" ? "verified"
    : gradeStatus === "SUBMITTED" ? "submitted" : gradeStatus.toLowerCase().replace(/_/g, " ");
  const lockNotice = readOnly
    ? "This demo teacher account is view-only. Sign in with a regular teacher account to create or manage class learning."
    : activitiesReadOnly
      ? "Learning-item editing is currently disabled by the Production read-only setting. The workspace can be reviewed, but teachers cannot make changes."
      : `This class's grade record is ${gradeStatusLabel}. SAGA disables learning creation, editing, publication, and grade changes after grades are submitted or verified, so new assessments cannot alter an official grade record. Open Final grades & submit and choose Recall grades to return this class to Draft. The Add learning button will become available again after the class is back in Draft.`;
  const actionDisabled = disabled || explorationOnly;
  const actionDisabledReason = locked
    ? "Recall the class record to Draft before editing or publishing learning items."
    : featureReadOnly
      ? readOnly ? "This demo account is view-only." : "Learning-item editing is disabled by the Production read-only setting."
      : undefined;

  useEffect(() => {
    const firstTick = setTimeout(() => setClockNow(Date.now()), 0);
    const interval = setInterval(() => setClockNow(Date.now()), 30_000);
    return () => { clearTimeout(firstTick); clearInterval(interval); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const attemptQuery = initialLmsAttemptId ? `?attemptId=${encodeURIComponent(initialLmsAttemptId)}` : "";
    request(`/api/lms/classes/${encodeURIComponent(subjectId)}/activities${attemptQuery}`, undefined, controller.signal)
      .then(data => {
        const modules = (data.modules ?? []) as LmsPersistedModule[];
        setLmsModules(modules);
        if (!initialLmsAttemptId || handledInitialLmsAttempt.current === initialLmsAttemptId) return;

        for (const lmsModule of modules) {
          for (const activity of lmsModule.activities) {
            const attempt = activity.quiz?.attempts.find(item => item.id === initialLmsAttemptId);
            if (!attempt || !activity.quiz) continue;

            handledInitialLmsAttempt.current = initialLmsAttemptId;
            if (attempt.status === "NEEDS_MANUAL_GRADING") {
              const answerByQuestion = new Map(attempt.responses.map(response =>
                [response.questionId, response.studentAnswerJson]
              ));
              const questions = attemptQuizQuestions(attempt, activity.quiz.questions).filter(question => {
                if (!needsManualQuizGrading(persistedQuizQuestion(question))) return false;
                const answer = answerByQuestion.get(question.id);
                if (typeof answer === "string") return answer.trim().length > 0;
                if (Array.isArray(answer)) return answer.length > 0;
                if (answer && typeof answer === "object") return Object.keys(answer).length > 0;
                return false;
              });
              if (!questions.length) {
                setFailure("This attempt has no written answers requiring manual grading.");
              } else {
                setLmsAttemptReview(null);
                setManualGrading({ quizId: activity.quiz.id, activityTitle: activity.title, attempt, questions });
                setManualScores(Object.fromEntries(questions.map(question => [question.id, ""])));
                setManualFeedback({});
              }
            } else {
              setManualGrading(null);
              setLmsAttemptReview({
      activityTitle: activity.title,
      attempt,
      questions: attemptQuizQuestions(attempt, activity.quiz.questions)
    });
            }
            return;
          }
        }
      })
      .catch(error => {
        if (!controller.signal.aborted) setFailure(error.message);
      });
    return () => controller.abort();
  }, [subjectId, revision, initialLmsAttemptId]);

  useEffect(() => {
    const controller = new AbortController();
    request(query, undefined, controller.signal).then(data => {
      setActivities(data.activities);
      setBank(data.bank);
      setTopics(data.topics);
    }).catch(error => { if (!controller.signal.aborted) setFailure(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [query, revision]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const selectedSubmission = initialSubmissionId ? `&submissionId=${encodeURIComponent(initialSubmissionId)}` : "";
    request(`${query}&activityId=${encodeURIComponent(active)}${selectedSubmission}`, undefined, controller.signal).then(data => {
      setRows(data.submissions);
      setRoster(data.roster ?? []);
      setQuizAttempts(data.quizAttempts ?? []);
      setStats(null);
      setNextCursor(data.nextCursor);
    }).catch(error => { if (!controller.signal.aborted) setFailure(error.message); })
      .finally(() => { if (!controller.signal.aborted) setSubmissionLoading(false); });
    return () => controller.abort();
  }, [query, active, revision, initialSubmissionId]);

  async function save(body: object, done: string, refreshRecord = false) {
    setBusy(true); setFailure(""); setMessage("");
    try {
      await request(teacherPath, body);
      const action = (body as { action?: string }).action;
      if (action === "grade" || action === "grade-rubric" || action === "grade-quiz") {
        window.dispatchEvent(new Event("saga:activity-badges-refresh"));
      }
      setMessage(done);
      setRevision(current => current + 1);
      if (refreshRecord) {
        try { await onRecordChange(); }
        catch { setFailure("Saved. Reload Record Scores to see the update."); }
      }
      return true;
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Could not save this learning item.");
      return false;
    } finally { setBusy(false); }
  }

  function edit(activity?: Activity, kind = baseDraft.kind) {
    setChoosing(false);
    setQuizStudioOpen((activity?.kind ?? kind) === "QUIZ");
    setLessonStudioOpen(!activity && kind === "LESSON");
    setAssignmentStudioOpen((activity?.kind ?? kind) === "ASSIGNMENT");
    setResourceStudioOpen((activity?.kind ?? kind) === "RESOURCE");
    setLmsPreviewOnly(false);
    setFailure("");
    setEditing(activity?.id ?? null);
    setLmsActivityId(null);
    setEditingLms(null);
    setLegacyContentImages({});
    const questions = activity?.questions ?? [];
    const bankIds = questions.filter(item => !item.id.startsWith("inline-")).map(item => item.id);
    setUseBank(bankIds.length > 0);
    setDraft(activity ? {
      kind: activity.kind, title: activity.title, topic: activity.topic ?? "", instructions: activity.instructions, practice: activity.practice,
      categoryId: activity.categoryId || "", due: dateInput(activity.dueAt), maxScore: String(activity.maxScore || 20),
      itemWeight: activity.itemWeight?.toString() ?? "", questionIds: bankIds,
      gradingMode: activity.gradingMode ?? "POINTS", rubric: activity.rubric ?? createDefaultActivityRubric(),
      rubricLocked: Boolean(activity.rubricLockedAt),
      materialUrl: activity.materialUrl ?? "", attachments: activity.attachments ?? [], opens: dateInput(activity.availableAt),
      inline: questions.filter(item => item.id.startsWith("inline-")).map(item => ({
        type: item.type ?? (item.options.join("|") === "True|False" ? "TRUE_FALSE" : "MULTIPLE_CHOICE"),
        prompt: item.prompt, choices: item.options.join("\n"),
        answer: String((item.answer ?? 0) + 1), answerText: item.answerText ?? "", points: String(item.points ?? 1)
      })),
      timeLimitMinutes: activity.timeLimitMinutes?.toString() ?? "",
      attemptsAllowed: String(activity.attemptsAllowed ?? 1), gradingMethod: activity.gradingMethod ?? "HIGHEST",
      releaseGrade: activity.releaseGrade ?? true, releaseAnswers: activity.releaseAnswers ?? false,
      lessonPages: activity.lessonPages?.length ? activity.lessonPages : baseDraft.lessonPages
    } : {
      ...baseDraft,
      kind,
      topic: kind === "QUIZ" || kind === "LESSON"
        ? lmsModules[0]?.title ?? "Course materials"
        : baseDraft.topic
    });
    setFormOpen(true);
  }

  function openLmsActivityWorkspace(activity: LmsPersistedActivity, moduleTitle: string, previewOnly = false, focusQuestionId?: string) {
    setChoosing(false);
    setFormOpen(true);
    setEditing(null);
    setEditingLms(activity);
    setLmsActivityId(activity.id);
    setLmsPreviewOnly(previewOnly);
    setLmsFocusQuestionId(focusQuestionId ?? null);
    setQuizStudioOpen(activity.type === "QUIZ");
    setLessonStudioOpen(activity.type === "LESSON");
    setAssignmentStudioOpen(false);
    setResourceStudioOpen(false);
    setUseBank(false);
    setFailure("");
    setDraft({
      ...baseDraft,
      kind: activity.type,
      title: activity.title,
      topic: moduleTitle,
      instructions: "",
      practice: activity.practice,
      categoryId: activity.categoryId ?? "",
      itemWeight: activity.itemWeight?.toString() ?? "",
      opens: dateInput(activity.availableAt),
      due: dateInput(activity.dueAt),
      gradingMethod: activity.quiz?.gradingMethod ?? "HIGHEST"
    });
  }

  function startLmsModuleEdit(module: LmsPersistedModule) {
    if (disabled || busy) return;
    setFailure("");
    setMessage("");
    setEditingLmsModuleId(module.id);
    setLmsModuleTitleDraft(module.title);
  }

  function cancelLmsModuleEdit() {
    if (busy) return;
    setEditingLmsModuleId(null);
    setLmsModuleTitleDraft("");
  }

  async function saveLmsModuleTitle(event: FormEvent<HTMLFormElement>, moduleId: string) {
    event.preventDefault();
    const title = lmsModuleTitleDraft.trim();
    if (!title) {
      setFailure("Enter a course module title before saving.");
      return;
    }
    if (busy || disabled) return;
    setBusy(true);
    setFailure("");
    setMessage("");
    try {
      const response = await fetch(`/api/lms/classes/${encodeURIComponent(subjectId)}/modules`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ moduleId, title }),
        cache: "no-store"
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.module?.id) {
        throw new Error(data?.error || "The course module could not be updated.");
      }
      setLmsModules(current => current.map(module =>
        module.id === moduleId ? { ...module, title: data.module.title as string } : module
      ));
      setEditingLmsModuleId(null);
      setLmsModuleTitleDraft("");
      setMessage("Course module renamed successfully.");
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "The course module could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  function editLmsDraft(activity: LmsPersistedActivity, moduleTitle: string, focusQuestionId?: string) {
    openLmsActivityWorkspace(activity, moduleTitle, false, focusQuestionId);
  }

  function previewLmsActivity(activity: LmsPersistedActivity, moduleTitle: string) {
    openLmsActivityWorkspace(activity, moduleTitle, true);
  }

  function openPublicationDialog(activity: Activity) {
    setPublishTarget(activity.id);
    const scheduled = !!activity.publishAt && Date.parse(activity.publishAt) > clockNow;
    setPublishMode(scheduled ? "SCHEDULE" : "NOW");
    setPublishAtInput(scheduled ? dateInput(activity.publishAt) : "");
    setFailure("");
  }

  async function confirmPublication() {
    if (!publicationTarget) return;
    let publishAt: string | null = null;
    if (publishMode === "SCHEDULE") {
      if (!publishAtInput) {
        setFailure("Choose the date and time when this learning item should be published.");
        return;
      }
      const scheduledAt = new Date(`${publishAtInput}:00+08:00`);
      if (!Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now()) {
        setFailure("Choose a publication time in the future, or select Publish now.");
        return;
      }
      if (publicationTarget.dueAt && scheduledAt.getTime() >= Date.parse(publicationTarget.dueAt)) {
        setFailure("The publication time must be before the learning-item deadline.");
        return;
      }
      publishAt = scheduledAt.toISOString();
    }
    const action = isRescheduling ? "reschedule" : "open";
    const done = publishAt
      ? `Learning item scheduled for ${formatDate(publishAt)} Manila time.`
      : isRescheduling ? "Scheduled learning item will now be published immediately." : "Learning item published. Students can now access it when its opening time is reached.";
    if (await save({ action, subjectId, activityId: publicationTarget.id, publishAt }, done, true)) {
      setPublishTarget(null);
    }
  }

  function openManualGrading(activity: LmsPersistedActivity, attempt: LmsPersistedAttempt) {
    if (!activity.quiz) return;
    const answerByQuestion = new Map(attempt.responses.map(response => [response.questionId, response.studentAnswerJson]));
    const questions = attemptQuizQuestions(attempt, activity.quiz.questions).filter(question => {
      if (!needsManualQuizGrading(persistedQuizQuestion(question))) return false;
      const answer = answerByQuestion.get(question.id);
      if (typeof answer === "string") return answer.trim().length > 0;
      if (Array.isArray(answer)) return answer.length > 0;
      if (answer && typeof answer === "object") return Object.keys(answer).length > 0;
      return false;
    });
    if (!questions.length) {
      setFailure("This attempt has no written answers requiring manual grading.");
      return;
    }
    setManualGrading({ quizId: activity.quiz.id, activityTitle: activity.title, attempt, questions });
    setManualScores(Object.fromEntries(questions.map(question => [question.id, ""])));
    setManualFeedback({});
  }

  function reviewLmsAttempt(activity: LmsPersistedActivity, attempt: LmsPersistedAttempt) {
    if (!activity.quiz) return;
    if (attempt.status === "NEEDS_MANUAL_GRADING") {
      setLmsAttemptReview(null);
      openManualGrading(activity, attempt);
      return;
    }
    setManualGrading(null);
    setLmsAttemptReview({
      activityTitle: activity.title,
      attempt,
      questions: attemptQuizQuestions(attempt, activity.quiz.questions)
    });
  }

  useEffect(() => {
    const targetId = initialSubmissionId ? `monitor-submission-${initialSubmissionId}`
      : initialQuizAttemptId ? `monitor-quiz-${initialQuizAttemptId}`
        : initialLmsAttemptId ? `monitor-lms-quiz-${initialLmsAttemptId}` : "";
    if (targetId) document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [rows, quizAttempts, lmsModules, manualGrading, lmsAttemptReview,
    initialSubmissionId, initialQuizAttemptId, initialLmsAttemptId]);

  function responseText(value: unknown) {
    if (typeof value === "string") return value;
    if (value && typeof value === "object" && !Array.isArray(value) && "text" in value) {
      const payload = value as { text?: unknown; attachments?: unknown };
      if (typeof payload.text === "string" && payload.text.trim()) return payload.text;
      return Array.isArray(payload.attachments) && payload.attachments.length
        ? "Files attached without a written response."
        : "No response";
    }
    if (value === null || value === undefined) return "No response";
    try { return JSON.stringify(value); }
    catch { return String(value); }
  }

  function responseAttachments(value: unknown): { fileKey: string; fileName: string; fileSize: number }[] {
    if (!value || typeof value !== "object" || Array.isArray(value) || !("attachments" in value)) return [];
    const attachments = (value as { attachments?: unknown }).attachments;
    if (!Array.isArray(attachments)) return [];
    return attachments.filter((item): item is { fileKey: string; fileName: string; fileSize: number } =>
      !!item && typeof item === "object" && !Array.isArray(item) &&
      typeof (item as { fileKey?: unknown }).fileKey === "string" &&
      typeof (item as { fileName?: unknown }).fileName === "string" &&
      typeof (item as { fileSize?: unknown }).fileSize === "number"
    );
  }

  async function submitManualGrading(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!manualGrading || busy) return;
    const scores: Record<string, number> = {};
    for (const question of manualGrading.questions) {
      const raw = manualScores[question.id] ?? "";
      if (!raw.trim() || !Number.isFinite(Number(raw))) {
        setFailure("Enter a numeric score for every written response.");
        return;
      }
      const score = Number(raw);
      if (score < 0 || score > question.points) {
        setFailure("Each written-answer score must be between zero and the question's maximum points.");
        return;
      }
      scores[question.id] = score;
    }
    setBusy(true);
    setFailure("");
    setMessage("");
    try {
      const result = await request(
        `/api/lms/quizzes/${encodeURIComponent(manualGrading.quizId)}/manual-grade`,
        {
          attemptId: manualGrading.attempt.id,
          manualScores: scores,
          questionFeedback: manualFeedback
        }
      );
      window.dispatchEvent(new Event("saga:activity-badges-refresh"));
      setManualGrading(null);
      setManualScores({});
      setManualFeedback({});
      setRevision(current => current + 1);
      setMessage(result.message || "Written responses graded and the official class score updated.");
      try { await onRecordChange(); }
      catch { setFailure("The quiz was graded, but refresh Record Scores to see the updated raw total."); }
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "The written responses could not be graded.");
    } finally {
      setBusy(false);
    }
  }

  async function persistLmsStudio(payload: Record<string, unknown>, publish: boolean) {
    setBusy(true);
    try {
      const response = await fetch(`/api/lms/classes/${encodeURIComponent(subjectId)}/activities`, {
        method: lmsActivityId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          ...(lmsActivityId ? { activityId: lmsActivityId } : {})
        }),
        cache: "no-store"
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.activityId) {
        throw new Error(data?.error || "The LMS learning item could not be saved.");
      }
      setLmsActivityId(data.activityId);
      setRevision(current => current + 1);
      if (publish) {
        try { await onRecordChange(); }
        catch { setFailure("The LMS learning item was saved, but the gradebook view needs to be refreshed."); }
      }
    } finally {
      setBusy(false);
    }
  }

  async function persistLegacyQuizStudio(questions: QuizQuestion[], settings: QuizSettings, publish: boolean) {
    if (!editing) throw new Error("The existing legacy quiz could not be identified.");
    const inlineQuestions = questions.map(legacyQuizQuestionFromEditor);
    setBusy(true);
    setFailure("");
    setMessage("");
    try {
      const saved = await request(teacherPath, {
        action: "draft",
        subjectId,
        activityId: editing,
        kind: "QUIZ",
        title: draft.title.trim(),
        instructions: draft.instructions,
        topic: draft.topic,
        practice: draft.practice,
        categoryId: draft.practice ? null : draft.categoryId || null,
        dueAt: draft.due ? new Date(`${draft.due}:00+08:00`).toISOString() : null,
        maxScore: inlineQuestions.reduce((sum, question) => sum + Number(question.points), 0),
        itemWeight: draft.practice || !draft.itemWeight ? null : Number(draft.itemWeight),
        materialUrl: null,
        attachments: [],
        inlineImages: legacyContentImages.instructions ?? [],
        availableAt: draft.opens ? new Date(`${draft.opens}:00+08:00`).toISOString() : null,
        questionIds: [],
        inlineQuestions,
        timeLimitMinutes: settings.timeLimitSeconds ? Math.ceil(settings.timeLimitSeconds / 60) : null,
        attemptsAllowed: settings.maxAttempts,
        gradingMethod: draft.gradingMethod,
        releaseGrade: draft.releaseGrade,
        releaseAnswers: draft.releaseAnswers
      });
      const savedId = saved.activity?.id as string | undefined;
      if (!savedId) throw new Error("The quiz draft was saved without an activity ID.");
      setEditing(savedId);
      setLegacyContentImages({});
      if (publish) await request(teacherPath, { action: "open", subjectId, activityId: savedId });
      setRevision(current => current + 1);
      setMessage(publish ? "Legacy quiz updated and republished." : "Legacy quiz draft saved.");
      if (publish) {
        try { await onRecordChange(); }
        catch { setFailure("The quiz was saved, but refresh Record Scores to see its updated assessment entry."); }
      }
    } finally {
      setBusy(false);
    }
  }

  async function persistLegacyStudioActivity(value: ActivityStudioDraft, publish: boolean, contentImages: ContentImageDraft[]) {
    setBusy(true);
    setFailure("");
    setMessage("");
    try {
      const saved = await request(teacherPath, {
        action: "draft",
        subjectId,
        activityId: editing ?? undefined,
        kind: draft.kind,
        title: value.title.trim(),
        instructions: value.instructions,
        topic: value.topic,
        practice: draft.kind === "RESOURCE" || value.practice,
        categoryId: draft.kind === "RESOURCE" || value.practice ? null : value.categoryId || null,
        dueAt: draft.kind === "ASSIGNMENT" && value.due ? new Date(`${value.due}:00+08:00`).toISOString() : null,
        maxScore: draft.kind === "ASSIGNMENT"
          ? value.gradingMode === "RUBRIC" ? value.rubric.criteria.reduce((sum, criterion) =>
              sum + (criterion.levels.find(cell => cell.levelId === value.rubric.levels[0].id)?.points ?? 0), 0)
            : Number(value.maxScore)
          : 0,
        gradingMode: draft.kind === "ASSIGNMENT" ? value.gradingMode : "POINTS",
        rubric: draft.kind === "ASSIGNMENT" && value.gradingMode === "RUBRIC" ? value.rubric : null,
        itemWeight: draft.kind === "ASSIGNMENT" && !value.practice && value.itemWeight
          ? Number(value.itemWeight) : null,
        materialUrl: value.materialUrl.trim() || null,
        // Private R2 downloads use a teacher-authenticated route for display only.
        // The draft API verifies their class/teacher-scoped fileKey and requires no URL.
        attachments: value.attachments.map(file => file.storageProvider === "CLOUDFLARE_R2"
          ? { ...file, url: "" }
          : file),
        inlineImages: contentImages,
        availableAt: value.opens ? new Date(`${value.opens}:00+08:00`).toISOString() : null,
        questionIds: [],
        inlineQuestions: [],
        attemptsAllowed: 1,
        gradingMethod: "HIGHEST",
        releaseGrade: true,
        releaseAnswers: false
      });
      const activityId = saved.activity?.id as string | undefined;
      if (!activityId) throw new Error("The learning-item draft was saved without an activity ID.");
      setEditing(activityId);
      if (publish) await request(teacherPath, { action: "open", subjectId, activityId });
      setRevision(current => current + 1);
      if (publish) {
        try { await onRecordChange(); }
        catch { setFailure("The learning item was published, but refresh Record Scores to see its gradebook entry."); }
      }
    } finally {
      setBusy(false);
    }
  }

  async function publishLmsDraft(activity: LmsPersistedActivity, moduleTitle: string) {
    if (activity.isPublished || busy) return;
    setBusy(true);
    setFailure("");
    setMessage("");
    try {
      const common = {
        type: activity.type,
        title: activity.title,
        moduleId: activity.moduleId,
        moduleTitle,
        orderIndex: activity.orderIndex,
        publish: true,
        practice: activity.practice,
        categoryId: activity.practice ? null : activity.categoryId,
        itemWeight: activity.practice ? null : activity.itemWeight,
        availableAt: activity.availableAt,
        dueAt: activity.dueAt
      };
      let payload: Record<string, unknown>;
      if (activity.type === "QUIZ") {
        if (!activity.quiz) throw new Error("The saved quiz configuration is unavailable.");
        payload = {
          ...common,
          gradingMethod: activity.quiz.gradingMethod,
          quiz: {
            questions: activity.quiz.questions.map(persistedQuizQuestion),
            settings: {
              ...persistedQuizSettings(activity.quiz),
              defaultNegativeMarking: activity.quiz.negativeMarkingFactor
            }
          }
        };
      } else {
        const lesson = persistedLessonDocument(activity);
        if (!lesson) throw new Error("The saved lesson content is unavailable.");
        payload = {
          ...common,
          lesson: {
            body: lesson.body,
            media: lesson.media,
            // The authenticated R2 download URL is display-only. The save API
            // verifies private objects using fileKey and requires url to be empty.
            attachments: lesson.attachments.map(file => file.storageProvider === "CLOUDFLARE_R2"
              ? { ...file, url: "" }
              : file),
            isPreview: lesson.isPreview,
            isLocked: lesson.isLocked,
            prerequisiteLessonId: lesson.prerequisiteLessonId,
            completionTrigger: lesson.completionTrigger
          }
        };
      }

      const response = await fetch(`/api/lms/classes/${encodeURIComponent(subjectId)}/activities`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, activityId: activity.id }),
        cache: "no-store"
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.activityId) {
        throw new Error(data?.error || "The learning item could not be published.");
      }
      setRevision(current => current + 1);
      setMessage("Learning item published. Enrolled students can access it according to its availability settings.");
      try { await onRecordChange(); }
      catch { setFailure("The learning item was published, but refresh Record Scores to see its gradebook entry."); }
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "The learning item could not be published.");
    } finally {
      setBusy(false);
    }
  }

  async function removeLmsDraft(activity: LmsPersistedActivity) {
    if (activity.isPublished || busy) return;
    if (!window.confirm(`Remove the draft “${activity.title}”? This cannot be undone.`)) return;
    setBusy(true);
    setFailure("");
    setMessage("");
    try {
      const response = await fetch(`/api/lms/classes/${encodeURIComponent(subjectId)}/activities`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activityId: activity.id }),
        cache: "no-store"
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error || "The draft could not be removed.");
      }
      setRevision(current => current + 1);
      setMessage("Draft removed from this class.");
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "The draft could not be removed.");
    } finally {
      setBusy(false);
    }
  }


  async function setLmsQuizAnswerRelease(activity: LmsPersistedActivity, releaseAnswers: boolean) {
    if (!activity.quiz || busy || featureReadOnly) return;
    if (releaseAnswers && !window.confirm(
      "Release correct answers and explanations to students whose quiz attempts are fully graded? Students will be able to reopen their result review."
    )) return;
    setBusy(true);
    setFailure("");
    setMessage("");
    try {
      const response = await fetch(
        "/api/lms/quizzes/" + encodeURIComponent(activity.quiz.id) + "/answer-release",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ releaseAnswers }),
          cache: "no-store"
        }
      );
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error || "The answer-release setting could not be updated.");
      }
      setRevision(current => current + 1);
      setMessage(data.message || "Quiz answer-release setting updated.");
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "The answer-release setting could not be updated.");
    } finally {
      setBusy(false);
    }
  }


  async function moveLmsToDraft(activity: LmsPersistedActivity) {
    if (!activity.isPublished || busy) return;
    if (!window.confirm(`Move “${activity.title}” to Draft? Students will no longer see or open it. Existing attempts, lesson progress, and Record Scores entries will be preserved.`)) return;
    setBusy(true);
    setFailure("");
    setMessage("");
    try {
      const response = await fetch(`/api/lms/classes/${encodeURIComponent(subjectId)}/activities`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activityId: activity.id }),
        cache: "no-store"
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error || "The learning item could not be moved to Draft.");
      }
      setRevision(current => current + 1);
      setMessage("Learning item moved to Draft. Student work and Record Scores history were preserved.");
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "The learning item could not be moved to Draft.");
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ((draft.kind === "QUIZ" && (quizStudioOpen || !editing)) || (draft.kind === "LESSON" && (!editing || lessonStudioOpen))) {
      setFailure("Use Save draft or Publish inside the Create Quiz or Create Lesson editor to persist this learning item.");
      return;
    }
    const inlineQuestions = draft.kind === "QUIZ" ? draft.inline.map(question => ({
      type: question.type, prompt: question.prompt,
      options: question.type === "TRUE_FALSE" ? ["True", "False"]
        : question.type === "MULTIPLE_CHOICE" ? question.choices.split(/\r?\n/).map(choice => choice.trim()).filter(Boolean) : [],
      answer: ["MULTIPLE_CHOICE", "TRUE_FALSE"].includes(question.type) ? Number(question.answer) - 1 : 0,
      answerText: question.type === "SHORT_ANSWER" ? question.answerText.trim() : undefined,
      points: Number(question.points || 1)
    })) : [];
    if (await save({
      action: "draft", subjectId, activityId: editing ?? undefined, kind: draft.kind,
      title: draft.title, instructions: draft.instructions, topic: draft.topic, practice: draft.practice,
      categoryId: draft.practice ? null : draft.categoryId || null,
      dueAt: draft.due && ["ASSIGNMENT", "QUIZ"].includes(draft.kind)
        ? new Date(`${draft.due}:00+08:00`).toISOString() : null,
      maxScore: draft.kind === "QUIZ" ? 1 : Number(draft.maxScore),
      itemWeight: draft.practice || !draft.itemWeight ? null : Number(draft.itemWeight),
      materialUrl: draft.kind !== "QUIZ" ? draft.materialUrl.trim() || null : null,
      attachments: draft.kind !== "QUIZ" ? draft.attachments : [],
      availableAt: draft.opens ? new Date(`${draft.opens}:00+08:00`).toISOString() : null,
      questionIds: draft.kind === "QUIZ" && useBank ? draft.questionIds : [],
      inlineQuestions, timeLimitMinutes: draft.kind === "QUIZ" && draft.timeLimitMinutes ? Number(draft.timeLimitMinutes) : null,
      attemptsAllowed: Number(draft.attemptsAllowed), gradingMethod: draft.gradingMethod,
      releaseGrade: draft.releaseGrade, releaseAnswers: draft.releaseAnswers,
      lessonPages: draft.kind === "LESSON" ? draft.lessonPages : undefined,
      inlineImages: allLegacyContentImages
    }, "Draft saved.")) {
      setLegacyContentImages({});
      setFormOpen(false);
    }
  }

  async function addQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const options = questionKind === "TRUE_FALSE" ? ["True", "False"]
      : questionKind === "MULTIPLE_CHOICE" ? String(data.get("options")).split(/\r?\n/).map(line => line.trim()).filter(Boolean) : [];
    const question = {
      type: questionKind, prompt: data.get("prompt"), options,
      answer: ["MULTIPLE_CHOICE", "TRUE_FALSE"].includes(questionKind) ? Number(data.get("answer")) - 1 : 0,
      answerText: questionKind === "SHORT_ANSWER" ? String(data.get("answerText") ?? "") : undefined,
      points: Number(data.get("points") || 1)
    };
    if (await save({ action: "bank", topic: data.get("topic"), question }, "Question saved to your bank.")) form.reset();
  }

  async function loadStatistics() {
    if (!active) return;
    setBusy(true); setFailure("");
    try {
      const data = await request(query + "&activityId=" + encodeURIComponent(active) + "&view=stats");
      setStats(data as QuizStats);
    } catch (error) { setFailure(error instanceof Error ? error.message : "Could not load quiz statistics."); }
    finally { setBusy(false); }
  }

  async function loadMore() {
    setBusy(true);
    setFailure("");
    try {
      const data = await request(`${query}&activityId=${encodeURIComponent(active)}&cursor=${encodeURIComponent(nextCursor!)}`);
      setRows(current => [...current, ...data.submissions]);
      setNextCursor(data.nextCursor);
    } catch (error) { setFailure(error instanceof Error ? error.message : "Could not load submissions."); }
    finally { setBusy(false); }
  }

  async function removeLegacyDraft(activity: Activity) {
    if (activity.status !== "DRAFT" || busy) return;
    if (!window.confirm(`Remove the draft “${activity.title}”? This cannot be undone.`)) return;
    setBusy(true);
    setFailure("");
    setMessage("");
    try {
      const response = await fetch(teacherPath, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subjectId, activityId: activity.id }),
        cache: "no-store"
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) throw new Error(data?.error || "The draft could not be removed.");
      setRevision(current => current + 1);
      setMessage("Draft removed from this class.");
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "The draft could not be removed.");
    } finally {
      setBusy(false);
    }
  }


  async function moveLegacyToDraft(activity: Activity) {
    if (activity.status !== "OPEN" || busy) return;
    if (!window.confirm(`Move “${activity.title}” to Draft? Students will no longer see or open it. Existing submissions, quiz attempts, and Record Scores entries will be preserved.`)) return;
    await save(
      { action: "unpublish", subjectId, activityId: activity.id },
      "Learning item moved to Draft. Student work and Record Scores history were preserved."
    );
  }

  function closeStudio() {
    for (const image of allLegacyContentImages) {
      void fetch("/api/lms/classes/" + encodeURIComponent(subjectId) + "/content-images", {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: image.id, purpose: "CLASS_ACTIVITY" }), cache: "no-store"
      }).catch(() => undefined);
    }
    setLegacyContentImages({});
    setQuizStudioOpen(false);
    setLessonStudioOpen(false);
    setAssignmentStudioOpen(false);
    setResourceStudioOpen(false);
    setLegacyPreview(null);
    setFormOpen(false);
    setLmsPreviewOnly(false);
    setLmsFocusQuestionId(null);
    setEditingLms(null);
    setLmsActivityId(null);
    setEditing(null);
  }

  const studioActive = formOpen && (!featureReadOnly || lmsPreviewOnly) &&
    ((draft.kind === "QUIZ" && quizStudioOpen) || (draft.kind === "LESSON" && lessonStudioOpen) ||
      (draft.kind === "ASSIGNMENT" && assignmentStudioOpen) || (draft.kind === "RESOURCE" && resourceStudioOpen));

  if (studioActive) {
    return <>
      <FeedbackDialog open={Boolean(failure || message)} variant={failure ? "error" : "success"}
        title={failure ? "Learning action could not be completed" : "Learning updated"}
        message={failure || message} onClose={() => { setFailure(""); setMessage(""); }} />
      {draft.kind === "QUIZ" && <QuizBuilderWorkspace
        key={editingLms?.id ?? editing ?? "new-quiz"}
        title={draft.title}
        onTitleChange={title => setDraft(current => ({ ...current, title }))}
        initialQuestions={editingLms?.quiz?.questions.map(persistedQuizQuestion) ??
          (editing ? activities.find(item => item.id === editing)?.questions?.map(legacyQuizQuestionToEditor) : undefined)}
        initialSettings={editingLms?.quiz ? persistedQuizSettings(editingLms.quiz) :
          editing ? legacyQuizSettings(activities.find(item => item.id === editing)) : DEFAULT_QUIZ_SETTINGS}
        isEditing={Boolean(editingLms || editing)}
        lockQuestionStructure={Boolean(editingLms?.studentAttemptCount)}
        keepPublishedState={editingLms?.isPublished}
        focusQuestionId={lmsFocusQuestionId ?? undefined}
        initialPreview={lmsPreviewOnly}
        previewOnly={lmsPreviewOnly}
        onClose={closeStudio}
        onSave={async ({ questions, settings, publish }) => {
          if (!draft.title.trim()) throw new Error("Enter a quiz title before saving.");
          if (editing && !editingLms) {
            await persistLegacyQuizStudio(questions, settings, publish);
            return;
          }
          await persistLmsStudio({
            type: "QUIZ",
            title: draft.title,
            moduleTitle: draft.topic || "Course materials",
            orderIndex: 0,
            publish,
            practice: draft.practice,
            categoryId: draft.practice ? null : draft.categoryId || null,
            itemWeight: draft.practice || !draft.itemWeight ? null : Number(draft.itemWeight),
            availableAt: draft.opens ? new Date(`${draft.opens}:00+08:00`).toISOString() : null,
            dueAt: draft.due ? new Date(`${draft.due}:00+08:00`).toISOString() : null,
            gradingMethod: draft.gradingMethod,
            quiz: { questions, settings }
          }, publish);
        }}
      />}
      {editing && !editingLms && <section className="border rounded p-3 d-grid gap-3">
        <div><h3 className="h6 mb-1">Assessment and availability</h3><p className="small text-secondary mb-0">These settings remain linked to the same Record Scores item when this quiz is saved or republished.</p></div>
        <label className="form-check">
          <input type="checkbox" className="form-check-input me-2" checked={draft.practice}
            disabled={disabled || busy}
            onChange={event => setDraft(current => ({ ...current, practice: event.target.checked }))}/>
          Practice only (do not include in Record Scores)
        </label>
        {!draft.practice && <>
          <label>Record Scores in
            <select className="form-select" value={draft.categoryId} disabled={disabled || busy}
              onChange={event => setDraft(current => ({ ...current, categoryId: event.target.value }))}>
              <option value="">Choose an assessment category</option>
              {categories.map(category => <option key={category.id} value={category.id}>{category.label}</option>)}
            </select>
          </label>
          <label>Item weight (%)
            <input className="form-control" type="number" min="0.01" max="100" step="0.01" value={draft.itemWeight}
              disabled={disabled || busy} onChange={event => setDraft(current => ({ ...current, itemWeight: event.target.value }))}/>
          </label>
        </>}
        <div className="row g-2">
          <div className="col-md-6"><label>Opens (Manila time)
            <input type="datetime-local" className="form-control" value={draft.opens} disabled={disabled || busy}
              onChange={event => setDraft(current => ({ ...current, opens: event.target.value }))}/>
          </label></div>
          <div className="col-md-6"><label>Deadline (Manila time)
            <input type="datetime-local" className="form-control" value={draft.due} disabled={disabled || busy}
              onChange={event => setDraft(current => ({ ...current, due: event.target.value }))}/>
          </label></div>
        </div>
        <div className="row g-2">
          <div className="col-md-6"><label>Release grade
            <select className="form-select" value={draft.releaseGrade ? "YES" : "NO"} disabled={disabled || busy}
              onChange={event => setDraft(current => ({ ...current, releaseGrade: event.target.value === "YES" }))}>
              <option value="YES">Immediately after grading</option><option value="NO">When teacher releases</option>
            </select>
          </label></div>
          <div className="col-md-6"><label>Release answers
            <select className="form-select" value={draft.releaseAnswers ? "YES" : "NO"} disabled={disabled || busy}
              onChange={event => setDraft(current => ({ ...current, releaseAnswers: event.target.value === "YES" }))}>
              <option value="NO">Keep answers hidden</option><option value="YES">Release answer key</option>
            </select>
          </label></div>
        </div>
      </section>}
      {draft.kind === "LESSON" && <LessonEditorWorkspace
        key={editingLms?.id ?? "new-lesson"}
        classId={subjectId}
        title={draft.title || "New lesson"}
        initialLesson={editingLms ? persistedLessonDocument(editingLms) : undefined}
        isEditing={Boolean(editingLms)}
        initialPreview={lmsPreviewOnly}
        previewOnly={lmsPreviewOnly}
        onClose={closeStudio}
        onSave={async (lesson, publish, contentImages) => {
          await persistLmsStudio({
            type: "LESSON",
            title: lesson.title,
            moduleId: lesson.moduleId,
            moduleTitle: draft.topic || "Course materials",
            orderIndex: lesson.orderIndex,
            publish,
            availableAt: draft.opens ? new Date(`${draft.opens}:00+08:00`).toISOString() : null,
            lesson: {
              body: lesson.body,
              contentImages,
              media: lesson.media,
              // The authenticated R2 download URL is display-only. The save API
              // verifies private objects using fileKey and requires url to be empty.
              attachments: lesson.attachments.map(file => file.storageProvider === "CLOUDFLARE_R2"
                ? { ...file, url: "" }
                : file),
              isPreview: lesson.isPreview,
              isLocked: lesson.isLocked,
              prerequisiteLessonId: lesson.prerequisiteLessonId,
              completionTrigger: lesson.completionTrigger
            }
          }, publish);
        }}
      />}
      {draft.kind === "ASSIGNMENT" && assignmentStudioOpen && <AssignmentEditorWorkspace
        key="assignment-studio"
        subjectId={subjectId}
        draft={draft}
        categories={categories}
        isEditing={Boolean(editing)}
        disabled={disabled || busy}
        publishDisabled={explorationOnly || !activitiesPublishEnabled}
        onChange={patch => setDraft(current => ({ ...current, ...patch }))}
        onClose={closeStudio}
        onSave={persistLegacyStudioActivity}
      />}
      {draft.kind === "RESOURCE" && resourceStudioOpen && <ResourceEditorWorkspace
        key="resource-studio"
        subjectId={subjectId}
        draft={draft}
        categories={categories}
        isEditing={Boolean(editing)}
        disabled={disabled || busy}
        publishDisabled={explorationOnly || !activitiesPublishEnabled}
        onChange={patch => setDraft(current => ({ ...current, ...patch }))}
        onClose={closeStudio}
        onSave={persistLegacyStudioActivity}
      />}
    </>;
  }

  return <section className="surface mb-3" aria-labelledby="class-learning-heading">
    <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
      <div>
        <h2 id="class-learning-heading" className="mb-0">Class learning</h2>
        <p className="small text-secondary mb-0">Create learning materials, assignments, quizzes, and lessons for this class.</p>
      </div>
      <div className="d-flex flex-wrap gap-2 align-items-center">
        {(locked || featureReadOnly) && <button type="button" className="btn btn-outline-secondary btn-sm"
          onClick={() => setLockNoticeOpen(true)} aria-haspopup="dialog">Why is adding learning disabled?</button>}
        <button className="btn btn-primary btn-sm" disabled={disabled} type="button"
          title={locked || featureReadOnly ? lockNotice : undefined}
          onClick={() => { setFormOpen(false); setChoosing(current => !current); }}>Add learning</button>
      </div>
    </div>
    <LiveQuizTeaser audience="teacher" />
    {locked && <div className="alert alert-warning d-flex flex-wrap justify-content-between align-items-center gap-2" role="status">
      <div><strong>Learning authoring is locked.</strong> This class&apos;s grade record is {gradeStatusLabel}. To protect submitted grades, new learning items and edits are unavailable until the class returns to Draft.</div>
      <button type="button" className="btn btn-sm btn-outline-dark" onClick={() => setLockNoticeOpen(true)}>How do I unlock it?</button>
    </div>}
    {readOnly && <p className="alert alert-info" role="status">Demo account · read-only. Use a regular teacher account to create or manage learning items.</p>}
    {!readOnly && activitiesReadOnly && <p className="alert alert-info" role="status">Learning items are in read-only mode for this Production environment.</p>}
    {explorationOnly && !featureReadOnly && <p className="alert alert-info" role="status">Exploration mode · you can create, edit, and preview drafts and manage the question bank. Publishing, submissions, grading, and changes to opened learning items are disabled.</p>}
    <FeedbackDialog open={Boolean(failure || message)} variant={failure ? "error" : "success"} title={failure ? "Learning action could not be completed" : "Learning updated"} message={failure || message} onClose={() => { setFailure(""); setMessage(""); }} />
    <FeedbackDialog open={lockNoticeOpen} variant="info" title={locked ? "This class's learning items are locked" : "Learning-item editing is unavailable"}
      message={lockNotice} onClose={() => setLockNoticeOpen(false)}
      actionLabel={locked && onOpenFinalGrades ? "Open Final grades & submit" : undefined}
      onAction={locked ? onOpenFinalGrades : undefined} dismissLabel="Close" />
    <AddActivityModal open={choosing && !featureReadOnly} disabled={disabled}
      onClose={() => setChoosing(false)} onSelect={kind => edit(undefined, kind)} />
    {lmsModules.length > 0 && <section className="border rounded p-3 mb-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div><h3 className="h6 mb-0">Course modules</h3><small className="text-secondary">Persisted lessons and quizzes in this class.</small></div>
        <span className="small text-secondary">{lmsModules.reduce((sum, module) => sum + module.activities.length, 0)} item(s)</span>
      </div>
      <div className="d-grid gap-3">
        {lmsModules.map(module => <section key={module.id}>
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
            {editingLmsModuleId === module.id ? (
              <form className="d-flex flex-wrap align-items-center gap-2 w-100"
                onSubmit={event => void saveLmsModuleTitle(event, module.id)}>
                <label className="visually-hidden" htmlFor={`lms-module-title-${module.id}`}>Course module title</label>
                <input id={`lms-module-title-${module.id}`} className="form-control form-control-sm"
                  style={{ maxWidth: "360px" }} value={lmsModuleTitleDraft} maxLength={160} autoFocus required
                  disabled={busy} onChange={event => setLmsModuleTitleDraft(event.target.value)} />
                <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !lmsModuleTitleDraft.trim()}>
                  {busy ? "Saving…" : "Save"}
                </button>
                <button type="button" className="btn btn-sm btn-outline-secondary"
                  disabled={busy} onClick={cancelLmsModuleEdit}>Cancel</button>
              </form>
            ) : <>
              <strong>{module.title}</strong>
              <button type="button" className="btn btn-sm btn-outline-secondary"
                disabled={disabled || busy} title={actionDisabledReason ?? "Rename this course module."}
                aria-label={`Edit module ${module.title}`}
                onClick={() => startLmsModuleEdit(module)}>Edit module</button>
            </>}
          </div>
          <ul className="list-group list-unstyled">
            {module.activities.map(activity => {
              const pending = activity.quiz?.attempts.filter(attempt => attempt.status === "NEEDS_MANUAL_GRADING") ?? [];
              const completedAttempts = activity.quiz?.attempts.filter(attempt =>
                attempt.submittedAt && attempt.status === "SUBMITTED"
              ).slice(0, 6) ?? [];
              const assessedScoreCount = activity.assessedScoreCount ?? 0;
              const studentAttemptCount = activity.studentAttemptCount ?? 0;
              const lessonProgressCount = activity.lessonProgressCount ?? 0;
              const removeDisabled = assessedScoreCount > 0 || studentAttemptCount > 0 || lessonProgressCount > 0;
              const removeDisabledReason = assessedScoreCount > 0
                ? `Cannot delete: ${assessedScoreCount} student(s) already have recorded assessment scores. Keep this item as Draft to preserve its Record Scores history.`
                : studentAttemptCount > 0
                  ? `Cannot delete: ${studentAttemptCount} student quiz attempt(s) already exist. Keep this item as Draft to preserve responses and grades.`
                  : lessonProgressCount > 0
                    ? `Cannot delete: ${lessonProgressCount} student lesson progress record(s) already exist. Keep this item as Draft to preserve learning history.`
                    : undefined;
              return <ActivityListItem
                key={activity.id}
                title={activity.title}
                description={activity.type === "QUIZ" ? "Quiz" : "Lesson"}
                metadata={<>
                  {activity.quiz && <span className={styles.activityMetaTag}>{activity.quiz.questions.length} question(s)</span>}
                  {activity.type === "QUIZ" && <span className={styles.activityMetaTag}>{learningAssessmentTarget(activity.categoryId, activity.practice, categories)}</span>}
                  {activity.type === "QUIZ" && activity.quiz && <span className={styles.activityMetaTag}>{activity.quiz.questions.reduce((sum, question) => sum + question.points, 0)} points</span>}
                  {activity.availableAt && <span className={styles.activityMetaTag}>Opens {formatDate(activity.availableAt)}</span>}
                  {activity.dueAt && <span className={styles.activityMetaTag}>Due {formatDate(activity.dueAt)}</span>}
                </>}
                statusLabel={activity.isPublished ? "Published" : "Draft"}
                isDraft={!activity.isPublished}
                isPublished={activity.isPublished}
                disabled={disabled || busy}
                disabledReason={actionDisabledReason}
                publishDisabled={explorationOnly || !activitiesPublishEnabled}
                previewDisabled={busy}
                onPreview={() => previewLmsActivity(activity, module.title)}
                onEdit={() => editLmsDraft(activity, module.title)}
                onPublish={() => void publishLmsDraft(activity, module.title)}
                onMoveToDraft={activity.isPublished ? () => void moveLmsToDraft(activity) : undefined}
                moveToDraftDisabled={explorationOnly}
                moveToDraftDisabledReason="Moving published LMS items to Draft is disabled in exploration mode."
                removeDisabled={removeDisabled}
                removeDisabledReason={removeDisabledReason}
                onRemove={() => void removeLmsDraft(activity)}
              >
                {activity.type === "QUIZ" && activity.quiz && <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-2">
                  <span className="small text-secondary">
                    Answer-key review: {activity.quiz.releaseAnswers ? "Released for fully graded attempts" : "Hidden"}
                  </span>
                  <button type="button"
                    className={"btn btn-sm " + (activity.quiz.releaseAnswers ? "btn-outline-secondary" : "btn-outline-success")}
                    disabled={featureReadOnly || busy}
                    onClick={() => void setLmsQuizAnswerRelease(activity, !activity.quiz!.releaseAnswers)}>
                    {activity.quiz.releaseAnswers ? "Hide answer keys" : "Release answer keys"}
                  </button>
                </div>}
                {pending.length > 0 && <div className="d-grid gap-1 mt-2">
                  {pending.map(attempt => <div key={attempt.id} className="d-flex flex-wrap justify-content-between align-items-center gap-2 small">
                    <span>{attempt.student.fullName} · Attempt {attempt.attemptNumber} · Awaiting written-answer review</span>
                    <button type="button" className="btn btn-sm btn-outline-warning"
                      disabled={disabled} onClick={() => openManualGrading(activity, attempt)}>Grade written answers</button>
                  </div>)}
                </div>}
                {activity.type === "QUIZ" && activity.quiz && <LmsQuizItemAnalysis
                  quizId={activity.quiz.id}
                  onReviseItem={questionId => editLmsDraft(activity, module.title, questionId)}
                />}
                {completedAttempts.length > 0 && <div className="d-grid gap-1 mt-2">
                  {completedAttempts.map(attempt => <div key={attempt.id} className="d-flex flex-wrap justify-content-between align-items-center gap-2 small">
                    <span>{attempt.enrollment?.studentName || attempt.student.fullName} · Attempt {attempt.attemptNumber} · Submitted</span>
                    <button type="button" className="btn btn-sm btn-outline-primary"
                      onClick={() => reviewLmsAttempt(activity, attempt)}>Review attempt</button>
                  </div>)}
                </div>}
              {activity.type === "QUIZ" && activity.quiz && activity.isPublished && <LiveQuizHostLauncher quizId={activity.quiz.id} disabled={disabled || busy} />}
              </ActivityListItem>;
            })}
          </ul>
        </section>)}
      </div>
    </section>}
    {lmsAttemptReview && <section className="border border-primary rounded p-3 mb-3 d-grid gap-3"
      id={initialLmsAttemptId === lmsAttemptReview.attempt.id ? `monitor-lms-quiz-${lmsAttemptReview.attempt.id}` : undefined}>
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
        <div>
          <h3 className="h6 mb-1">Quiz attempt review</h3>
          <p className="small text-secondary mb-0">
            {lmsAttemptReview.activityTitle} · {lmsAttemptReview.attempt.enrollment?.studentName || lmsAttemptReview.attempt.student.fullName}
            {" · "}Attempt {lmsAttemptReview.attempt.attemptNumber}
            {lmsAttemptReview.attempt.submittedAt ? ` · ${formatDate(lmsAttemptReview.attempt.submittedAt)}` : ""}
          </p>
        </div>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setLmsAttemptReview(null)}>Close review</button>
      </div>
      {lmsAttemptReview.questions.map((question, index) => {
        const response = lmsAttemptReview.attempt.responses.find(item => item.questionId === question.id);
        return <article className="border rounded p-3 d-grid gap-2" key={question.id}>
          <div><strong>{index + 1}. {question.prompt}</strong>
            <small className="d-block text-secondary">{question.questionType.replace(/_/g, " ")} · {question.points} max points</small>
          </div>
          <div className="rounded p-2 bg-body-tertiary">
            <small className="text-secondary d-block mb-1">Student response</small>
            <div className="text-break" style={{ whiteSpace: "pre-wrap" }}>{responseText(response?.studentAnswerJson)}</div>
            {responseAttachments(response?.studentAnswerJson).map(file => <a key={file.fileKey}
              className="small d-block text-break mt-1"
              href={"/api/lms/quiz-responses/download?attemptId=" + encodeURIComponent(lmsAttemptReview.attempt.id) +
                "&questionId=" + encodeURIComponent(question.id) + "&fileKey=" + encodeURIComponent(file.fileKey)}
              target="_blank" rel="noreferrer">Download securely · {file.fileName}</a>)}
          </div>
          {response?.pointsEarned !== null && response?.pointsEarned !== undefined &&
            <small className="text-secondary">Earned: {response.pointsEarned} / {question.points}</small>}
          {response?.instructorFeedback && <p className="small mb-0">Feedback: {response.instructorFeedback}</p>}
        </article>;
      })}
    </section>}
    {manualGrading && <form
      id={initialLmsAttemptId === manualGrading.attempt.id ? `monitor-lms-quiz-${manualGrading.attempt.id}` : undefined}
      className="border rounded p-3 mb-3 d-grid gap-3" onSubmit={submitManualGrading}>
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
        <div><h3 className="h6 mb-1">Review written answers</h3>
          <p className="small text-secondary mb-0">{manualGrading.activityTitle} · {manualGrading.attempt.student.fullName} · Attempt {manualGrading.attempt.attemptNumber}</p>
        </div>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setManualGrading(null)} disabled={busy}>Close</button>
      </div>
      {manualGrading.questions.map(question => {
        const response = manualGrading.attempt.responses.find(item => item.questionId === question.id);
        return <section className="border rounded p-3 d-grid gap-2" key={question.id}>
          <div><strong>{question.prompt}</strong><small className="d-block text-secondary">{question.questionType === "ESSAY" ? "Essay" : "Short answer"} · {question.points} max points</small></div>
          <div className="rounded p-2 bg-body-tertiary">
            <small className="text-secondary d-block mb-1">Student response</small>
            <div className="text-break" style={{ whiteSpace: "pre-wrap" }}>{responseText(response?.studentAnswerJson)}</div>
            {responseAttachments(response?.studentAnswerJson).length > 0 && <div className="mt-2 d-grid gap-1">
              <small className="text-secondary fw-semibold">Student file attachments</small>
              {responseAttachments(response?.studentAnswerJson).map(file => <a key={file.fileKey}
                className="small text-break"
                href={"/api/lms/quiz-responses/download?attemptId=" + encodeURIComponent(manualGrading.attempt.id) +
                  "&questionId=" + encodeURIComponent(question.id) + "&fileKey=" + encodeURIComponent(file.fileKey)}
                target="_blank" rel="noreferrer">
                Download securely · {file.fileName} · {(file.fileSize / 1024).toFixed(0)} KB
              </a>)}
            </div>}
          </div>
          <label className="form-label mb-0">Points earned
            <input className="form-control" type="number" min="0" max={question.points} step="0.01"
              required value={manualScores[question.id] ?? ""}
              onChange={event => setManualScores(current => ({ ...current, [question.id]: event.target.value }))} />
          </label>
          <label className="form-label mb-0">Feedback for this response
            <textarea className="form-control" rows={2} maxLength={4000}
              value={manualFeedback[question.id] ?? ""}
              onChange={event => setManualFeedback(current => ({ ...current, [question.id]: event.target.value }))} />
          </label>
        </section>;
      })}
      <div className="d-flex flex-wrap justify-content-end gap-2">
        <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={() => setManualGrading(null)}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving grades…" : "Finalize written grades"}
        </button>
      </div>
    </form>}
    {formOpen && (!featureReadOnly || lmsPreviewOnly) && <form className="border rounded p-3 mb-3 d-grid gap-3" onSubmit={saveDraft}>
      <h3 className="h6 mb-0">{draft.kind === "QUIZ"
        ? (editingLms ? "Edit Quiz" : editing ? "Edit legacy Quiz" : "Create Quiz")
        : draft.kind === "LESSON"
          ? (editingLms || editing ? "Edit Lesson" : "Create Lesson")
          : `${editing ? "Edit" : "New"} ${activityLabels[draft.kind].toLowerCase()}`}</h3>
      {draft.kind === "QUIZ" && !quizStudioOpen && !editing && <div className="lms-builder-preview d-flex flex-wrap justify-content-between align-items-center gap-2">
        <div><strong className="d-block">{editing ? "Edit Quiz" : "Create Quiz"}</strong><small className="text-secondary">Use the full question builder for all supported question types.</small></div>
        <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => setQuizStudioOpen(true)}>
          {editing ? "Open Edit Quiz" : "Open Create Quiz"}
        </button>
      </div>}
      {draft.kind === "QUIZ" && quizStudioOpen && <QuizBuilderWorkspace
        key={editingLms?.id ?? "new-quiz"}
        title={draft.title}
        onTitleChange={title => setDraft(current => ({ ...current, title }))}
        initialQuestions={editingLms?.quiz?.questions.map(persistedQuizQuestion)}
        initialSettings={editingLms?.quiz ? persistedQuizSettings(editingLms.quiz) : DEFAULT_QUIZ_SETTINGS}
        isEditing={Boolean(editingLms)}
        initialPreview={lmsPreviewOnly}
        previewOnly={lmsPreviewOnly}
        onClose={() => {
          setQuizStudioOpen(false);
          if (lmsPreviewOnly) {
            setFormOpen(false);
            setEditingLms(null);
            setLmsActivityId(null);
          }
          setLmsPreviewOnly(false);
        }}
        onSave={async ({ questions, settings, publish }) => {
          if (!draft.title.trim()) throw new Error("Enter a quiz title before saving.");
          await persistLmsStudio({
            type: "QUIZ",
            title: draft.title,
            moduleTitle: draft.topic || "Course materials",
            orderIndex: 0,
            publish,
            practice: draft.practice,
            categoryId: draft.practice ? null : draft.categoryId || null,
            itemWeight: draft.practice || !draft.itemWeight ? null : Number(draft.itemWeight),
            availableAt: draft.opens ? new Date(`${draft.opens}:00+08:00`).toISOString() : null,
            dueAt: draft.due ? new Date(`${draft.due}:00+08:00`).toISOString() : null,
            gradingMethod: draft.gradingMethod,
            quiz: { questions, settings }
          }, publish);
        }}
      />}
      {draft.kind === "LESSON" && !lessonStudioOpen && !editing && <div className="lms-builder-preview d-flex flex-wrap justify-content-between align-items-center gap-2">
        <div><strong className="d-block">{editing ? "Edit Lesson" : "Create Lesson"}</strong><small className="text-secondary">Open the lesson editor for content, media, attachments, and access settings.</small></div>
        <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => setLessonStudioOpen(true)}>
          {editing ? "Open Edit Lesson" : "Open Create Lesson"}
        </button>
      </div>}
      {draft.kind === "LESSON" && lessonStudioOpen && <LessonEditorWorkspace
        key={editingLms?.id ?? "new-lesson"}
        classId={subjectId}
        title={draft.title || "New lesson"}
        initialLesson={editingLms ? persistedLessonDocument(editingLms) : undefined}
        isEditing={Boolean(editingLms)}
        initialPreview={lmsPreviewOnly}
        previewOnly={lmsPreviewOnly}
        onClose={() => {
          setLessonStudioOpen(false);
          if (lmsPreviewOnly) {
            setFormOpen(false);
            setEditingLms(null);
            setLmsActivityId(null);
          }
          setLmsPreviewOnly(false);
        }}
        onSave={async (lesson, publish, contentImages) => {
          await persistLmsStudio({
            type: "LESSON",
            title: lesson.title,
            moduleId: lesson.moduleId,
            moduleTitle: draft.topic || "Course materials",
            orderIndex: lesson.orderIndex,
            publish,
            availableAt: draft.opens ? new Date(`${draft.opens}:00+08:00`).toISOString() : null,
            lesson: {
              body: lesson.body,
              contentImages,
              media: lesson.media,
              // The authenticated R2 download URL is display-only. The save API
              // verifies private objects using fileKey and requires url to be empty.
              attachments: lesson.attachments.map(file => file.storageProvider === "CLOUDFLARE_R2"
                ? { ...file, url: "" }
                : file),
              isPreview: lesson.isPreview,
              isLocked: lesson.isLocked,
              prerequisiteLessonId: lesson.prerequisiteLessonId,
              completionTrigger: lesson.completionTrigger
            }
          }, publish);
        }}
      />}
      <fieldset className="d-grid gap-2"><legend className="h6">General</legend>
      <label>Title<input className="form-control" value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} maxLength={120} required/></label>
      <label>Topic or lesson<input className="form-control" maxLength={100} value={draft.topic} onChange={event => setDraft({ ...draft, topic: event.target.value })}/></label>
      <div className="d-grid gap-2">
        <label className="form-label mb-0">Instructions and learning guidance</label>
        <ActivityRichEditor value={draft.instructions} onChange={instructions => setDraft(current => ({ ...current, instructions }))} disabled={disabled}
          imageUpload={{ classId: subjectId, purpose: "CLASS_ACTIVITY", pendingImages: legacyContentImages.instructions ?? [],
            onPendingImagesChange: images => updateLegacyContentImages("instructions", images) }} />
        <small className="text-secondary">{draft.instructions.replace(/<[^>]*>/g, "").replace(/&(?:nbsp|amp|lt|gt|quot|#39);/gi, "x").length.toLocaleString()} / 8,000 characters</small>
      </div>
      {draft.kind !== "QUIZ" && <label>Learning material (optional Google Drive link)
        <input type="url" className="form-control" maxLength={2048} value={draft.materialUrl} onChange={event => setDraft({ ...draft, materialUrl: event.target.value })}/>
        <small>Give enrolled students permission to view the file in Drive.</small>
      </label>}
      </fieldset>
      <fieldset className="d-grid gap-2"><legend className="h6">Availability</legend>
      <label>Opens (Manila time)<input type="datetime-local" className="form-control" value={draft.opens} onChange={event => setDraft({ ...draft, opens: event.target.value })}/>
        <small>Leave blank for immediate access when published.</small></label>
      {["ASSIGNMENT", "QUIZ"].includes(draft.kind) && <label>Deadline (Manila time)<input type="datetime-local" className="form-control" value={draft.due} onChange={event => setDraft({ ...draft, due: event.target.value })}/></label>}
      </fieldset>
      {["ASSIGNMENT", "QUIZ"].includes(draft.kind) && <fieldset className="d-grid gap-2"><legend className="h6">Grading</legend>
      <label><input type="checkbox" className="form-check-input me-2" checked={draft.practice} onChange={event => setDraft({ ...draft, practice: event.target.checked })}/>Practice only</label>
      {!draft.practice && <>
        <label>Record scores in<select className="form-select" value={draft.categoryId} onChange={event => setDraft({ ...draft, categoryId: event.target.value })}>
          <option value="">Choose before opening</option>
          {categories.map(category => <option key={category.id} value={category.id}>{category.label}</option>)}
        </select></label>
        {!categories.length && <p className="small text-secondary mb-0">Create an assessment category in Grading setup before opening a graded learning item.</p>}
        <label>Item weight (%)<input className="form-control" type="number" min="0.01" max="100" step="0.01" value={draft.itemWeight} onChange={event => setDraft({ ...draft, itemWeight: event.target.value })}/>
          <small>Leave blank if the category uses points without item weights.</small></label>
      </>}
      {draft.kind === "ASSIGNMENT" && <label>Maximum points<input className="form-control" type="number" min="0.01" step="0.01" max="100000" required value={draft.maxScore} onChange={event => setDraft({ ...draft, maxScore: event.target.value })}/></label>}
      </fieldset>}
      {draft.kind === "QUIZ" && !quizStudioOpen && <p className="small text-secondary mb-0">
        {editing ? "Existing legacy quiz questions are retained when saving this record. New quiz questions are created in the full Create Quiz editor." : "Create and configure questions in the full Create Quiz editor above."}
      </p>}
      {draft.kind === "LESSON" && <fieldset className="d-grid gap-3"><legend className="h6">Lesson pages</legend>
        <p className="small text-secondary">Add rich-content pages, sequential links, and optional branch choices.</p>
        {draft.lessonPages.map((page, index) => {
          const updatePage = (patch: Partial<LessonPage>) => setDraft({ ...draft,
            lessonPages: draft.lessonPages.map((item, position) => position === index ? { ...item, ...patch } : item) });
          return <section className="border rounded p-3 d-grid gap-2" key={page.id}>
            <label>Page {index + 1} title<input className="form-control" maxLength={120} required value={page.title} onChange={e => updatePage({ title: e.target.value })}/></label>
            <ActivityRichEditor value={page.content} onChange={content => updatePage({ content })} disabled={disabled}
              imageUpload={{ classId: subjectId, purpose: "CLASS_ACTIVITY", pendingImages: legacyContentImages["page:" + page.id] ?? [],
                onPendingImagesChange: images => updateLegacyContentImages("page:" + page.id, images) }} />
            <label>Next page<select className="form-select" value={page.nextPageId ?? ""} onChange={e => updatePage({ nextPageId: e.target.value || null })}><option value="">End lesson</option>{draft.lessonPages.filter(other => other.id !== page.id).map(other => <option key={other.id} value={other.id}>{other.title}</option>)}</select></label>
            {page.branches.map((branch, branchIndex) => <div className="row g-2" key={branchIndex}>
              <div className="col"><input className="form-control" aria-label="Branch answer" value={branch.label} onChange={e => updatePage({ branches: page.branches.map((item, i) => i === branchIndex ? { ...item, label: e.target.value } : item) })}/></div>
              <div className="col"><select className="form-select" aria-label="Branch destination" value={branch.targetPageId} onChange={e => updatePage({ branches: page.branches.map((item, i) => i === branchIndex ? { ...item, targetPageId: e.target.value } : item) })}>{draft.lessonPages.filter(other => other.id !== page.id).map(other => <option key={other.id} value={other.id}>{other.title}</option>)}</select></div>
              <div className="col-auto"><button type="button" className="btn btn-outline-secondary" onClick={() => updatePage({ branches: page.branches.filter((_, i) => i !== branchIndex) })}>Remove</button></div>
            </div>)}
            <button type="button" className="btn btn-sm btn-outline-primary" disabled={draft.lessonPages.length < 2 || page.branches.length >= 8}
              onClick={() => updatePage({ branches: [...page.branches, { label: "Continue", targetPageId: draft.lessonPages.find(other => other.id !== page.id)!.id }] })}>Add branch choice</button>
            {draft.lessonPages.length > 1 && <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setDraft({ ...draft, lessonPages: draft.lessonPages.filter((_, i) => i !== index) })}>Remove page</button>}
          </section>;
        })}
        <button type="button" className="btn btn-outline-primary" disabled={draft.lessonPages.length >= 50} onClick={() => setDraft({ ...draft, lessonPages: [...draft.lessonPages, { id: crypto.randomUUID(), title: "New page", content: "<p></p>", nextPageId: null, branches: [] }] })}>Add lesson page</button>
      </fieldset>}
      <div className="d-flex flex-wrap gap-2">
        {!(["QUIZ", "LESSON"].includes(draft.kind) && !editing) &&
          <button className="btn btn-primary" disabled={disabled}>Save draft</button>}
        <button type="button" className="btn btn-outline-secondary" onClick={() => setFormOpen(false)}>Cancel</button>
      </div>
    </form>}
    {legacyPreview && <div className="modal d-block" role="dialog" aria-modal="true"
      aria-labelledby="legacy-learning-preview-title" style={{ background: "rgba(0,0,0,.48)" }}>
      <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
        <div className="modal-content">
          <div className="modal-header">
            <div><p className="small text-secondary mb-1">{activityLabels[legacyPreview.kind]} · Student preview</p>
              <h3 id="legacy-learning-preview-title" className="modal-title fs-5">{legacyPreview.title}</h3></div>
            <button type="button" className="btn-close" aria-label="Close preview" onClick={() => setLegacyPreview(null)}/>
          </div>
          <div className="modal-body d-grid gap-3">
            {containsExternalStorageLink(legacyPreview.instructions) && <p className="alert alert-info small py-2 mb-0" role="note">This activity links to content hosted outside SAGA. The provider controls access; check the link with an authorized student account and ask the owner to grant access if needed.</p>}
            {legacyPreview.instructions && <div className="lesson-content" dangerouslySetInnerHTML={{ __html: legacyPreview.instructions }} />}
            {safeExternalAttachmentUrl(legacyPreview.materialUrl) && <p className="mb-0">
              <a href={safeExternalAttachmentUrl(legacyPreview.materialUrl)} target="_blank" rel="noopener noreferrer">Open learning material ↗</a>
            </p>}
            {legacyPreview.attachments?.map(file => <DocumentAttachmentViewer key={file.id} file={file} compact />)}
            {legacyPreview.kind === "ASSIGNMENT" && <p className="small text-secondary mb-0">
              {legacyPreview.maxScore} points{legacyPreview.practice ? " · Practice only" : ""}
              {legacyPreview.dueAt ? ` · Due ${formatDate(legacyPreview.dueAt)} Manila time` : ""}
            </p>}
            {legacyPreview.kind === "QUIZ" && legacyPreview.questions?.map((question, index) => <section key={question.id} className="border rounded p-3">
              <strong>{index + 1}. {question.prompt}</strong>
              <div className="small text-secondary mt-1">{question.points} point(s)</div>
              {question.options.map((option, optionIndex) => <div key={optionIndex} className="small py-1">{String.fromCharCode(65 + optionIndex)}. {option}</div>)}
            </section>)}
            {legacyPreview.kind === "LESSON" && legacyPreview.lessonPages?.map((page, index) => <section key={page.id} className="border rounded p-3">
              <h4 className="h6">Page {index + 1}: {page.title}</h4>
              <p className="mb-0" style={{ whiteSpace: "pre-wrap" }}>{page.content.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim()}</p>
            </section>)}
            {!legacyPreview.instructions && !safeExternalAttachmentUrl(legacyPreview.materialUrl) &&
              !legacyPreview.attachments?.length && !legacyPreview.questions?.length && !legacyPreview.lessonPages?.length &&
              <p className="text-secondary mb-0">No student-facing content has been added yet.</p>}
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={() => setLegacyPreview(null)}>Close preview</button>
          </div>
        </div>
      </div>
    </div>}
    {publishTarget && publicationTarget && <div className="modal d-block" role="dialog" aria-modal="true" aria-labelledby="activity-publication-heading"
      onKeyDown={event => { if (event.key === "Escape") setPublishTarget(null); }} style={{ background: "rgba(0,0,0,.48)" }}>
      <div className="modal-dialog modal-dialog-centered"><div className="modal-content">
        <div className="modal-header">
          <div><h3 id="activity-publication-heading" className="modal-title fs-5">{isRescheduling ? "Change publication schedule" : "Publish activity"}</h3>
            <p className="small text-secondary mb-0">{publicationTarget.title}</p></div>
          <button type="button" className="btn-close" aria-label="Close" onClick={() => setPublishTarget(null)}/>
        </div>
        <div className="modal-body d-grid gap-3">
          <fieldset className="d-grid gap-2"><legend className="h6 mb-1">When should students see this learning item?</legend>
            <label className="border rounded p-3 d-flex gap-2 align-items-start">
              <input className="form-check-input mt-1" type="radio" name="activity-publish-mode" value="NOW" checked={publishMode === "NOW"} onChange={() => setPublishMode("NOW")}/>
              <span><strong>Publish now</strong><small className="d-block text-secondary">Make the learning item visible to enrolled students immediately.</small></span>
            </label>
            <label className="border rounded p-3 d-flex gap-2 align-items-start">
              <input className="form-check-input mt-1" type="radio" name="activity-publish-mode" value="SCHEDULE" checked={publishMode === "SCHEDULE"} onChange={() => setPublishMode("SCHEDULE")}/>
              <span><strong>Schedule publication</strong><small className="d-block text-secondary">Keep it hidden from students until the selected date and time.</small></span>
            </label>
          </fieldset>
          {publishMode === "SCHEDULE" && <label>Publish on (Manila time)
            <input type="datetime-local" className="form-control" value={publishAtInput} min={dateInput(new Date().toISOString())}
              onChange={event => setPublishAtInput(event.target.value)} required/>
            <small className="text-secondary">The selected time must be in the future and before the activity deadline.</small>
          </label>}
          <p className="small text-secondary mb-0">This controls when the learning item appears in the student portal. The separate “Opens” setting still controls when students can start the quiz or submit work.</p>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={() => setPublishTarget(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={disabled || explorationOnly || !activitiesPublishEnabled || (publishMode === "SCHEDULE" && !publishAtInput)} onClick={() => void confirmPublication()}>
            {publishMode === "NOW" ? "Publish now" : isRescheduling ? "Update schedule" : "Schedule publication"}
          </button>
        </div>
      </div></div>
    </div>}
    {formOpen && draft.kind === "QUIZ" && useBank && <details className="border rounded p-3 mb-3">
      <summary>Question bank · {bank.length} recent questions</summary>
      <p className="small text-secondary mt-2 mb-2">Multiple choice and true/false. Each correct answer earns one point.</p>
      <datalist id="bank-topics">{topics.map(topic => <option key={topic} value={topic}/>)}</datalist>
      <form onSubmit={addQuestion} className="d-grid gap-2">
        <label>Topic or lesson<input name="topic" className="form-control" maxLength={100} list="bank-topics"/></label>
        <label>Question type<select className="form-select" value={questionKind} onChange={event => setQuestionKind(event.target.value as QuestionType)}>
          <option value="MULTIPLE_CHOICE">Multiple choice</option><option value="TRUE_FALSE">True / False</option><option value="SHORT_ANSWER">Short answer</option><option value="ESSAY">Essay</option>
        </select></label>
        <label>Question<textarea name="prompt" className="form-control" required maxLength={1000} rows={2}/></label>
        <label>Points<input name="points" className="form-control" type="number" min="0.01" max="1000" step="0.01" defaultValue="1" required/></label>
        {questionKind === "MULTIPLE_CHOICE"
          ? <><label>Answer options, one per line<textarea name="options" className="form-control" required rows={4} maxLength={1806}/></label>
            <label>Correct option number<input className="form-control" name="answer" type="number" min="1" max="6" required/></label></>
          : questionKind === "TRUE_FALSE"
            ? <label>Correct answer<select name="answer" className="form-select"><option value="1">True</option><option value="2">False</option></select></label>
            : questionKind === "SHORT_ANSWER" ? <label>Expected answer<input name="answerText" className="form-control" maxLength={500} required/></label>
            : <p className="small text-secondary">Essay questions are manually graded.</p>}
        <button className="btn btn-outline-primary justify-self-start" disabled={disabled}>Save question</button>
      </form>
      {bank.length > 0 && <details className="mt-3">
        <summary>Manage question topics</summary>
        <div className="overflow-auto" style={{ maxHeight: 300 }}>
          {bank.map(question => <form key={question.id + question.topic} className="border-bottom py-2" onSubmit={event => {
            event.preventDefault();
            void save({ action: "tag-question", questionId: question.id, topic: new FormData(event.currentTarget).get("topic") }, "Question topic saved.");
          }}>
            <label className="w-100 text-break">{question.prompt}<input aria-label={`Topic for ${question.prompt}`} name="topic" className="form-control my-1" maxLength={100} list="bank-topics" defaultValue={question.topic ?? ""}/></label>
            <button className="btn btn-sm btn-outline-secondary" disabled={disabled}>Save topic</button>
          </form>)}
        </div>
      </details>}
    </details>}
    {activities.length > 0 && <div className="d-flex flex-wrap align-items-end justify-content-between gap-2 mb-3" aria-label="Filter class learning">
      <label className="small mb-0">Show
        <select id="activity-status" className="form-select form-select-sm mt-1" value={activityStatus} onChange={event => setActivityStatus(event.target.value)}>
          <option value="ALL">All learning</option><option value="DRAFT">Draft</option><option value="SCHEDULED">Scheduled</option><option value="PUBLISHED">Published</option><option value="CLOSED">Closed</option>
        </select>
      </label>
      <small className="text-secondary">{visibleActivities.length} of {activities.length} learning items</small>
      {activities.length > 8 && <details className="ms-auto">
        <summary className="btn btn-sm btn-outline-secondary">Find learning</summary>
        <label className="small d-block mt-2" htmlFor="activity-search">Search by title or topic
          <input id="activity-search" type="search" className="form-control form-control-sm mt-1" placeholder="Enter a title or topic" value={activitySearch} onChange={event => setActivitySearch(event.target.value)}/>
        </label>
      </details>}
    </div>}
    {loading ? <p role="status">Loading learning items…</p> : !activities.length ? <p className="text-secondary">No learning items in this class yet.</p>
      : !visibleActivities.length ? <p className="text-secondary">No learning items match the selected filters.</p> : null}
    <ul className="list-group mb-3">
      {visibleActivities.map(activity => {
        const scheduled = isScheduled(activity);
        const statusLabel = scheduled ? "Scheduled"
          : activity.status === "OPEN" ? "Published" : activity.status === "CLOSED" ? "Closed" : "Draft";
        const assessmentTarget = ["ASSIGNMENT", "QUIZ"].includes(activity.kind)
          ? learningAssessmentTarget(activity.categoryId, activity.practice, categories) : "";
        const description = activityLabels[activity.kind];
        const lateWorkOpen = activity.status === "OPEN" && activity.kind === "ASSIGNMENT" && activity.dueAt && Date.parse(activity.dueAt) <= clockNow;
        const assessedScoreCount = activity.assessedScoreCount ?? 0;
        const submissionCount = activity._count?.submissions ?? 0;
        const quizAttemptCount = activity._count?.quizAttempts ?? 0;
        const removeDisabled = assessedScoreCount > 0 || submissionCount > 0 || quizAttemptCount > 0;
        const removeDisabledReason = assessedScoreCount > 0
          ? `Cannot delete: ${assessedScoreCount} student(s) already have recorded assessment scores. Keep this item as Draft to preserve its Record Scores history.`
          : submissionCount > 0 || quizAttemptCount > 0
            ? `Cannot delete: students already have ${submissionCount} submission(s) and ${quizAttemptCount} quiz attempt(s). Keep this item as Draft to preserve their work.`
            : undefined;
        const extraActions = activity.status === "OPEN"
          ? activity.publishAt && Date.parse(activity.publishAt) > clockNow
            ? <button type="button" className="btn btn-sm btn-outline-primary" disabled={actionDisabled}
                onClick={() => openPublicationDialog(activity)}>Change schedule</button>
            : activity.kind === "RESOURCE" ? null
              : <button type="button" className="btn btn-sm btn-outline-secondary" disabled={actionDisabled}
                  onClick={() => void save({ action: "close", subjectId, activityId: activity.id },
                    "Submissions closed.")}>Close submissions</button>
          : null;
        return <ActivityListItem
          key={activity.id}
          title={activity.title}
          description={description}
          metadata={<>
            {activity.topic && <span className={styles.activityMetaTag}>{activity.topic}</span>}
            {activity.kind === "RESOURCE"
              ? <span className={styles.activityMetaTag}>Read only</span>
              : activity.practice
                ? <span className={styles.activityMetaTag}>Practice only</span>
                : <span className={styles.activityMetaTag}>{activity.maxScore} points</span>}
            {assessmentTarget && <span className={styles.activityMetaTag}>{assessmentTarget}</span>}
            {activity.availableAt && <span className={styles.activityMetaTag}>Opens {formatDate(activity.availableAt)}</span>}
            {activity.dueAt && <span className={styles.activityMetaTag}>Due {formatDate(activity.dueAt)}</span>}
            {scheduled && activity.publishAt && <span className={styles.activityMetaTag}>Publishes {formatDate(activity.publishAt)} Manila time</span>}
            {lateWorkOpen && <span className={styles.activityMetaTag}>Late work accepted until submissions close</span>}
          </>}
          statusLabel={statusLabel}
          isDraft={activity.status === "DRAFT"}
          isPublished={activity.status === "OPEN"}
          editDisabled={activity.status === "CLOSED" || (activity.kind === "QUIZ" && (activity._count?.quizAttempts ?? 0) > 0)}
          editDisabledReason={activity.status === "CLOSED"
            ? "The teacher closed this item; its content cannot be edited."
            : activity.kind === "QUIZ" && (activity._count?.quizAttempts ?? 0) > 0
              ? "This quiz already has student attempts. Create a new quiz to change its questions."
              : undefined}
          disabled={disabled || busy}
          disabledReason={actionDisabledReason}
          publishDisabled={explorationOnly || !activitiesPublishEnabled}
          previewDisabled={busy}
          onPreview={() => setLegacyPreview(activity)}
          onEdit={() => edit(activity)}
          onPublish={() => openPublicationDialog(activity)}
          onMoveToDraft={activity.status === "OPEN" ? () => void moveLegacyToDraft(activity) : undefined}
          moveToDraftDisabled={explorationOnly}
          moveToDraftDisabledReason="Moving published items to Draft is disabled in exploration mode."
          removeDisabled={removeDisabled}
          removeDisabledReason={removeDisabledReason}
          onRemove={() => void removeLegacyDraft(activity)}
          extraActions={extraActions}
        />;
      })}
    </ul>
    {active && <section className="border rounded p-3">
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
        <h3 className="h6 mb-0">Submissions{selected ? ` · ${selected.title}` : ""}</h3>
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setActive("")}>Hide submissions</button>
      </div>
      {selected?.kind === "LESSON" && selected.lessonPages?.map((page, index) => <article className="border rounded p-3 mb-2" key={page.id}>
        <div className="small text-secondary">Page {index + 1}</div><h4 className="h6">{page.title}</h4>
        <div className="lesson-content" dangerouslySetInnerHTML={{ __html: page.content }}/>
        {page.branches.length > 0 && <ul className="small mb-0">{page.branches.map((branch, branchIndex) => <li key={branchIndex}>{branch.label} → {selected.lessonPages?.find(item => item.id === branch.targetPageId)?.title ?? "Unknown page"}</li>)}</ul>}
        {page.nextPageId && <p className="small text-secondary mb-0">Next: {selected.lessonPages?.find(item => item.id === page.nextPageId)?.title ?? "Unknown page"}</p>}
      </article>)}
      {submissionLoading ? <p role="status">Loading submissions…</p> : !rows.length && selected?.kind !== "LESSON" && <p className="mb-0">No submissions yet.</p>}
      {rows.length > 0 && <TeacherSubmissionViewer activityId={active} submissions={rows}/>}
      {rows.map(row => <article
        id={initialSubmissionId === row.id ? `monitor-submission-${row.id}` : undefined}
        className={`border-top py-3 text-break ${initialSubmissionId === row.id ? "border border-primary rounded p-3" : ""}`}
        key={row.id}>
        <b>{row.enrollment.studentName}</b><p className="small text-secondary mb-1">{formatDate(row.submittedAt)} · {row.gradedAt ? "Graded" : "Submitted"}</p>
        {row.text && <div className="lesson-content" dangerouslySetInnerHTML={{ __html: row.text }}/>}
        {row.offline && <p className="small text-secondary">Offline work recorded by the teacher</p>}
        {selected?.kind === "ASSIGNMENT" ? selected.gradingMode === "RUBRIC" && selected.rubric
          ? <RubricGradingPanel key={`${row.id}-${row.gradedAt}`} rubric={selected.rubric}
              initialEvaluation={row.rubricEvaluation} disabled={actionDisabled}
              onSubmit={({ criterionScores, feedback }) => void save({
                action: "grade-rubric", activityId: active, subjectId, submissionId: row.id,
                criterionScores, feedback
              }, "Rubric grade recorded.", true)} />
          : <form className="d-grid gap-2" key={`${row.id}-${row.gradedAt}`} onSubmit={event => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget);
              void save({ action: "grade", activityId: active, subjectId, submissionId: row.id,
                points: Number(fields.get("points")), feedback: String(fields.get("feedback") ?? "") }, "Grade recorded.", true);
            }}>
              <label>Score out of {selected.maxScore}<input name="points" className="form-control" type="number" step="0.01" min="0" max={selected.maxScore} required defaultValue={row.points ?? ""}/></label>
              <label>Feedback<textarea name="feedback" className="form-control" maxLength={4000} defaultValue={row.feedback ?? ""}/></label>
              <button className="btn btn-outline-primary btn-sm" disabled={actionDisabled}>Save grade</button>
            </form> : row.points !== null && <span>{row.points} / {selected?.maxScore ?? "—"}</span>}
      </article>)}
      {selected?.kind === "ASSIGNMENT" && !featureReadOnly && !explorationOnly && roster.some(student => !rows.some(row => row.enrollment.id === student.id)) && <details className="border rounded p-3 mt-3">
        <summary>Record offline work for students without submissions</summary>
        <div className="d-grid gap-3 mt-3">{roster.filter(student => !rows.some(row => row.enrollment.id === student.id)).map(student => (
          <article key={student.id} className="border-top pt-2">
            <strong>{student.studentName}{student.studentNumber ? " · " + student.studentNumber : ""}</strong>
            {selected.gradingMode === "RUBRIC" && selected.rubric
              ? <RubricGradingPanel rubric={selected.rubric} disabled={actionDisabled} submitLabel="Record offline rubric grade"
                  onSubmit={({ criterionScores, feedback }) => void save({
                    action: "offline-grade-rubric", subjectId, activityId: active, enrollmentId: student.id,
                    criterionScores, feedback
                  }, "Offline rubric grade recorded.", true)} />
              : <form className="d-grid gap-2 mt-2" onSubmit={event => {
                  event.preventDefault(); const fields = new FormData(event.currentTarget);
                  void save({ action: "offline-grade", subjectId, activityId: active, enrollmentId: student.id,
                    points: Number(fields.get("points")), feedback: String(fields.get("feedback") ?? "") }, "Offline grade recorded.", true);
                }}>
                  <label>Score out of {selected.maxScore}<input name="points" className="form-control" type="number" step=".01" min="0" max={selected.maxScore} required/></label>
                  <label>Feedback<textarea name="feedback" className="form-control" maxLength={4000}/></label>
                  <button className="btn btn-sm btn-outline-primary" disabled={actionDisabled}>Record offline grade</button>
                </form>}
          </article>
        ))}</div>
      </details>}
      {selected?.kind === "QUIZ" && <>
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-3">
          <h4 className="h6 mb-0">Quiz results</h4>
          <button type="button" className="btn btn-outline-primary btn-sm" disabled={busy} onClick={() => void loadStatistics()}>Results · Statistics</button>
        </div>
        {stats && <section className="border rounded p-3 mt-2">
          <h5 className="h6">{stats.title} · Statistics</h5>
          <div className="row g-2 mb-3">
            <div className="col-6 col-md-3"><strong>{stats.attempts}</strong><div className="small text-secondary">Attempts</div></div>
            <div className="col-6 col-md-3"><strong>{stats.gradedAttempts}</strong><div className="small text-secondary">Graded attempts</div></div>
            <div className="col-6 col-md-3"><strong>{stats.students}</strong><div className="small text-secondary">Students graded</div></div>
            <div className="col-6 col-md-3"><strong>{stats.classAverage === null ? "—" : stats.classAverage.toFixed(2) + " / " + stats.maxScore}</strong><div className="small text-secondary">Class average</div></div>
          </div>
          <h6 className="small">Score distribution</h6>
          {stats.distribution.map((row, index) => <div className="d-flex align-items-center gap-2 mb-1 saga-chart-distribution-row" key={row.range}>
            <span className="small" style={{ width: 70 }}>{row.range}</span>
            <div className="progress flex-grow-1" style={{ height: 12 }}><div key={`score-distribution-${row.range}-${row.count}`} className="progress-bar saga-chart-bar-fill" role="img" aria-label={row.count + " students"} style={{ width: (stats.students ? row.count / stats.students * 100 : 0) + "%", animationDelay: `${index * 85}ms` }}/></div>
            <span className="small" style={{ width: 24 }}>{row.count}</span>
          </div>)}
          <h6 className="small mt-3">Question analysis</h6>
          {stats.questions.map((question, index) => <div className="border-top py-2" key={question.id}>
            <strong>{index + 1}. {question.prompt}</strong>
            <div className="small text-secondary">Average % correct: {question.facilityIndex === null ? "—" : question.facilityIndex.toFixed(1) + "%"} · SD: {question.standardDeviation.toFixed(2)} · Discrimination: {question.discriminationIndex === null ? "—" : question.discriminationIndex.toFixed(2)} · Responses: {question.attempts} · Fully graded for discrimination: {question.discriminationAttempts}</div>
          </div>)}
        </section>}
      </>}
      {selected?.kind === "QUIZ" && quizAttempts.filter(attempt => attempt.submittedAt).map(attempt => {
        const essays = selected.questions?.filter(question => question.type === "ESSAY") ?? [];
        return <article
          id={initialQuizAttemptId === attempt.id ? `monitor-quiz-${attempt.id}` : undefined}
          className={`border-top py-3 ${initialQuizAttemptId === attempt.id ? "border border-primary rounded p-3" : ""}`}
          key={attempt.id}>
          <strong>{attempt.enrollment.studentName} · Attempt {attempt.attemptNumber}</strong>
          <p className="small text-secondary mb-2">{attempt.submittedAt ? formatDate(attempt.submittedAt) : "In progress"} · {attempt.gradedAt ? "Graded" : "Awaiting grading"}</p>
          {selected.questions?.map(question => {
            const answer = attempt.answers?.[question.id];
            return <div className="small mb-2" key={question.id}><b>{question.prompt}</b><div>{typeof answer === "number" ? question.options[answer] ?? "No answer" : answer || "No answer"}</div></div>;
          })}
          {essays.length > 0 && !featureReadOnly && !explorationOnly && <form className="d-grid gap-2" onSubmit={event => {
            event.preventDefault(); const fields = new FormData(event.currentTarget);
            const questionPoints = Object.fromEntries(essays.map(question => [question.id, Number(fields.get(question.id))]));
            void save({ action: "grade-quiz", subjectId, activityId: active, attemptId: attempt.id,
              questionPoints, feedback: String(fields.get("feedback") ?? "") }, "Essay answers graded.", true);
          }}>
            {essays.map(question => <label key={question.id}>Score for: {question.prompt} (max {question.points})<input name={question.id} className="form-control" type="number" min="0" max={question.points} step=".01" required defaultValue={attempt.manualGrades?.[question.id] ?? ""}/></label>)}
            <label>Feedback<textarea name="feedback" className="form-control" maxLength={4000} defaultValue={attempt.feedback ?? ""}/></label>
            <button className="btn btn-sm btn-outline-primary" disabled={actionDisabled}>Save essay grades</button>
          </form>}
          {attempt.points !== null && <p className="mb-0">Score: {attempt.points} / {selected.maxScore}</p>}
        </article>;
      })}
      {nextCursor && <button type="button" className="btn btn-outline-primary btn-sm" disabled={busy} onClick={() => void loadMore()}>Load more submissions</button>}
    </section>}
  </section>;
}

type Recent = { id: string; updatedAt: string; gradedAt: string | null; enrollment: { studentName: string };
  activity: { id: string; title: string; subject: { id: string; code: string; title: string } } };

export function RecentActivitySubmissions({ onOpen }: { onOpen: (subjectId: string, activityId: string) => void }) {
  const [rows, setRows] = useState<Recent[] | null>(null);
  const [failure, setFailure] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    request(`${teacherPath}?view=recent`, undefined, controller.signal).then(data => setRows(data.submissions))
      .catch(() => { if (!controller.signal.aborted) setFailure(true); });
    return () => controller.abort();
  }, []);
  return <section className="surface mb-3" aria-labelledby="recent-submissions-heading">
    <h2 id="recent-submissions-heading">Recent submissions</h2>
    {failure ? <p className="text-secondary mb-0">Could not load recent submissions.</p>
      : rows === null ? <p className="text-secondary mb-0" role="status">Loading submissions…</p>
      : !rows.length ? <p className="text-secondary mb-0">No submissions yet.</p>
      : <ul className="list-group list-group-flush">
        {rows.map(row => <li className="list-group-item px-0 text-break" key={row.id}>
          <button className="btn btn-link text-start p-0" type="button" onClick={() => onOpen(row.activity.subject.id, row.activity.id)}>{row.activity.title}</button>
          <div className="small text-secondary">{row.enrollment.studentName} · {row.activity.subject.code} · {row.gradedAt ? "Graded" : "Submitted"} · {formatDate(row.updatedAt)}</div>
        </li>)}
      </ul>}
  </section>;
}

export function StudentActivities({ readOnly, subjectId, academicYear, term }: { readOnly?: boolean; subjectId?: string; academicYear?: string; term?: string }) {
  const [classes, setClasses] = useState<ClassInfo[]>([]);
  const classId = subjectId ?? "";
  const [activities, setActivities] = useState<Activity[]>([]);
  const [nextPublishAt, setNextPublishAt] = useState<string | null>(null);
  const [active, setActive] = useState<Activity | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const [clockNow, setClockNow] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [revision, setRevision] = useState(0);
  const [quizAttemptId, setQuizAttemptId] = useState<string | null>(null);
  const [quizStartedAt, setQuizStartedAt] = useState<string | null>(null);
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const [lessonPageId, setLessonPageId] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const activityParams = new URLSearchParams();
  if (classId) activityParams.set("subjectId", classId);
  if (academicYear) activityParams.set("academicYear", academicYear);
  if (term) activityParams.set("term", term);
  const query = activityParams.size ? `?${activityParams.toString()}` : "";
  const requestKey = query + "|" + revision;
  const loading = loadedKey !== requestKey;
  const selected = classes.find(item => item.id === classId);
  useEffect(() => {
    const firstTick = setTimeout(() => setClockNow(Date.now()), 0);
    const interval = setInterval(() => setClockNow(Date.now()), 30_000);
    return () => { clearTimeout(firstTick); clearInterval(interval); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    request(studentPath + query, undefined, controller.signal).then(data => {
      setClasses(data.classes);
      setActivities(data.activities);
      setNextPublishAt(data.nextPublishAt ?? null);
      setLoadedKey(requestKey);
    }).catch(error => {
      if (!controller.signal.aborted) {
        setFailure(error.message);
        setLoadedKey(requestKey);
      }
    });
    return () => controller.abort();
  }, [requestKey, query]);

  useEffect(() => {
    if (!nextPublishAt) return;
    const publishTime = Date.parse(nextPublishAt);
    if (!Number.isFinite(publishTime)) return;

    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | null = null;
    const refreshWhenPublished = () => {
      const remaining = publishTime - Date.now();
      if (remaining > 500) {
        timer = setTimeout(refreshWhenPublished, Math.min(remaining + 1000, 2_147_000_000));
        return;
      }
      controller = new AbortController();
      request(studentPath + query, undefined, controller.signal).then(data => {
        setClasses(data.classes);
        setActivities(data.activities);
        setNextPublishAt(data.nextPublishAt ?? null);
      }).catch(error => {
        if (!controller?.signal.aborted) setFailure(error.message);
      });
    };

    timer = setTimeout(refreshWhenPublished, Math.min(Math.max(0, publishTime - Date.now() + 1000), 2_147_000_000));
    return () => {
      clearTimeout(timer);
      controller?.abort();
    };
  }, [nextPublishAt, query]);

  const featureReadOnly = !!readOnly || activitiesStudentReadOnly;

  async function open(id: string) {
    setFailure(""); setBusy(true); setQuizAttemptId(null); setQuizStartedAt(null); setTimeLeft(null); setLessonPageId(null);
    try {
      const data = await request(`${studentPath}?activityId=${encodeURIComponent(id)}${academicYear && term ? `&academicYear=${encodeURIComponent(academicYear)}&term=${encodeURIComponent(term)}` : ""}`);
      const activity = data.activities[0] as Activity;
      setActive(activity);
      setLessonPageId(activity.lessonPages?.[0]?.id ?? null);
      if (activity.kind === "QUIZ" && !featureReadOnly && activity.status === "OPEN") {
        try {
          const started = await request(studentPath, { action: "start-quiz", activityId: id });
          setQuizAttemptId(started.attemptId);
          setQuizStartedAt(started.startedAt);
          if (activity.timeLimitMinutes) setTimeLeft(activity.timeLimitMinutes * 60);
        } catch (error) {
          setFailure(error instanceof Error ? error.message : "No quiz attempt is available.");
        }
      }
    } catch (error) { setFailure(error instanceof Error ? error.message : "Could not open activity."); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (!active || active.kind !== "QUIZ" || !quizAttemptId || !active.timeLimitMinutes || featureReadOnly) return;
    if (!quizStartedAt) return;
    const expiresAt = Date.parse(quizStartedAt) + active.timeLimitMinutes * 60_000;
    const tick = () => setTimeLeft(Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)));
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [active, quizAttemptId, quizStartedAt, featureReadOnly]);

  useEffect(() => {
    if (timeLeft === 0 && quizAttemptId && !featureReadOnly) formRef.current?.requestSubmit();
  }, [timeLeft, quizAttemptId, featureReadOnly]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!active || featureReadOnly || active.kind !== "QUIZ") return;
    const fields = new FormData(event.currentTarget);
    setFailure(""); setBusy(true);
    try {
      if (!quizAttemptId) throw new Error("Start a quiz attempt before submitting.");
      const answers = Object.fromEntries((active.questions ?? []).map(question => {
        const value = fields.get(question.id);
        return [question.id, question.type === "MULTIPLE_CHOICE" || question.type === "TRUE_FALSE"
          ? (value === null ? -1 : Number(value)) : String(value ?? "")];
      }));
      await request(studentPath, { action: "submit-quiz", activityId: active.id, attemptId: quizAttemptId, answers });
      setActive(null);
      setQuizAttemptId(null);
      setQuizStartedAt(null);
      setTimeLeft(null);
      setRevision(current => current + 1);
    } catch (error) { setFailure(error instanceof Error ? error.message : "Could not submit the quiz."); }
    finally { setBusy(false); }
  }
  const groups = new Map<string, Activity[]>();
  for (const item of activities) {
    const topic = subjectId ? item.topic || "General" : "";
    groups.set(topic, [...(groups.get(topic) ?? []), item]);
  }
  const deadlinePassed = active?.dueAt ? Date.parse(active.dueAt) <= clockNow : false;
  const canSubmit = active && active.status === "OPEN" && (!deadlinePassed || active.kind === "ASSIGNMENT") && !featureReadOnly &&
    (active.practice || active.subject?.gradeStatus === "DRAFT") &&
    (active.kind !== "QUIZ" || !!quizAttemptId);

  return <section className="surface mb-3 student-activities-panel" aria-labelledby="student-activities-heading">
    <div className="d-flex flex-wrap justify-content-between gap-2 align-items-center mb-2">
      <h2 id="student-activities-heading" className="mb-0">{subjectId ? "Class learning" : "Learning and submissions"}</h2>
    </div>
    {!subjectId && classes.length > 0 && <nav aria-label="Activities by class" className="d-flex flex-wrap gap-2 mb-3">
      {classes.map(item => <a className="btn btn-sm btn-outline-primary text-start" key={item.id} href={`/student/classes/${encodeURIComponent(item.id)}/activities`}>{item.code} · {item.title}</a>)}
    </nav>}
    {selected && <p className="small text-secondary">{selected.code} · {selected.teacher.fullName} · {selected.term} {selected.academicYear}</p>}
    <LmsStudentActivities subjectId={subjectId} academicYear={academicYear} term={term} readOnly={!!readOnly || activitiesStudentReadOnly} />
    <FeedbackDialog open={Boolean(failure)} variant="error" title="Activities could not be loaded" message={failure} onClose={() => setFailure("")} />
    {loading ? <p role="status">Loading learning items…</p> : !activities.length && <p className="text-secondary mb-0">No activities have opened for these classes.</p>}
    {!loading && Array.from(groups, ([topic, items]) => <section key={topic} className="mb-3">
      {subjectId && <h3 className="h6 text-break">{topic}</h3>}
      <ul className="list-group list-group-flush">
        {items.map(item => {
          const upcoming = !!item.availableAt && Date.parse(item.availableAt) > clockNow;
          const deadlinePassed = !!item.dueAt && Date.parse(item.dueAt) <= clockNow;
          const closed = item.status === "CLOSED" || (deadlinePassed && item.kind !== "ASSIGNMENT");
          const status = item.submission ? item.submission.graded ? "Graded" : "Submitted"
            : closed ? "Closed" : upcoming ? "Upcoming"
              : deadlinePassed && item.kind === "ASSIGNMENT" ? "Past due · accepting late work"
                : item.kind === "RESOURCE" ? "Available" : "Open";
          return <li key={item.id} className="list-group-item px-0 text-break">
            {upcoming ? <strong>{item.title}</strong> : <button className="btn btn-link text-start p-0" type="button" disabled={busy} onClick={() => void open(item.id)}>{item.title}</button>}
            <div className="small text-secondary">
              {!subjectId && `${item.subject?.code} · `}{activityLabels[item.kind]} · {status}
              {upcoming && item.availableAt ? ` · Opens ${formatDate(item.availableAt)} Manila time` : ""}
              {item.dueAt ? ` · Due ${formatDate(item.dueAt)} Manila time` : ""}
            </div>
          </li>;
        })}
      </ul>
    </section>)}
    {active && <article className="border rounded p-3 mt-3 text-break">
      <div className="d-flex flex-wrap justify-content-between gap-2 mb-2">
        <h3 className="h6 mb-0">{active.title}</h3>
        <button className="btn btn-sm btn-outline-secondary" type="button" disabled={busy} onClick={() => { setActive(null); setQuizAttemptId(null); setQuizStartedAt(null); setTimeLeft(null); }}>Close details</button>
      </div>
      <p className="small text-secondary">{active.subject?.code} · {activityLabels[active.kind]}{active.kind !== "RESOURCE" && active.kind !== "LESSON" ? " · " + active.maxScore + " points" + (active.practice ? " · Practice" : "") : ""}</p>
      {active.dueAt && <p className="small text-secondary">Deadline: {formatDate(active.dueAt)} Manila time
        {deadlinePassed && active.kind === "ASSIGNMENT" && active.status === "OPEN" ? " · Late submissions remain open until the teacher closes submissions." : ""}</p>}
      {containsExternalStorageLink(active.instructions) && <p className="alert alert-info small py-2 mb-2" role="note">This activity links to content hosted outside SAGA. The provider controls access; sign in with an account the owner authorized, or ask your teacher for access if the link is unavailable.</p>}
      {active.instructions && <div className="lesson-content" dangerouslySetInnerHTML={{ __html: active.instructions }} />}
      {safeExternalAttachmentUrl(active.materialUrl) && <p><a href={safeExternalAttachmentUrl(active.materialUrl)} target="_blank" rel="noopener noreferrer">Open learning material ↗</a></p>}
      {active.attachments?.map(file => <DocumentAttachmentViewer key={file.id} file={file} compact />)}
      {featureReadOnly && <p className="alert alert-info" role="status">Beta preview · this learning item is read-only. Submitting work and changing answers are disabled.</p>}
      {active.kind === "LESSON" && active.lessonPages?.length ? (() => {
        const page = active.lessonPages.find(item => item.id === lessonPageId) ?? active.lessonPages[0];
        const pageIndex = active.lessonPages.findIndex(item => item.id === page.id);
        return <section className="border rounded p-3">
          <div className="small text-secondary mb-2">Lesson page {pageIndex + 1} of {active.lessonPages.length}</div>
          <h4 className="h5">{page.title}</h4>
          <div className="lesson-content" dangerouslySetInnerHTML={{ __html: page.content }}/>
          {page.branches.length > 0 && <div className="d-grid gap-2 mt-3"><strong>Choose how to continue</strong>{page.branches.map((branch, index) => <button key={index} type="button" className="btn btn-outline-primary text-start" onClick={() => setLessonPageId(branch.targetPageId)}>{branch.label}</button>)}</div>}
          <div className="d-flex flex-wrap justify-content-between gap-2 mt-3">
            <button type="button" className="btn btn-outline-secondary" disabled={pageIndex <= 0} onClick={() => setLessonPageId(active.lessonPages?.[Math.max(0, pageIndex - 1)].id ?? null)}>Previous page</button>
            {page.nextPageId && <button type="button" className="btn btn-primary" onClick={() => setLessonPageId(page.nextPageId)}>Next page</button>}
          </div>
        </section>;
      })() : null}
      {active.kind === "QUIZ" && <>
        {active.attempts?.filter(item => item.submittedAt).length ? <section className="mb-3">
          <h4 className="h6">Previous attempts</h4>
          <ul className="list-group">{active.attempts.filter(item => item.submittedAt).map(attempt => <li key={attempt.id} className="list-group-item d-flex justify-content-between">
            <span>Attempt {attempt.attemptNumber} · {formatDate(attempt.submittedAt!)}</span>
            <span>{attempt.points === null ? attempt.graded ? "Grade pending release" : "Awaiting grading" : attempt.points + " / " + active.maxScore}</span>
          </li>)}</ul>
        </section> : null}
        {canSubmit && <form ref={formRef} key={quizAttemptId ?? active.id} onSubmit={submit} className="d-grid gap-3">
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
            <strong>Attempt in progress · {active.attempts?.find(item => item.id === quizAttemptId)?.attemptNumber ?? 1}</strong>
            {timeLeft !== null && <span className={timeLeft < 60 ? "text-danger fw-bold" : "text-secondary"} aria-live="polite">Time remaining: {Math.floor(timeLeft / 60)}:{String(timeLeft % 60).padStart(2, "0")}</span>}
          </div>
          {active.questions?.map((question, index) => <fieldset className="border rounded p-3" key={question.id}>
            <legend className="float-none fs-6 mb-1">{index + 1}. {question.prompt} <small className="text-secondary">({question.points} pt)</small></legend>
            {question.type === "MULTIPLE_CHOICE" || question.type === "TRUE_FALSE"
              ? question.options.map((option, optionIndex) => <label className="d-block py-1" key={optionIndex}><input name={question.id} className="form-check-input me-2" type="radio" value={optionIndex}/>{option}</label>)
              : question.type === "SHORT_ANSWER"
                ? <input name={question.id} className="form-control" maxLength={500} placeholder="Type your answer"/>
                : <textarea name={question.id} className="form-control" rows={5} maxLength={12000} placeholder="Write your essay response"/>}
          </fieldset>)}
          <button className="btn btn-primary" disabled={busy || featureReadOnly || timeLeft === 0}>{busy ? "Submitting…" : "Submit quiz"}</button>
        </form>}
        {!canSubmit && active.status === "OPEN" && active.attemptsRemaining === 0 && <p className="text-secondary">All allowed quiz attempts have been used.</p>}
        {!active.questions?.length && <p className="text-secondary">This quiz has no questions available.</p>}
      </>}
      {active.kind === "ASSIGNMENT" && <>
        {active.gradingMode === "RUBRIC" && active.rubric &&
          <RubricReadOnly rubric={active.rubric} evaluation={active.submission?.rubricEvaluation}
            heading={active.submission?.rubricEvaluation ? "Your rubric assessment" : "Assessment rubric"} />}
        {active.submission ? <section>
        <p><b>My submission</b> · {formatDate(active.submission.submittedAt)} Manila time {active.submission.offline ? "· Recorded as offline work" : ""}</p>
        {active.submission.text && <p style={{ whiteSpace: "pre-wrap" }}>{active.submission.text}</p>}
        {active.submission.attachments?.map(file => <p key={file.id} className="text-break">
          <a href={file.storageProvider === "CLOUDFLARE_R2" ? "/api/submissions/download?attachmentId=" + encodeURIComponent(file.id) : file.fileUrl || "#"} target="_blank" rel="noreferrer">
            {file.storageProvider === "GOOGLE_DRIVE" ? "Open Google Drive" : file.storageProvider === "EXTERNAL_LINK" ? "Open shared link" : "Download securely"} · {file.fileName}
          </a> <small className="text-secondary">({(file.fileSize / (1024 * 1024)).toFixed(2)} MB)</small>
        </p>)}
        {active.submission.fileName && (active.submission.fileUrl || active.submission.storageProvider === "CLOUDFLARE_R2") && <p>
          <a href={active.submission.storageProvider === "CLOUDFLARE_R2" ? "/api/submissions/download?submissionId=" + encodeURIComponent(active.submission.id) : active.submission.fileUrl!} target="_blank" rel="noreferrer">Download securely · {active.submission.fileName}</a>
          {active.submission.fileSize ? <small className="text-secondary"> · {Math.ceil(active.submission.fileSize / 1024)} KB</small> : null}
        </p>}
        {active.submission.driveUrl && <p><a href={active.submission.driveUrl} target="_blank" rel="noreferrer">Open legacy Google Drive submission</a></p>}
        {active.submission.files?.map(file => <p key={file.pathname}><a href={"/api/activities/files?activityId=" + encodeURIComponent(active.id) + "&pathname=" + encodeURIComponent(file.pathname)}>{file.filename}</a> <small className="text-secondary">({Math.ceil(file.size / 1024)} KB)</small></p>)}
        {active.submission.points !== null ? <p>Score · <strong>{active.submission.points} / {active.maxScore}</strong></p> : <p>{active.submission.graded ? "Your grade has not been released." : "Waiting for grading."}</p>}
        {active.submission.feedback && <div className="border-start border-3 ps-3"><strong>Teacher feedback</strong><p className="mb-0" style={{ whiteSpace: "pre-wrap" }}>{active.submission.feedback}</p></div>}
        {canSubmit && <div className="border-top pt-3 mt-3"><p className="mb-2"><strong>Replace or resubmit your work</strong></p><StudentR2Uploader key={active.id} assignmentId={active.id} initialText={active.submission.text}
          hasExistingSubmission hasExistingAttachments={Boolean(active.submission.attachments?.length || active.submission.files?.length || active.submission.fileName || active.submission.driveUrl)}
          disabled={busy || featureReadOnly}
          onSubmitted={() => { setActive(null); setRevision(current => current + 1); }}/></div>}
      </section> : canSubmit ? <StudentR2Uploader key={active.id} assignmentId={active.id} disabled={busy || featureReadOnly}
          onSubmitted={() => { setActive(null); setRevision(current => current + 1); }}/> : <p className="mb-0">Submissions are closed.</p>}
      </>}
    </article>}

  </section>;
}
