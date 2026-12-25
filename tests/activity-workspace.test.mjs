import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const workspace = read("../src/components/ClassActivities.tsx");
const portal = read("../src/components/Portal.tsx");
const teacherApi = read("../src/app/api/teacher/activities/route.ts");
const lmsApi = read("../src/app/api/lms/classes/[classId]/activities/route.ts");
const lmsModuleApi = read("../src/app/api/lms/classes/[classId]/modules/route.ts");
const quizWorkspace = read("../src/components/lms/QuizBuilderWorkspace.tsx");
const lessonWorkspace = read("../src/components/lms/LessonEditorWorkspace.tsx");
const chooser = read("../src/components/lms/AddActivityModal.tsx");
const activityListItem = read("../src/components/lms/ActivityListItem.tsx");
const assignmentWorkspace = read("../src/components/lms/AssignmentEditorWorkspace.tsx");
const resourceWorkspace = read("../src/components/lms/ResourceEditorWorkspace.tsx");
const activityStudio = read("../src/components/lms/ActivityStudioWorkspace.tsx");
const lmsWorkspaceTypes = read("../src/lib/lms-workspace.ts");
const studentLmsWorkspace = read("../src/components/lms/LmsStudentActivities.tsx");
const portalSubjectDetail = read("../src/app/api/teacher/subjects/[subjectId]/route.ts");
const recordScoreApi = read("../src/app/api/teacher/subjects/[subjectId]/route.ts");
const studentActivitiesApi = read("../src/app/api/student/activities/route.ts");
const submissionApi = read("../src/app/api/submissions/route.ts");
const studentUploader = read("../src/components/StudentR2Uploader.tsx");
const submissionUploadEndpoints = [
  read("../src/app/api/submissions/upload-url/route.ts"),
  read("../src/app/api/submissions/drive-upload-session/route.ts"),
  read("../src/app/api/submissions/drive-attachment/route.ts")
];

test("teacher Activities explains the grade-submission lock and offers a route to Recall grades", () => {
  assert.match(workspace, /const locked = gradeStatus !== "DRAFT"/);
  assert.ok(workspace.includes("`This class's grade record is ${gradeStatusLabel}. SAGA disables learning creation, editing, publication, and grade changes after grades are submitted or verified, so new assessments cannot alter an official grade record. Open Final grades & submit and choose Recall grades to return this class to Draft. The Add learning button will become available again after the class is back in Draft.`"));
  assert.match(workspace, /Why is adding learning disabled\?/);
  assert.match(workspace, /Recall grades to return this class to Draft/);
  assert.match(workspace, /actionLabel=\{locked && onOpenFinalGrades \? "Open Final grades & submit" : undefined\}/);
  assert.match(portal, /gradeStatus=\{detail\.gradeStatus\}/);
  assert.match(portal, /onOpenFinalGrades=\{\(\) => openClassSection\("final"\)\}/);
});

test("activity search is progressive disclosure and status filters distinguish scheduled from published", () => {
  assert.match(workspace, /activities\.length > 8 && <details/);
  assert.match(workspace, /<summary className="btn btn-sm btn-outline-secondary">Find learning<\/summary>/);
  assert.match(workspace, /value="SCHEDULED">Scheduled/);
  assert.match(workspace, /value="PUBLISHED">Published/);
  assert.match(workspace, /activityStage\(activity\) === activityStatus/);
});

test("teacher API continues to enforce the class grade-state lock server-side", () => {
  assert.match(teacherApi, /if \(locked\[0\]\.gradeStatus !== "DRAFT"\) return error\("Recall the class record to draft before making this change\.", 409\)/);
});

test("student Class Activities withhold attachment URLs until the configured opening time", () => {
  assert.match(studentActivitiesApi, /filterStudentActivityAttachments\(attachments, row\.availableAt, now\)/);
  // The activity card may be listed ahead of its opening time, but its detail
  // route must continue to reject early material/instruction requests.
  assert.match(studentActivitiesApi, /activityId \? \[\{ OR: \[\{ availableAt: null \}, \{ availableAt: \{ lte: now \} \}\] \}\] : \[\]/);
  const materialDownload = read("../src/app/api/activities/materials/download/route.ts");
  assert.match(materialDownload, /attachment\.activity\.availableAt && attachment\.activity\.availableAt > now/);
});

test("Learning chooser and teacher workspace retain the requested labels and actions", () => {
  assert.match(chooser, /LEARNING WORKSPACE/);
  assert.match(chooser, /Choose a learning type to open its editor/);
  assert.match(chooser, /aria-labelledby="lms-add-learning-title"/);
  assert.match(chooser, /id="lms-add-learning-title"/);
  for (const title of ["Create Quiz", "Assignment", "Create Lesson", "Resource"]) assert.ok(chooser.includes(`title: "${title}"`));
  for (const symbol of ["Q", "A", "L", "R"]) assert.ok(chooser.includes(`symbol: "${symbol}"`));
  assert.match(workspace, />Class learning<\/h2>/);
  assert.match(workspace, /value="ALL">All learning/);
  assert.match(workspace, />Add learning<\/button>/);
  assert.match(workspace, /import \{ ActivityListItem \}/);
  for (const action of ["Preview", "Edit", "Publish activity", "Unpublish", "Remove"]) {
    assert.ok(activityListItem.includes(`>${action}</button>`), `Missing ${action} action from the shared learning card.`);
  }
  assert.match(workspace, /const studioActive = formOpen/);
  assert.match(workspace, /draft\.kind === "ASSIGNMENT" && assignmentStudioOpen/);
  assert.match(workspace, /draft\.kind === "RESOURCE" && resourceStudioOpen/);
  assert.match(workspace, /if \(studioActive\)/);
  assert.match(workspace, /<AssignmentEditorWorkspace/);
  assert.match(workspace, /<ResourceEditorWorkspace/);
  assert.match(assignmentWorkspace, /kind="ASSIGNMENT"/);
  assert.match(resourceWorkspace, /kind="RESOURCE"/);
  assert.match(activityStudio, /styles\.studioFullscreen/);
  assert.match(activityStudio, /Close editor/);
  assert.match(activityStudio, /Preview student view/);
  assert.match(activityStudio, /Save draft/);
  assert.match(activityStudio, /Publish resource/);
  assert.match(quizWorkspace, /value=\{title\}/);
  assert.match(quizWorkspace, /onChange=\{event => onTitleChange\(event\.target\.value\)\}/);
  assert.match(quizWorkspace, /if \(!title\.trim\(\)\)/);
  assert.match(workspace, /onTitleChange=\{title => setDraft/);
  assert.match(teacherApi, /export async function DELETE/);
  assert.match(teacherApi, /Only draft learning items can be removed/);
  assert.match(teacherApi, /_count: \{ select: \{ submissions: true, quizAttempts: true \} \}/);
  const studioCss = read("../src/components/lms/lms-workspace.module.css");
  assert.match(studioCss, /\.studioFullscreen\s*\{/);
  assert.match(studioCss, /position: fixed/);
  assert.match(studioCss, /z-index: 1500/);
  assert.match(studioCss, /padding-bottom: 6rem/);
  assert.match(studioCss, /min-height: calc\(100vh - 140px\)/);
});

test("course modules can be renamed while retaining teacher, tenant, and grade-state safeguards", () => {
  assert.ok(workspace.includes("editingLmsModuleId"));
  assert.ok(workspace.includes("Edit module"));
  assert.ok(workspace.includes('/modules`'));
  assert.ok(workspace.includes('method: "PATCH"'));
  assert.ok(workspace.includes("saveLmsModuleTitle"));
  assert.ok(workspace.includes('topic: kind === "QUIZ" || kind === "LESSON"'));
  assert.ok(workspace.includes('lmsModules[0]?.title ?? "Course materials"'));
  assert.ok(lmsModuleApi.includes('requireRole("TEACHER")'));
  assert.ok(lmsModuleApi.includes("teacher.isDemo"));
  assert.ok(lmsModuleApi.includes('assertActivitiesWritable("teacher")'));
  assert.ok(lmsModuleApi.includes('assertActivitiesActionAllowed("draft")'));
  assert.ok(lmsModuleApi.includes('FOR UPDATE'));
  assert.ok(lmsModuleApi.includes('gradeStatus !== "DRAFT"'));
  assert.ok(lmsModuleApi.includes("tx.lmsModule.findFirst"));
  assert.ok(lmsModuleApi.includes("tx.lmsModule.update"));
  assert.ok(lmsModuleApi.includes('entity: "lms-module"'));
  assert.ok(activityListItem.includes("editDisabled && editDisabledReason"));
  assert.ok(workspace.includes('activity.kind === "QUIZ" && (activity._count?.quizAttempts ?? 0) > 0'));
  assert.ok(lmsApi.includes("questionStructureChanged"));
  assert.ok(lmsApi.includes("You can revise question wording, choices, answer keys, and explanations"));
});

test("persisted LMS API scopes total-score validation and question rules to quizzes", () => {
  assert.match(lmsApi, /input\.type === "QUIZ"\s*\?\s*input\.quiz!\.questions\.map/);
  assert.match(lmsApi, /if \(input\.type === "QUIZ"\)\s*\{\s*preparedQuestions\.forEach\(validateQuizQuestion\)/);
  assert.match(lmsApi, /validateActivityTotalPoints\(input\.type, preparedQuestions\)/);
  assert.match(lmsApi, /validateLessonDraft\(\s*input\.title/);
  assert.match(teacherApi, /validateActivityTotalPoints\(input\.kind, snapshot\)/);
  assert.match(teacherApi, /input\.kind === "LESSON"/);
});



test("teachers can edit published and draft items, then explicitly republish without duplicating scorebook items", () => {
  assert.ok(activityListItem.includes("editDisabled"));
  assert.ok(activityListItem.includes(">Edit</button>"));
  assert.ok(!workspace.includes("if (activity.isPublished && !previewOnly) return"));
  assert.ok(workspace.includes('editDisabled={activity.status === "CLOSED" || (activity.kind === "QUIZ" && (activity._count?.quizAttempts ?? 0) > 0)}'));
  assert.ok(teacherApi.includes('activity?.status === "CLOSED"'));
  assert.ok(teacherApi.includes('status: "DRAFT" as const, openedAt: null, publishAt: null'));
  assert.ok(teacherApi.includes("let assessmentId: string | null = activity.assessmentId"));
  assert.ok(teacherApi.includes("await tx.assessment.update"));
  assert.ok(lmsApi.includes("let assessmentId: string | null = activity?.assessmentId ?? null"));
  assert.ok(lmsApi.includes("await tx.assessment.update"));
  assert.ok(!lmsApi.includes("Published LMS activities are locked"));
});

test("Record Scores identifies its linked learning item with type, topic, points, deadline, and publication status", () => {
  assert.ok(recordScoreApi.includes("activity: { select: { kind: true, topic: true, status: true, dueAt: true } }"));
  assert.ok(recordScoreApi.includes("lmsActivity: { select: { type: true, isPublished: true"));
  assert.ok(portal.includes("function learningItemRecordMeta"));
  assert.ok(portal.includes("kindLabel"));
  assert.ok(portal.includes('"Published"'));
  assert.ok(portal.includes('"Draft"'));
  assert.ok(portal.includes('timeZone: "Asia/Manila"'));
  assert.ok(portal.includes("Maximum score: ${item.maxScore}"));
});

test("students may edit or resubmit assignments past the due date until the teacher closes them", () => {
  assert.ok(workspace.includes('(!deadlinePassed || active.kind === "ASSIGNMENT")'));
  assert.ok(workspace.includes("Late submissions remain open until the teacher closes submissions"));
  assert.ok(studentActivitiesApi.includes('status: { in: ["OPEN", "CLOSED"] }'));
  assert.ok(submissionApi.includes("preserveExistingAttachments"));
  assert.ok(submissionApi.includes("if (!preserveFiles)"));
  assert.ok(studentUploader.includes("initialText"));
  assert.ok(studentUploader.includes("Keep my existing attachments"));
  assert.ok(studentUploader.includes("Save changes & resubmit"));
  assert.ok(submissionApi.includes("if (!input.text && !verifiedAttachments.length"));
  assert.ok(submissionApi.includes("await tx.score.deleteMany"));
  assert.ok(submissionApi.indexOf("if (!input.text && !verifiedAttachments.length") < submissionApi.indexOf("await tx.score.deleteMany"));
  assert.ok(submissionApi.includes("assessmentId: true, publishAt: true"));
  assert.ok(studentUploader.includes("useState(hasExistingAttachments)"));
  assert.ok(studentUploader.includes("{hasExistingAttachments && <div className="));
  for (const endpoint of submissionUploadEndpoints) {
    assert.ok(endpoint.includes("activity.availableAt && activity.availableAt > now"));
    assert.ok(!endpoint.includes("activity.dueAt && activity.dueAt <= now"));
    assert.ok(endpoint.includes('status: "OPEN"'));
  }
});



test("assessed-student deletion counts use real gradebook marks and exclude PENDING and EXCUSED placeholders", () => {
  for (const source of [teacherApi, lmsApi]) {
    assert.ok(source.includes('remark: { in: ["PRESENT", "LATE", "ABSENT", "DID_NOT_SUBMIT"] }'));
    assert.ok(source.includes('remark: { not: "EXCUSED" }'));
    assert.ok(!source.includes("remark: { not: null }"));
  }
  assert.ok(teacherApi.includes("prisma.score.groupBy"));
  assert.ok(teacherApi.includes("tx.score.count"));
  assert.ok(lmsApi.includes("tx.score.count"));
});

test("teachers can move published Learning Items to Draft and cannot delete items with student assessment history", () => {
  assert.ok(activityListItem.includes(">Unpublish</button>"));
  assert.ok(activityListItem.includes("activityOverflow"));
  assert.ok(activityListItem.includes("activityMenu"));
  assert.ok(activityListItem.includes("activityButtonPrimary"));
  assert.ok(activityListItem.includes("activityButtonSecondary"));
  assert.ok(activityListItem.includes("removeDisabledReason"));
  assert.ok(workspace.includes("async function moveLegacyToDraft"));
  assert.ok(workspace.includes("async function moveLmsToDraft"));
  assert.ok(workspace.includes('method: "PATCH"'));
  assert.ok(workspace.includes('action: "unpublish"'));
  assert.ok(workspace.includes("Student work and Record Scores history were preserved."));
  assert.ok(teacherApi.includes('z.literal("unpublish")'));
  assert.ok(teacherApi.includes('data: { status: "DRAFT", openedAt: null, publishAt: null }'));
  assert.ok(teacherApi.includes("tx.score.count"));
  assert.ok(teacherApi.includes("recorded assessment scores"));
  assert.ok(lmsApi.includes("export async function PATCH"));
  assert.ok(lmsApi.includes("isPublished: false"));
  assert.ok(lmsApi.includes("tx.score.count"));
  assert.ok(lmsApi.includes("student quiz attempt(s)"));
  assert.ok(lmsApi.includes("student lesson progress record(s)"));
  assert.ok(workspace.includes("assessedScoreCount"));
  assert.ok(workspace.includes("lessonProgressCount"));
});

test("Class Learning cards keep a fixed flex action rail, semantic metadata badges, and mobile overflow controls", () => {
  assert.ok(activityListItem.includes("metadata?: ReactNode"));
  assert.ok(activityListItem.includes("isPublished: boolean"));
  assert.ok(activityListItem.includes("activityStatusPublished"));
  assert.ok(activityListItem.includes("aria-label={`More actions for ${title}`}"));
  assert.ok(activityListItem.includes(">Unpublish</button>"));
  const css = read("../src/components/lms/lms-workspace.module.css");
  assert.match(css, /\.activityRow\s*\{[\s\S]*?display: flex;[\s\S]*?justify-content: space-between;[\s\S]*?align-items: flex-start;[\s\S]*?gap: 16px;[\s\S]*?width: 100%;/);
  assert.match(css, /\.activityContent\s*\{[\s\S]*?flex: 1 1 auto;[\s\S]*?min-width: 0;/);
  assert.match(css, /\.activityActions\s*\{[\s\S]*?flex: 0 0 auto;[\s\S]*?display: flex;[\s\S]*?align-items: center;[\s\S]*?gap: 8px;/);
  assert.match(css, /@media \(max-width: 767\.98px\)\s*\{[\s\S]*?flex-direction: column;/);
  assert.ok(workspace.includes("activityMetaTag"));
});

test("Learning Items list and Record Scores disclose the actual assessment category target", () => {
  assert.ok(workspace.includes("function learningAssessmentTarget"));
  assert.ok(workspace.includes("Record Scores in"));
  assert.ok(workspace.includes("Assessment target not selected"));
  assert.ok(workspace.includes('<span className={styles.activityMetaTag}>{learningAssessmentTarget(activity.categoryId, activity.practice, categories)}</span>'));
  assert.ok(workspace.includes('description={activity.type === "QUIZ" ? "Quiz" : "Lesson"}'));
  assert.ok(workspace.includes('learningAssessmentTarget(activity.categoryId, activity.practice, categories)'));
  assert.ok(portal.includes("function learningItemRecordMeta(item: Assessment, categories: Category[])"));
  assert.ok(portal.includes("categoryPath(targetCategory, categories)"));
  assert.ok(portal.includes("learningItemRecordMeta(column.item, detail.categories)"));
  assert.ok(portal.includes("learningItemRecordMeta(item, detail.categories)"));
  assert.ok(portalSubjectDetail.includes("assessments: { orderBy"));
});

test("legacy quiz edits save to the original Class Activities item and protect quizzes with attempts", () => {
  assert.ok(workspace.includes("function legacyQuizQuestionToEditor"));
  assert.ok(workspace.includes("function legacyQuizQuestionFromEditor"));
  assert.ok(workspace.includes("async function persistLegacyQuizStudio"));
  assert.ok(workspace.includes("if (editing && !editingLms)"));
  assert.ok(workspace.includes("await persistLegacyQuizStudio(questions, settings, publish)"));
  assert.ok(workspace.includes('action: "draft",'));
  assert.ok(workspace.includes("activityId: editing,"));
  assert.ok(workspace.includes("quizAttempts"));
  assert.ok(teacherApi.includes("tx.quizAttempt.count({ where: { activityId: activity.id } })"));
  assert.ok(lmsApi.includes("activity?.quiz?.attempts.length"));
  assert.ok(workspace.includes('editDisabled={activity.status === "CLOSED" || (activity.kind === "QUIZ" && (activity._count?.quizAttempts ?? 0) > 0)}'));
  assert.ok(workspace.includes('activity._count?.quizAttempts ?? 0'));
  assert.ok(workspace.includes("editDisabledReason"));
});

test("Learning Item list actions are wired and explain grade-state locks; legacy quiz and lesson edits stay on the legacy save path", () => {
  assert.ok(activityListItem.includes("onPreview"));
  assert.ok(activityListItem.includes("onClick={onPreview}"));
  assert.ok(activityListItem.includes("onClick={onEdit}"));
  assert.ok(activityListItem.includes("onClick={runMenuAction(onPublish)}"));
  assert.ok(activityListItem.includes("onClick={runMenuAction(onRemove)}"));
  assert.ok(activityListItem.includes("onClick={runMenuAction(onMoveToDraft)}"));
  assert.ok(activityListItem.includes("activityOverflow"));
  assert.ok(activityListItem.includes("disabledReason"));
  assert.ok(workspace.includes("disabledReason={actionDisabledReason}"));
  assert.ok(workspace.includes('draft.kind === "QUIZ" && (quizStudioOpen || !editing)'));
  assert.ok(workspace.includes('draft.kind === "LESSON" && (!editing || lessonStudioOpen)'));
  assert.ok(workspace.includes('draft.kind === "QUIZ" && !quizStudioOpen && !editing'));
  assert.ok(workspace.includes('draft.kind === "LESSON" && !lessonStudioOpen && !editing'));
  assert.ok(workspace.includes('action: "draft", subjectId, activityId: editing ?? undefined'));
});


test("persisted Quiz Edit round-trips negative marking and retry feedback settings without resetting them", () => {
  assert.match(lmsWorkspaceTypes, /export type QuizFeedbackMode = "AFTER_SUBMIT" \| "INSTANT_REVEAL" \| "RETRY"/);
  assert.match(workspace, /feedbackMode: quiz\.feedbackMode === "INSTANT" \? "INSTANT_REVEAL" : quiz\.feedbackMode === "RETRY" \? "RETRY" : "AFTER_SUBMIT"/);
  assert.match(workspace, /defaultNegativeMarking: quiz\.negativeMarkingFactor/);
  assert.match(lmsApi, /feedbackMode: z\.enum\(\["AFTER_SUBMIT", "INSTANT_REVEAL", "RETRY"\]\)/);
  assert.match(lmsApi, /feedbackMode: input\.quiz\.settings\.feedbackMode === "INSTANT_REVEAL" \? "INSTANT" : input\.quiz\.settings\.feedbackMode === "RETRY" \? "RETRY" : "DEFAULT"/);
  assert.match(lmsApi, /defaultNegativeMarking: z\.number\(\)\.min\(0\)\.max\(1\)/);
  assert.match(lmsApi, /negativeMarkingFactor: input\.quiz!\.settings\.defaultNegativeMarking/);
  assert.match(quizWorkspace, /settings\.feedbackMode === "RETRY"/);
  assert.match(quizWorkspace, /max="1" step="0\.05"/);
  assert.match(studentLmsWorkspace, /attempt\.settings\.feedbackMode === "RETRY" \? "RETRY"/);
});

test("teacher Edit buttons are accessible and save the existing persisted item rather than creating a duplicate", () => {
  assert.ok(activityListItem.includes('aria-label={`Edit ${description.toLowerCase()}: ${title}`}'));
  assert.match(activityListItem, /onClick=\{onEdit\}>Edit<\/button>/);
  assert.match(workspace, /onEdit=\{\(\) => edit\(activity\)\}/);
  assert.match(workspace, /onEdit=\{\(\) => editLmsDraft\(activity, module\.title\)\}/);
  assert.match(workspace, /method: lmsActivityId \? "PUT" : "POST"/);
  assert.match(workspace, /\.\.\.\(lmsActivityId \? \{ activityId: lmsActivityId \} : \{\}\)/);
  assert.ok(lmsApi.includes("activity?.quiz?.attempts.length"));
  assert.match(workspace, /editDisabledReason/);
});


test("teacher Edit buttons retain a visible primary color outside the themed workspace and before hover", () => {
  const css = read("../src/components/lms/lms-workspace.module.css");
  assert.match(css, /\.activityButtonPrimary,[\s\S]*?border-color: var\(--lms-primary, #3955d5\);[\s\S]*?background: var\(--lms-primary, #3955d5\);[\s\S]*?color: #fff;/);
  assert.match(css, /\.activityButtonPrimary:hover:not\(:disabled\)[\s\S]*?background: #2d45bb;/);
  assert.ok(activityListItem.includes("styles.activityButtonPrimary"));
  assert.match(activityListItem, /onClick=\{onEdit\}>Edit<\/button>/);
});


test("teacher Activities GET reads recent work, quiz submissions, roster, bank and scores inside the verified school transaction", () => {
  const source = read("../src/app/api/teacher/activities/route.ts");
  const start = source.indexOf("export async function GET(request: Request)");
  const end = source.indexOf("export async function POST(request: Request)", start);
  assert.ok(start >= 0 && end > start);
  const get = source.slice(start, end);

  assert.ok(get.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(get.includes("withSchoolContextTransaction"));
  assert.equal((get.match(/requireRole\("TEACHER"\)/g) || []).length, 1,
    "The teacher session must be resolved before opening the transaction, not inside it.");
  assert.ok(get.indexOf("const teacher = await requireRole") < get.indexOf("withSchoolPrincipalContextTransaction"));
  assert.ok(get.includes("role: \"TEACHER\""));
  assert.ok(get.includes("teacherId: teacher.id"));
  assert.ok(get.includes("schoolId: teacher.schoolId"));
  for (const query of [
    "tx.activitySubmission.findMany",
    "tx.subject.findFirst",
    "tx.classActivity.findFirst",
    "tx.quizAttempt.findMany",
    "tx.enrollment.findMany",
    "tx.classActivity.findMany",
    "tx.bankQuestion.findMany",
    "tx.bankQuestion.groupBy",
    "tx.score.groupBy"
  ]) assert.ok(get.includes(query), query);

  assert.ok(!get.includes("prisma."));
  assert.ok(source.slice(end).includes("prisma."),
    "Write endpoints remain separate for their own tenant-context migration.");
});


test("teacher LMS class Learning GET loads the subject and complete module graph in one school transaction", () => {
  const source = read("../src/app/api/lms/classes/[classId]/activities/route.ts");
  const start = source.indexOf("export async function GET(request: Request, context:");
  const end = source.indexOf("export async function POST(request: Request, context:", start);
  assert.ok(start >= 0 && end > start);
  const get = source.slice(start, end);

  assert.ok(get.includes("requireRole(\"TEACHER\")"));
  assert.ok(get.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(get.includes("withSchoolContextTransaction"));
  assert.ok(get.includes("tx.subject.findFirst"));
  assert.ok(get.includes("schoolId: teacher.schoolId"));
  assert.ok(get.includes("teacherId: teacher.id"));
  assert.ok(get.includes("tx.lmsModule.findMany"));
  assert.ok(get.includes("activities:"));
  assert.ok(get.includes("quiz:"));
  assert.ok(get.includes("lesson:"));
  assert.ok(get.includes("assessment:"));
  assert.ok(get.includes("tx."));
  assert.ok(!get.includes("prisma."));
});


test("course module rename uses the teacher school transaction while preserving the Draft row lock", () => {
  const source = read("../src/app/api/lms/classes/[classId]/modules/route.ts");
  assert.ok(source.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(source.includes("SchoolPrincipalContextError"));
  assert.ok(source.includes("role: \"TEACHER\""));
  assert.ok(source.includes("schoolId: teacher.schoolId"));
  assert.ok(source.includes("FOR UPDATE"));
  assert.ok(source.includes("teacherId: ${teacher.id}"));
  assert.ok(source.includes("schoolId: ${teacher.schoolId}"));
  assert.ok(source.includes("gradeStatus !== \"DRAFT\""));
  assert.ok(source.includes("tx.lmsModule.findFirst"));
  assert.ok(source.includes("tx.lmsModule.update"));
  assert.ok(source.includes("tx.auditEvent.create"));
  assert.ok(!source.includes("prisma."));
});
