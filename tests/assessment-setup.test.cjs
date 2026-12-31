const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const assessment = (id, weight = null) => ({
  id, title: id, categoryId: "quizzes", maxScore: 20, weight, dueDate: null,
  scheduleOverrideReason: null, attendanceType: null
});
const context = { params: Promise.resolve({ subjectId: "subject" }) };
function route(assessments, options = {}) {
  const writes = [];
  const subject = {
    id: "subject",
    gradeStatus: "DRAFT",
    enrollments: [],
    categories: options.categories ?? [
      { id: "quizzes", parentId: null },
      { id: "labs", parentId: null }
    ],
    assessments
  };
  const prisma = {
    subject: { findFirst: async () => subject },
    assessment: {
      create: async ({ data }) => { writes.push({ model: "assessment", data }); return data; },
      update: async ({ where, data }) => { writes.push({ model: "assessment", where, data }); return { where, data }; }
    },
    classActivity: {
      update: async ({ where, data }) => { writes.push({ model: "classActivity", where, data }); return { where, data }; }
    },
    lmsActivity: {
      update: async ({ where, data }) => { writes.push({ model: "lmsActivity", where, data }); return { where, data }; }
    },
    lmsQuiz: { findUnique: async () => options.quiz ?? null },
    lmsQuizQuestion: {
      update: async ({ where, data }) => { writes.push({ model: "lmsQuizQuestion", where, data }); return { where, data }; }
    },
    auditEvent: { create: async ({ data }) => { writes.push({ model: "auditEvent", data }); return {}; } },
    $queryRaw: async () => [],
    $transaction: async operations => typeof operations === "function"
      ? operations(prisma) : writes.push(...operations)
  };
  const imports = {
    "next/server": { NextResponse: { json: (body, init) => ({ body, status: init?.status ?? 200 }) } },
    "zod": require("zod"),
    "@/lib/auth": { requireRole: async () => ({ id: "teacher", schoolId: "school", role: "TEACHER", sessionVersion: 0, isDemo: false }) },
    "@/lib/request-origin": { isCrossOriginMutation: () => false },
    "@/lib/request-body": {
      readJsonBodyLimited: async request => request.json(),
      RequestBodyTooLargeError: class RequestBodyTooLargeError extends Error {}
    },
    "@/lib/tenant-context": {
      SchoolPrincipalContextError: class SchoolPrincipalContextError extends Error {},
      withSchoolPrincipalContextTransaction: async (_principal, operation) => operation(prisma)
    },
    "@/lib/prisma": { prisma }
  };
  const source = fs.readFileSync(path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/route.ts"), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const handlers = {};
  new Function("exports", "require", js)(handlers, id => imports[id] ?? {});
  return { ...handlers, writes };
}
const request = body => new Request("http://localhost", { method: "POST", body: JSON.stringify(body) });

test("assessment creation rejects mixed item weights and invalid dates", async () => {
  const api = route([assessment("existing")]);
  const newItem = { title: "Quiz 2", categoryId: "quizzes", maxScore: 20 };
  const mixed = await api.POST(request({ ...newItem, weight: 25 }), context);
  assert.equal(mixed.status, 400);
  assert.match(mixed.body.error, /item weighting/);
  assert.equal((await api.POST(request({ ...newItem, dueDate: "2026-02-30" }), context)).status, 400);
  assert.equal(api.writes.length, 0);
  assert.equal((await api.POST(request({ ...newItem, dueDate: "2026-11-17" }), context)).status, 201);
});

test("assessment changes reject duplicate IDs and mixed weights, but allow a whole category to change", async () => {
  const one = assessment("one");
  const two = assessment("two");
  const api = route([one, two]);
  const patch = assessmentItems => api.PATCH(request({ assessmentItems }), context);
  assert.equal((await patch([one, one])).status, 409);
  assert.equal((await patch([{ ...one, weight: 25 }, two])).status, 400);
  assert.equal(api.writes.length, 0);
  assert.equal((await patch([{ ...one, weight: 25 }, { ...two, weight: 75 }])).status, 200);
});


test("Assessment Items edits synchronize the linked legacy Assignment by assessment ID", async () => {
  const previous = {
    ...assessment("assignment-assessment"),
    title: "Assignment 1",
    dueDate: new Date("2026-12-06T09:30:00.000Z"),
    activity: { id: "legacy-activity-1" }
  };
  const api = route([previous]);
  const response = await api.PATCH(request({
    assessmentItems: [{
      id: previous.id,
      title: "Assignment 1 - Revised",
      categoryId: "labs",
      maxScore: 35,
      weight: 15,
      dueDate: "2026-12-07"
    }]
  }), context);

  assert.equal(response.status, 200);
  const assessmentWrite = api.writes.find(write => write.model === "assessment");
  const activityWrite = api.writes.find(write => write.model === "classActivity");
  assert.equal(assessmentWrite.where.id, previous.id);
  assert.equal(activityWrite.where.id, "legacy-activity-1");
  assert.equal(activityWrite.data.title, "Assignment 1 - Revised");
  assert.equal(activityWrite.data.categoryId, "labs");
  assert.equal(activityWrite.data.maxScore, 35);
  assert.equal(activityWrite.data.itemWeight, 15);
  assert.equal(activityWrite.data.dueAt.toISOString(), "2026-12-07T09:30:00.000Z");
});

test("Assessment Items edits synchronize LMS quiz metadata and proportionally rescale question points", async () => {
  const previous = {
    ...assessment("lms-quiz-assessment"),
    lmsActivity: { id: "lms-activity-1", type: "QUIZ" }
  };
  const api = route([previous], {
    quiz: {
      questionPoolSize: null,
      questions: [
        { id: "question-1", points: 10 },
        { id: "question-2", points: 10 }
      ],
      attempts: []
    }
  });
  const response = await api.PATCH(request({
    assessmentItems: [{
      id: previous.id,
      title: "Midterm Quiz",
      categoryId: "labs",
      maxScore: 40,
      weight: 25,
      dueDate: "2026-12-07"
    }]
  }), context);

  assert.equal(response.status, 200);
  const activityWrite = api.writes.find(write => write.model === "lmsActivity");
  assert.equal(activityWrite.where.id, "lms-activity-1");
  assert.equal(activityWrite.data.title, "Midterm Quiz");
  assert.equal(activityWrite.data.categoryId, "labs");
  assert.equal(activityWrite.data.itemWeight, 25);
  const questionWrites = api.writes.filter(write => write.model === "lmsQuizQuestion");
  assert.deepEqual(questionWrites.map(write => write.data.points), [20, 20]);
  assert.equal(questionWrites.reduce((sum, write) => sum + write.data.points, 0), 40);
});

test("LMS quiz perfect-score changes are blocked once any student attempt exists", async () => {
  const previous = {
    ...assessment("active-lms-quiz-assessment"),
    lmsActivity: { id: "active-lms-activity", type: "QUIZ" }
  };
  const api = route([previous], {
    quiz: {
      questionPoolSize: null,
      questions: [{ id: "question-1", points: 20 }],
      attempts: [{ id: "attempt-1" }]
    }
  });
  const response = await api.PATCH(request({
    assessmentItems: [{
      id: previous.id,
      title: "Quiz 1",
      categoryId: "quizzes",
      maxScore: 30,
      weight: null,
      dueDate: null
    }]
  }), context);

  assert.equal(response.status, 409);
  assert.match(response.body.error, /already has a student attempt/i);
  assert.equal(api.writes.length, 0);
});

test("LMS quizzes with randomized question pools require score edits in Learning Management", async () => {
  const previous = {
    ...assessment("pooled-lms-quiz-assessment"),
    lmsActivity: { id: "pooled-lms-activity", type: "QUIZ" }
  };
  const api = route([previous], {
    quiz: {
      questionPoolSize: 1,
      questions: [
        { id: "question-1", points: 10 },
        { id: "question-2", points: 10 }
      ],
      attempts: []
    }
  });
  const response = await api.PATCH(request({
    assessmentItems: [{
      id: previous.id,
      title: "Random Pool Quiz",
      categoryId: "quizzes",
      maxScore: 30,
      weight: null,
      dueDate: null
    }]
  }), context);

  assert.equal(response.status, 409);
  assert.match(response.body.error, /randomized question pool/i);
  assert.equal(api.writes.length, 0);
});
