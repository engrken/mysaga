import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { SignJWT } from "jose";
import test from "node:test";

const baseUrl = (process.env.LIVE_QUIZ_E2E_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const databaseUrl = process.env.DATABASE_URL;
const authSecret = process.env.AUTH_SECRET;
const joinSecret = process.env.SAGA_LIVE_QUIZ_JOIN_CODE_SECRET;

function required(name, value) {
  assert.ok(value && value.length >= 32, name + " must be configured with at least 32 characters.");
  return value;
}

function id(prefix) {
  return prefix + "_" + randomUUID().replace(/-/g, "");
}

async function signedCookie(user) {
  const token = await new SignJWT({
    role: user.role,
    schoolId: user.schoolId,
    emailVerified: true,
    managerVerified: false,
    demo: false,
    emailIdentityChangedAt: null
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime("2h")
    .sign(new TextEncoder().encode(authSecret));
  return "fcu_portal_session=" + token;
}

async function request(path, user, body, method = "GET", extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (user) headers.cookie = await signedCookie(user);
  if (body !== undefined) headers["content-type"] = "application/json";

  const response = await fetch(baseUrl + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    redirect: "manual"
  });
  const payload = await response.json().catch(() => null);
  return { status: response.status, body: payload, headers: response.headers };
}

 
async function requestPage(path, user) {
  const headers = {};
  if (user) headers.cookie = await signedCookie(user);
  const response = await fetch(baseUrl + path, {
    method: "GET",
    headers,
    cache: "no-store",
    redirect: "manual"
  });
  return { status: response.status, text: await response.text(), headers: response.headers };
}

async function runStudentBrowserSmoke({ student, teacher, subjectId, sessionId, joinCode }) {
  assert.equal(process.env.LIVE_QUIZ_BROWSER_E2E, "true",
    "Browser smoke tests must run only in the dedicated Chromium CI job.");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  const cookie = await signedCookie(student);
  const separator = cookie.indexOf("=");
  const cookieName = cookie.slice(0, separator);
  const cookieValue = cookie.slice(separator + 1);
  const pageErrors = [];

  try {
    const profiles = [
      { name: "desktop", viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
      { name: "tablet", viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true },
      { name: "mobile", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
    ];

    for (const profile of profiles) {
      const context = await browser.newContext({
        viewport: profile.viewport,
        isMobile: profile.isMobile,
        hasTouch: profile.hasTouch
      });
      await context.addCookies([{
        name: cookieName,
        value: cookieValue,
        url: baseUrl,
        sameSite: "Lax"
      }]);
      const page = await context.newPage();
      page.on("pageerror", error => pageErrors.push(profile.name + ": " + error.message));

      if (profile.name === "mobile") {
        // Keep the page itself reachable, but make answer submission fail as a
        // transport outage. This exercises the real IndexedDB outbox and retry path.
        await context.route("**/api/lms/live-quiz/sessions/*/answers", route => route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Simulated temporary answer-service outage for browser recovery coverage." })
        }));
      }

      const response = await page.goto(
        baseUrl + "/student/classes/" + encodeURIComponent(subjectId) + "/activities",
        { waitUntil: "domcontentloaded" }
      );
      assert.equal(response?.status(), 200, profile.name + " student learning page must load with the signed student session.");
      // Wait for the client workspace's initial fetch/hydration before filling
      // the controlled PIN input; otherwise an early fill can be overwritten
      // when React hydrates and the join button remains disabled.
      await page.getByText("Loading lessons and quizzes…", { exact: true })
        .waitFor({ state: "detached", timeout: 20_000 });
      await page.getByText("Loading learning items…", { exact: true })
        .waitFor({ state: "detached", timeout: 20_000 });
      assert.match(joinCode, /^\d{6}$/, "The browser smoke session must receive a valid six-digit PIN.");
      const pinInput = page.locator('input[autocomplete="one-time-code"]');
      await pinInput.waitFor({ state: "visible" });
      await pinInput.fill(joinCode);
      assert.equal(await pinInput.inputValue(), joinCode, profile.name + " PIN input must retain the exact six-digit value.");
      const joinButton = page.getByRole("button", { name: "Join session" });
      for (let attempt = 0; attempt < 100 && !(await joinButton.isEnabled()); attempt += 1) {
        await page.waitForTimeout(100);
      }
      assert.equal(await joinButton.isEnabled(), true,
        profile.name + " join button must be enabled after hydration and a valid PIN; entered=" +
        JSON.stringify(await pinInput.inputValue()));
      await joinButton.click();
      await page.getByRole("heading", {
        name: "Which option is correct for this integration test?"
      }).waitFor({ state: "visible", timeout: 20_000 });

      const layout = await page.evaluate(() => ({
        viewportWidth: document.documentElement.clientWidth,
        documentWidth: document.documentElement.scrollWidth,
        questionWidth: document.querySelector("h3")?.getBoundingClientRect().width ?? 0
      }));
      assert.ok(layout.questionWidth > 0, profile.name + " question prompt must have a rendered layout box.");
      assert.ok(layout.documentWidth <= layout.viewportWidth + 2,
        profile.name + " Live Quiz player must not introduce horizontal page overflow: " + JSON.stringify(layout));

      if (profile.name === "mobile") {
        const correctAnswer = page.getByRole("radio", { name: "Correct answer", exact: true });
        await correctAnswer.focus();
        await page.keyboard.press("Space");
        assert.equal(await correctAnswer.isChecked(), true,
          "A student must be able to select an answer using the keyboard.");
        await page.getByRole("button", { name: "Submit answer" }).click();

        const queueAlert = page.getByRole("group", { name: "Unconfirmed saved answers" });
        await queueAlert.waitFor({ state: "visible", timeout: 15_000 });
        assert.match(await queueAlert.innerText(), /1 unconfirmed saved answer/i,
          "A failed browser request must leave one participant-scoped IndexedDB answer visible.");

        // Simulate a closed/reopened tab: the session state is not restored, but
        // the durable answer remains in IndexedDB and must be surfaced after rejoin.
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.getByText("Loading lessons and quizzes…", { exact: true })
          .waitFor({ state: "detached", timeout: 20_000 });
        await page.getByText("Loading learning items…", { exact: true })
          .waitFor({ state: "detached", timeout: 20_000 });
        await pinInput.fill(joinCode);
        assert.equal(await pinInput.inputValue(), joinCode,
          "The original student PIN must remain available after the simulated browser restart.");
        for (let attempt = 0; attempt < 100 && !(await joinButton.isEnabled()); attempt += 1) {
          await page.waitForTimeout(100);
        }
        assert.equal(await joinButton.isEnabled(), true,
          "The same student must be able to rejoin the session after the page reload.");
        await joinButton.click();
        await page.getByRole("heading", {
          name: "Which option is correct for this integration test?"
        }).waitFor({ state: "visible", timeout: 20_000 });
        await queueAlert.waitFor({ state: "visible", timeout: 15_000 });
        assert.match(await queueAlert.innerText(), /1 unconfirmed saved answer/i,
          "IndexedDB queue content must survive a page reload and same-student rejoin.");

        await page.getByRole("button", { name: "Discard local retry copies…" }).click();
        await page.getByRole("button", { name: "Confirm discard local copies" }).waitFor({ state: "visible" });
        await page.getByRole("button", { name: "Keep saved answers" }).click();
        await queueAlert.waitFor({ state: "visible" });
        assert.match(await queueAlert.innerText(), /unconfirmed saved answer/i,
          "Cancelling the discard confirmation must keep the local answer.");

        await page.getByRole("button", { name: "Discard local retry copies…" }).click();
        await page.getByRole("button", { name: "Confirm discard local copies" }).click();
        await queueAlert.waitFor({ state: "detached", timeout: 15_000 });
        await page.getByText(/SAGA's receipt status remains unknown/).waitFor({ state: "visible" });

        // Advance from the first question to the fixture's IMAGE_MARKING item.
        // The browser remains joined while the teacher uses the normal host API.
        for (let index = 0; index < 4; index += 1) {
          const advanced = await request(
            "/api/lms/live-quiz/sessions/" + sessionId + "/control",
            teacher,
            { action: "advance" },
            "POST"
          );
          assert.equal(advanced.status, 200, JSON.stringify(advanced.body));
        }

        const imageTarget = page.getByRole("button", { name: "Image marking target area" });
        await imageTarget.waitFor({ state: "visible", timeout: 20_000 });
        assert.equal(await imageTarget.isEnabled(), true,
          "The Image Marking target must be enabled before keyboard interaction.");
        await imageTarget.focus();
        assert.equal(await imageTarget.evaluate(element => document.activeElement === element), true,
          "The Image Marking target must receive keyboard focus.");
        await imageTarget.press("Enter");
        await page.locator('p[aria-live="polite"]')
          .filter({ hasText: /^1 marker\(s\) placed\./ })
          .waitFor({ state: "visible", timeout: 5_000 });
        await imageTarget.press("Space");
        await page.locator('p[aria-live="polite"]')
          .filter({ hasText: /^2 marker\(s\) placed\./ })
          .waitFor({ state: "visible", timeout: 5_000 });
        await page.keyboard.press("ArrowRight");
        await page.getByText(/Last marker: 52\.0%, 50\.0%\./)
          .waitFor({ state: "visible", timeout: 5_000 });
        await page.getByRole("button", { name: "Submit answer" }).click();
        await page.getByText("Answer received by SAGA", { exact: true })
          .waitFor({ state: "visible", timeout: 15_000 });
      }

      await context.close();
    }
  } finally {
    await browser.close();
  }

  assert.deepEqual(pageErrors, [], "Student browser sessions must not throw uncaught page errors.");
}

async function runTeacherBrowserSmoke({ teacher, schoolSlug }) {
  assert.equal(process.env.LIVE_QUIZ_BROWSER_E2E, "true",
    "Teacher browser smoke tests must run only in the dedicated Chromium CI job.");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  const cookie = await signedCookie(teacher);
  const separator = cookie.indexOf("=");
  const cookieName = cookie.slice(0, separator);
  const cookieValue = cookie.slice(separator + 1);
  const pageErrors = [];

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 }
    });
    await context.addCookies([{
      name: cookieName,
      value: cookieValue,
      url: baseUrl,
      sameSite: "Lax"
    }]);
    const page = await context.newPage();
    page.on("pageerror", error => pageErrors.push(error.message));

    const response = await page.goto(
      baseUrl + "/" + encodeURIComponent(schoolSlug) + "/classes/e2e-lq?section=activities",
      { waitUntil: "domcontentloaded" }
    );
    assert.equal(response?.status(), 200,
      "Teacher Learning Management class workspace must load with the signed host account.");

    // Newly created test teachers receive the normal first-use onboarding
    // tour. Dismiss it through its accessible product control before the host
    // interaction checks; do not bypass the overlay with force-clicks.
    const onboarding = page.locator('section[role="dialog"][aria-labelledby="onboarding-title"]');
    // The guide is mounted after the teacher workspace hydrates, so wait for
    // visibility rather than checking it immediately after domcontentloaded.
    await onboarding.waitFor({ state: "visible", timeout: 15_000 });
    await onboarding.getByRole("button", { name: "Skip guide" }).click();
    await onboarding.waitFor({ state: "hidden", timeout: 10_000 });

    const launchButton = page.getByRole("button", { name: "Host live session" });
    await launchButton.waitFor({ state: "visible", timeout: 20_000 });
    await launchButton.click();
    const pin = page.locator('[aria-label^="Join PIN "]');
    await pin.waitFor({ state: "visible", timeout: 20_000 });
    assert.match(await pin.getAttribute("aria-label"), /^Join PIN \d{6}$/,
      "The host UI must display the one-time six-digit session PIN.");

    await page.getByRole("button", { name: "Start quiz" }).click();
    await page.getByRole("button", { name: "Pause" }).waitFor({ state: "visible", timeout: 20_000 });
    await page.getByRole("button", { name: "Pause" }).click();
    await page.getByRole("button", { name: "Resume" }).waitFor({ state: "visible", timeout: 20_000 });
    await page.getByRole("button", { name: "Resume" }).click();
    await page.getByRole("button", { name: "Next question" }).waitFor({ state: "visible", timeout: 20_000 });
    await page.getByRole("button", { name: "Next question" }).click();
    await page.getByText("Question 2 / 9", { exact: true })
      .waitFor({ state: "visible", timeout: 20_000 });
    await page.getByRole("button", { name: "End quiz" }).click();
    await page.getByRole("button", { name: "Close host panel" })
      .waitFor({ state: "visible", timeout: 20_000 });

    await context.close();
  } finally {
    await browser.close();
  }

  assert.deepEqual(pageErrors, [], "Teacher host browser session must not throw uncaught page errors.");
}

async function seed(pool) {
  const now = new Date();
  const stamp = [now, now];
  const fixture = {
    schoolA: { id: id("school"), slug: id("school").toLowerCase() },
    schoolB: { id: id("school"), slug: id("school").toLowerCase() },
    teacher: { id: id("teacher"), role: "TEACHER" },
    otherTeacher: { id: id("teacher"), role: "TEACHER" },
    schoolAdmin: { id: id("teacher"), role: "TEACHER" },
    otherSchoolAdmin: { id: id("teacher"), role: "TEACHER" },
    studentOne: { id: id("student"), role: "STUDENT" },
    studentTwo: { id: id("student"), role: "STUDENT" },
    unassigned: { id: id("student"), role: "STUDENT" },
    overflowStudent: { id: id("student"), role: "STUDENT" },
    otherSchoolStudent: { id: id("student"), role: "STUDENT" },
    loadStudents: Array.from({ length: 90 }, () => ({ id: id("student"), role: "STUDENT" })),
    subjectId: id("subject"),
    moduleId: id("module"),
    activityId: id("activity"),
    quizId: id("quiz"),
    questionId: id("question"),
    objectiveQuestionIds: Array.from({ length: 8 }, () => id("question"))
  };
  fixture.teacher.schoolId = fixture.schoolA.id;
  fixture.otherTeacher.schoolId = fixture.schoolA.id;
  fixture.schoolAdmin.schoolId = fixture.schoolA.id;
  fixture.otherSchoolAdmin.schoolId = fixture.schoolB.id;
  fixture.studentOne.schoolId = fixture.schoolA.id;
  fixture.studentTwo.schoolId = fixture.schoolA.id;
  fixture.unassigned.schoolId = fixture.schoolA.id;
  fixture.overflowStudent.schoolId = fixture.schoolA.id;
  fixture.otherSchoolStudent.schoolId = fixture.schoolB.id;
  for (const student of fixture.loadStudents) student.schoolId = fixture.schoolA.id;

  await pool.query(
    'INSERT INTO "School" ("id","slug","name","shortName","isActive","subscriptionStatus","createdAt","updatedAt") VALUES ($1,$2,$3,$4,true,\'ACTIVE\',$5,$6),($7,$8,$9,$10,true,\'ACTIVE\',$5,$6)',
    [
      fixture.schoolA.id, fixture.schoolA.slug, "Live Quiz E2E School A", "E2EA",
      ...stamp, fixture.schoolB.id, fixture.schoolB.slug, "Live Quiz E2E School B", "E2EB"
    ]
  );

  const users = [
    { ...fixture.teacher, email: "teacher@" + fixture.schoolA.slug + ".test", fullName: "E2E Host Teacher" },
    { ...fixture.otherTeacher, email: "other-teacher@" + fixture.schoolA.slug + ".test", fullName: "Other Teacher" },
    { ...fixture.schoolAdmin, email: "school-admin@" + fixture.schoolA.slug + ".test", fullName: "School Admin" },
    { ...fixture.otherSchoolAdmin, email: "school-admin@" + fixture.schoolB.slug + ".test", fullName: "Other School Admin" },
    { ...fixture.studentOne, email: "student-one@" + fixture.schoolA.slug + ".test", fullName: "Student One", studentNumber: "E2E-001" },
    { ...fixture.studentTwo, email: "student-two@" + fixture.schoolA.slug + ".test", fullName: "Student Two", studentNumber: "E2E-002" },
    { ...fixture.unassigned, email: "unassigned@" + fixture.schoolA.slug + ".test", fullName: "Unassigned Student", studentNumber: "E2E-003" },
    { ...fixture.overflowStudent, email: "overflow@" + fixture.schoolA.slug + ".test", fullName: "Overflow Student", studentNumber: "E2E-004" },
    { ...fixture.otherSchoolStudent, email: "outsider@" + fixture.schoolB.slug + ".test", fullName: "Other School Student", studentNumber: "E2E-005" },
    ...fixture.loadStudents.map((student, index) => ({
      ...student,
      email: "load-" + (index + 1) + "@" + fixture.schoolA.slug + ".test",
      fullName: "Load Test Student " + (index + 1),
      studentNumber: "E2E-LQ-" + String(index + 1).padStart(3, "0")
    }))
  ];
  fixture.users = users;

  for (const user of users) {
    await pool.query(
      'INSERT INTO "User" ("id","email","passwordHash","role","schoolId","fullName","studentNumber","emailVerifiedAt","createdAt","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [
        user.id, user.email, "e2e-only-password-hash", user.role, user.schoolId,
        user.fullName, user.studentNumber ?? null, now, ...stamp
      ]
    );
  }
  await pool.query(
    'UPDATE "User" SET "isSchoolAdmin" = true WHERE "id" = ANY($1::text[])',
    [[fixture.schoolAdmin.id, fixture.otherSchoolAdmin.id]]
  );

  await pool.query(
    'INSERT INTO "Subject" ("id","schoolId","teacherId","code","title","term","academicYear","createdAt","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [fixture.subjectId, fixture.schoolA.id, fixture.teacher.id, "E2E-LQ", "Live Quiz HTTP Class", "1st Semester", "2026-2027", ...stamp]
  );
  await pool.query(
    'INSERT INTO "Enrollment" ("id","subjectId","studentUserId","studentName","studentNumber","createdAt") VALUES ($1,$2,$3,$4,$5,$6),($7,$2,$8,$9,$10,$6),($11,$2,$12,$13,$14,$6)',
    [
      id("enrollment"), fixture.subjectId, fixture.studentOne.id, "Student One", "E2E-001", now,
      id("enrollment"), fixture.studentTwo.id, "Student Two", "E2E-002",
      id("enrollment"), fixture.overflowStudent.id, "Overflow Student", "E2E-004"
    ]
  );
  const loadEnrollmentValues = fixture.loadStudents.flatMap((student, index) => [
    id("enrollment"), fixture.subjectId, student.id,
    "Load Test Student " + (index + 1),
    "E2E-LQ-" + String(index + 1).padStart(3, "0"),
    now
  ]);
  const loadEnrollmentRows = fixture.loadStudents.map((_, index) => {
    const offset = index * 6;
    return "(" + Array.from({ length: 6 }, (_, column) => "$" + (offset + column + 1)).join(",") + ")";
  });
  await pool.query(
    'INSERT INTO "Enrollment" ("id","subjectId","studentUserId","studentName","studentNumber","createdAt") VALUES ' + loadEnrollmentRows.join(","),
    loadEnrollmentValues
  );
  await pool.query(
    'INSERT INTO "LmsModule" ("id","classId","title","orderIndex","isPublished","createdAt","updatedAt") VALUES ($1,$2,$3,0,true,$4,$5)',
    [fixture.moduleId, fixture.subjectId, "Published Live Quiz Module", ...stamp]
  );
  await pool.query(
    'INSERT INTO "LmsActivity" ("id","moduleId","type","title","orderIndex","isPublished","practice","createdAt","updatedAt") VALUES ($1,$2,\'QUIZ\',$3,0,true,true,$4,$5)',
    [fixture.activityId, fixture.moduleId, "Live Quiz HTTP Fixture", ...stamp]
  );
  await pool.query(
    'INSERT INTO "LmsQuiz" ("id","activityId","createdAt","updatedAt") VALUES ($1,$2,$3,$4)',
    [fixture.quizId, fixture.activityId, ...stamp]
  );
  const config = {
    options: [
      { id: "opt_correct", label: "Correct answer" },
      { id: "opt_wrong", label: "Incorrect answer" }
    ],
    correctOptionIds: ["opt_correct"],
    explanation: "Private answer-key explanation."
  };
  await pool.query(
    'INSERT INTO "LmsQuizQuestion" ("id","quizId","questionType","prompt","points","orderIndex","configJson","createdAt","updatedAt") VALUES ($1,$2,\'SINGLE_CHOICE\',$3,10,0,$4::jsonb,$5,$6)',
    [fixture.questionId, fixture.quizId, "Which option is correct for this integration test?", JSON.stringify(config), ...stamp]
  );


  const objectiveQuestions = [
    {
      id: fixture.objectiveQuestionIds[0], type: "FILL_BLANK",
      prompt: "A circuit uses {dash} to oppose current.",
      config: { correctAnswers: ["resistance"], caseSensitive: false }
    },
    {
      id: fixture.objectiveQuestionIds[1], type: "MATCHING",
      prompt: "Match each electrical quantity with its unit.",
      config: {
        leftItems: [{ id: "left_voltage", label: "Voltage" }, { id: "left_current", label: "Current" }],
        rightItems: [{ id: "right_ampere", label: "Ampere" }, { id: "right_volt", label: "Volt" }],
        correctPairs: { left_voltage: "right_volt", left_current: "right_ampere" }
      }
    },
    {
      id: fixture.objectiveQuestionIds[2], type: "ORDERING",
      prompt: "Arrange the safe power-up steps.",
      config: {
        items: [{ id: "step_power", label: "Switch the supply on" }, { id: "step_connect", label: "Connect the circuit" }],
        correctOrder: ["step_connect", "step_power"]
      }
    },
    {
      id: fixture.objectiveQuestionIds[3], type: "IMAGE_MARKING",
      prompt: "Mark the target node in the circuit diagram.",
      config: {
        imageUrl: "https://example.com/circuit.png",
        markers: [{ id: "target_node", x: 50, y: 50, label: "Target node" }],
        tolerancePercent: 10
      }
    },
    {
      id: fixture.objectiveQuestionIds[4], type: "RANGE_SLIDER",
      prompt: "Select the nominal reference value.",
      config: { min: 0, max: 100, step: 5, correctValue: 50, tolerance: 2.5 }
    },
    {
      id: fixture.objectiveQuestionIds[5], type: "MULTIPLE_CHOICE",
      prompt: "Select the two valid circuit configurations.",
      config: {
        options: [
          { id: "opt_series", label: "Series circuit" },
          { id: "opt_parallel", label: "Parallel circuit" },
          { id: "opt_open", label: "Open circuit" }
        ],
        correctOptionIds: ["opt_series", "opt_parallel"]
      }
    },
    {
      id: fixture.objectiveQuestionIds[6], type: "TRUE_FALSE",
      prompt: "A series circuit has a single current path.",
      config: {
        options: [{ id: "true", label: "True" }, { id: "false", label: "False" }],
        correctOptionIds: ["true"]
      }
    },
    {
      id: fixture.objectiveQuestionIds[7], type: "IMAGE_CHOICE",
      prompt: "Identify the resistor symbol.",
      config: {
        options: [
          { id: "opt_resistor", label: "Resistor", imageUrl: "https://example.com/resistor-symbol.png" },
          { id: "opt_capacitor", label: "Capacitor", imageUrl: "https://example.com/capacitor-symbol.png" }
        ],
        correctOptionIds: ["opt_resistor"]
      }
    }
  ];
  for (const [index, question] of objectiveQuestions.entries()) {
    await pool.query(
      'INSERT INTO "LmsQuizQuestion" ("id","quizId","questionType","prompt","points","orderIndex","configJson","createdAt","updatedAt") VALUES ($1,$2,$3,$4,10,$5,$6::jsonb,$7,$8)',
      [question.id, fixture.quizId, question.type, question.prompt, index + 1, JSON.stringify(question.config), ...stamp]
    );
  }

  return fixture;
}

test("Live Quiz authenticated HTTP lifecycle enforces tenancy, idempotency, privacy, and gradebook isolation", {
  skip: process.env.LIVE_QUIZ_HTTP_E2E !== "true"
}, async () => {
  required("DATABASE_URL", databaseUrl);
  required("AUTH_SECRET", authSecret);
  required("SAGA_LIVE_QUIZ_JOIN_CODE_SECRET", joinSecret);
  assert.equal(process.env.SAGA_LIVE_QUIZ_ENABLED, "true", "This test server must explicitly enable the server-only Live Quiz gate.");
  assert.equal(process.env.UPSTASH_REDIS_REST_URL || "", "", "The HTTP E2E suite must not use an external realtime account.");
  assert.equal(process.env.UPSTASH_REDIS_REST_TOKEN || "", "", "The HTTP E2E suite must not use an external realtime credential.");

  const pool = new Pool({ connectionString: databaseUrl, max: 8 });
  let fixture;
  try {
    fixture = await seed(pool);
    const teacher = fixture.teacher;
    const otherTeacher = fixture.otherTeacher;
    const studentOne = fixture.studentOne;
    const studentTwo = fixture.studentTwo;
    const unassigned = fixture.unassigned;
    const outsider = fixture.otherSchoolStudent;

    const unauthenticatedCreate = await request(
      "/api/lms/quizzes/" + fixture.quizId + "/live-sessions",
      null,
      { questionSeconds: 300 },
      "POST"
    );
    assert.equal(unauthenticatedCreate.status, 401, "Unauthenticated hosts must be rejected.");

    const oversizedCreate = await request(
      "/api/lms/quizzes/" + fixture.quizId + "/live-sessions",
      teacher,
      { mode: "RESILIENT", questionSeconds: 300, gracePeriodSeconds: 15, speedBonusEnabled: true, maxSpeedBonusPoints: 25, padding: "x".repeat(5_000) },
      "POST"
    );
    assert.equal(oversizedCreate.status, 413,
      "Session creation must reject settings payloads above its four-kilobyte request budget.");

    const created = await request(
      "/api/lms/quizzes/" + fixture.quizId + "/live-sessions",
      teacher,
      { mode: "RESILIENT", questionSeconds: 300, gracePeriodSeconds: 15, speedBonusEnabled: true, maxSpeedBonusPoints: 25 },
      "POST"
    );
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.match(created.body.joinCode, /^\d{6}$/);
    const sessionId = created.body.session.id;

    const storedPin = await pool.query(
      'SELECT "joinCodeHash" FROM "LmsLiveQuizSession" WHERE "id" = $1',
      [sessionId]
    );
    assert.equal(storedPin.rowCount, 1);
    assert.equal(storedPin.rows[0].joinCodeHash.length, 64, "Only a fixed-length HMAC digest should be persisted.");
    assert.notEqual(storedPin.rows[0].joinCodeHash, created.body.joinCode, "The plaintext PIN must not be stored.");

    const restored = await request(
      "/api/lms/quizzes/" + fixture.quizId + "/live-sessions",
      teacher
    );
    assert.equal(restored.status, 200);
    assert.equal(restored.body.session.id, sessionId);
    assert.equal(Object.hasOwn(restored.body, "joinCode"), false, "A restored host must not receive the one-time PIN again.");

    const wrongOwnerRestore = await request(
      "/api/lms/quizzes/" + fixture.quizId + "/live-sessions",
      otherTeacher
    );
    assert.equal(wrongOwnerRestore.status, 404, "Another teacher in the same school must not restore the host session.");

    const wrongOwnerRotation = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/rotate-pin",
      otherTeacher,
      {},
      "POST"
    );
    assert.equal(wrongOwnerRotation.status, 404, "Another teacher in the same school must not rotate this session PIN.");

    const originalPin = created.body.joinCode;
    const rotated = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/rotate-pin",
      teacher,
      {},
      "POST"
    );
    assert.equal(rotated.status, 200, JSON.stringify(rotated.body));
    assert.equal(rotated.body.joinCode.length, 6);
    assert.ok(rotated.body.joinCode.split("").every(char => char >= "0" && char <= "9"));
    assert.notEqual(rotated.body.joinCode, originalPin, "Rotation must issue a new PIN.");
    const rotatedHash = await pool.query(
      'SELECT "joinCodeHash" FROM "LmsLiveQuizSession" WHERE "id" = $1',
      [sessionId]
    );
    assert.equal(rotatedHash.rows[0].joinCodeHash.length, 64);
    assert.notEqual(rotatedHash.rows[0].joinCodeHash, rotated.body.joinCode, "The replacement PIN must not be stored in plaintext.");
    assert.notEqual(rotatedHash.rows[0].joinCodeHash, storedPin.rows[0].joinCodeHash, "Rotation must replace the old digest.");

    const oldPinJoin = await request(
      "/api/lms/live-quiz/join",
      studentOne,
      { joinCode: originalPin },
      "POST"
    );
    assert.equal(oldPinJoin.status, 404, "The previously issued PIN must stop working immediately.");

    const oversizedJoin = await request(
      "/api/lms/live-quiz/join",
      studentOne,
      { joinCode: rotated.body.joinCode, padding: "x".repeat(2_000) },
      "POST"
    );
    assert.equal(oversizedJoin.status, 413,
      "PIN join must reject oversized bodies before parsing the command.");

    const rejectedUnassignedJoin = await request(
      "/api/lms/live-quiz/join",
      unassigned,
      { joinCode: rotated.body.joinCode },
      "POST"
    );
    assert.equal(rejectedUnassignedJoin.status, 404, "Students without the class enrollment must not join.");
    const rejectedOtherSchoolJoin = await request(
      "/api/lms/live-quiz/join",
      outsider,
      { joinCode: rotated.body.joinCode },
      "POST"
    );
    assert.equal(rejectedOtherSchoolJoin.status, 404, "A PIN must not reveal sessions to another school.");

    let studentOneParticipantId = "";
    for (const student of [studentOne, studentTwo]) {
      const joined = await request(
        "/api/lms/live-quiz/join",
        student,
        { joinCode: rotated.body.joinCode },
        "POST"
      );
      assert.equal(joined.status, 200, JSON.stringify(joined.body));
      const safeJoinJson = JSON.stringify(joined.body);
      assert.equal(safeJoinJson.includes("correctOptionIds"), false, "Join payloads must never expose the answer key.");
      assert.equal(safeJoinJson.includes("Private answer-key explanation"), false, "Join payloads must not expose private explanations.");
      if (student === studentOne) studentOneParticipantId = joined.body.participant.id;
    }

    const beforeOversizedControl = await pool.query(
      'SELECT "eventSequence" FROM "LmsLiveQuizSession" WHERE "id" = $1',
      [sessionId]
    );
    const oversizedControl = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/control",
      teacher,
      { action: "start", padding: "x".repeat(2_000) },
      "POST"
    );
    assert.equal(oversizedControl.status, 413,
      "Host control must reject oversized command bodies before any state transition.");
    const afterOversizedControl = await pool.query(
      'SELECT "eventSequence" FROM "LmsLiveQuizSession" WHERE "id" = $1',
      [sessionId]
    );
    assert.equal(afterOversizedControl.rows[0].eventSequence,
      beforeOversizedControl.rows[0].eventSequence,
      "An oversized host command must not append events or advance the session.");

    const started = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/control",
      teacher,
      { action: "start" },
      "POST"
    );
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.session.status, "IN_PROGRESS");

    const oversizedAnswerKey = "http-e2e-" + randomUUID();
    const oversizedAnswer = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/answers",
      studentOne,
      {
        questionKey: fixture.questionId,
        idempotencyKey: oversizedAnswerKey,
        answer: "opt_correct",
        padding: "x".repeat(17_000)
      },
      "POST"
    );
    assert.equal(oversizedAnswer.status, 413,
      "Answer bodies above 16 KB must be rejected while streaming, before schema parsing or participant authorization.");
    const oversizedAnswerRows = await pool.query(
      'SELECT COUNT(*)::int AS "count" FROM "LmsLiveQuizAnswer" WHERE "sessionId" = $1 AND "idempotencyKey" = $2',
      [sessionId, oversizedAnswerKey]
    );
    assert.equal(oversizedAnswerRows.rows[0].count, 0,
      "An oversized answer body must not create a durable receipt.");

    const unjoinedHeartbeat = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/heartbeat",
      unassigned,
      {},
      "POST"
    );
    assert.equal(unjoinedHeartbeat.status, 403,
      "A same-school student without a participant record must not refresh presence.");
    const foreignSchoolHeartbeat = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/heartbeat",
      outsider,
      {},
      "POST"
    );
    assert.equal(foreignSchoolHeartbeat.status, 404,
      "Cross-school heartbeat requests must be concealed.");

    const beforeReconnectSequence = await pool.query(
      'SELECT "eventSequence" FROM "LmsLiveQuizSession" WHERE "id" = $1',
      [sessionId]
    );
    await pool.query(
      'UPDATE "LmsLiveQuizParticipant" SET "lastSeenAt" = $2 WHERE "sessionId" = $1 AND "studentId" = $3',
      [sessionId, new Date(Date.now() - 120_000), studentTwo.id]
    );
    const staleReconnectResults = await Promise.all([
      request(
        "/api/lms/live-quiz/sessions/" + sessionId + "/heartbeat",
        studentTwo,
        {},
        "POST"
      ),
      request(
        "/api/lms/live-quiz/sessions/" + sessionId + "/heartbeat",
        studentTwo,
        {},
        "POST"
      )
    ]);
    assert.ok(staleReconnectResults.every(result =>
      result.status === 200 && result.body?.status === "CONNECTED"
    ), "Concurrent stale reconnect heartbeats must both succeed: " +
      staleReconnectResults.map(result => JSON.stringify({ status: result.status, body: result.body })).join("; "));
    const afterReconnectSequence = await pool.query(
      'SELECT "eventSequence" FROM "LmsLiveQuizSession" WHERE "id" = $1',
      [sessionId]
    );
    assert.equal(afterReconnectSequence.rows[0].eventSequence, beforeReconnectSequence.rows[0].eventSequence + 1,
      "A stale heartbeat reconnect must append exactly one ordered event.");
    const reconnectEvent = await pool.query(
      'SELECT "eventType" FROM "LmsLiveQuizEvent" WHERE "sessionId" = $1 AND "sequence" = $2',
      [sessionId, afterReconnectSequence.rows[0].eventSequence]
    );
    assert.equal(reconnectEvent.rows[0].eventType, "PARTICIPANT_RECONNECTED");

    const foreignTeacherControl = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/control",
      otherTeacher,
      { action: "pause" },
      "POST"
    );
    assert.equal(foreignTeacherControl.status, 404, "A different same-school teacher must not control the session.");

    const replay = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/events?after=0",
      studentOne
    );
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    const replayJson = JSON.stringify(replay.body);
    assert.equal(replay.body.events.some(event => event.type === "JOIN_CODE_ROTATED"), false,
      "Student event replay must not reveal host-only PIN rotation events.");
    assert.equal(replayJson.includes("correctOptionIds"), false, "Event replay must strip answer keys.");
    assert.equal(replayJson.includes("Private answer-key explanation"), false, "Event replay must strip private explanations.");
    assert.ok(replay.body.events.some(event => event.type === "QUESTION_OPENED"), "The opened question must be replayable.");

    const answerKey = "http-e2e-" + randomUUID();
    const answerRequest = {
      questionKey: fixture.questionId,
      idempotencyKey: answerKey,
      answer: "opt_correct",
      clientQueuedAt: new Date().toISOString()
    };
    const answer = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/answers",
      studentOne,
      answerRequest,
      "POST"
    );
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(answer.body.receipt.status, "ACCEPTED");
    assert.ok(answer.body.receipt.gamePoints >= 10, "Game points must be calculated on the server.");

    const retry = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/answers",
      studentOne,
      answerRequest,
      "POST"
    );
    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    assert.equal(retry.body.receipt.idempotencyKey, answerKey);
    assert.equal(retry.body.receipt.eventSequence, answer.body.receipt.eventSequence, "An idempotent retry must return the original receipt.");

    const secondKeyForSameQuestion = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/answers",
      studentOne,
      { ...answerRequest, idempotencyKey: "http-e2e-" + randomUUID() },
      "POST"
    );
    assert.equal(secondKeyForSameQuestion.status, 200, JSON.stringify(secondKeyForSameQuestion.body));
    assert.equal(secondKeyForSameQuestion.body.receipt.idempotencyKey, answerKey,
      "A second tab using a new retry key must receive the original participant/question receipt.");
    assert.equal(secondKeyForSameQuestion.body.receipt.eventSequence, answer.body.receipt.eventSequence);
    assert.equal(secondKeyForSameQuestion.body.receipt.alreadyReceived, true);

    let expectedSelfGamePoints = answer.body.receipt.gamePoints;

    const objectiveCases = [
      {
        type: "FILL_BLANK",
        questionId: fixture.objectiveQuestionIds[0],
        answer: ["resistance"],
        publicFields: ["caseSensitive"],
        privateFields: ["correctAnswers", "acceptedAnswers"]
      },
      {
        type: "MATCHING",
        questionId: fixture.objectiveQuestionIds[1],
        answer: { left_voltage: "right_volt", left_current: "right_ampere" },
        publicFields: ["leftItems", "rightItems"],
        privateFields: ["correctPairs"]
      },
      {
        type: "ORDERING",
        questionId: fixture.objectiveQuestionIds[2],
        answer: ["step_connect", "step_power"],
        publicFields: ["items"],
        privateFields: ["correctOrder"]
      },
      {
        type: "IMAGE_MARKING",
        questionId: fixture.objectiveQuestionIds[3],
        answer: [{ x: 50, y: 50 }],
        publicFields: ["imageUrl"],
        privateFields: ["markers", "tolerancePercent"]
      },
      {
        type: "RANGE_SLIDER",
        questionId: fixture.objectiveQuestionIds[4],
        answer: 50,
        publicFields: ["min", "max", "step"],
        privateFields: ["correctValue", "tolerance"]
      },
      {
        type: "MULTIPLE_CHOICE",
        questionId: fixture.objectiveQuestionIds[5],
        answer: ["opt_series", "opt_parallel"],
        publicFields: ["options"],
        privateFields: ["correctOptionIds"]
      },
      {
        type: "TRUE_FALSE",
        questionId: fixture.objectiveQuestionIds[6],
        answer: "true",
        publicFields: ["options"],
        privateFields: ["correctOptionIds"]
      },
      {
        type: "IMAGE_CHOICE",
        questionId: fixture.objectiveQuestionIds[7],
        answer: "opt_resistor",
        publicFields: ["options"],
        privateFields: ["correctOptionIds"]
      }
    ];

    for (const item of objectiveCases) {
      const advanced = await request(
        "/api/lms/live-quiz/sessions/" + sessionId + "/control",
        teacher,
        { action: "advance" },
        "POST"
      );
      assert.equal(advanced.status, 200, JSON.stringify(advanced.body));
      const eventPage = await request(
        "/api/lms/live-quiz/sessions/" + sessionId + "/events?after=0",
        studentOne
      );
      assert.equal(eventPage.status, 200, JSON.stringify(eventPage.body));
      const opened = eventPage.body.events.find(event =>
        event.type === "QUESTION_OPENED" && event.payload.question?.questionType === item.type
      );
      assert.ok(opened, "Expected a public QUESTION_OPENED event for " + item.type);
      const serializedConfig = JSON.stringify(opened.payload.question.config);
      for (const field of item.publicFields) {
        assert.ok(Object.hasOwn(opened.payload.question.config, field), item.type + " must project " + field);
      }
      for (const field of item.privateFields) {
        assert.equal(Object.hasOwn(opened.payload.question.config, field), false, item.type + " leaked " + field);
      }
      assert.equal(serializedConfig.includes("Private answer-key"), false);

      const objectiveAnswer = await request(
        "/api/lms/live-quiz/sessions/" + sessionId + "/answers",
        studentOne,
        {
          questionKey: item.questionId,
          idempotencyKey: "http-e2e-" + randomUUID(),
          answer: item.answer,
          clientQueuedAt: new Date().toISOString()
        },
        "POST"
      );
      assert.equal(objectiveAnswer.status, 200, item.type + ": " + JSON.stringify(objectiveAnswer.body));
      assert.equal(objectiveAnswer.body.receipt.status, "ACCEPTED", item.type);
      assert.ok(objectiveAnswer.body.receipt.gamePoints >= 10, item.type + " should earn server-calculated game points.");
      expectedSelfGamePoints += objectiveAnswer.body.receipt.gamePoints;
    }

    const studentLeaderboard = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/leaderboard",
      studentOne
    );
    assert.equal(studentLeaderboard.status, 200, JSON.stringify(studentLeaderboard.body));
    const studentLeaderboardJson = JSON.stringify(studentLeaderboard.body);
    assert.equal(studentLeaderboardJson.includes("Student Two"), false, "Students must not receive peer names.");
    assert.ok(studentLeaderboard.body.leaderboard.every(row => row.label === "You" || /^Player \d{2}$/.test(row.label)));
    assert.equal(studentLeaderboard.body.self.gamePoints, expectedSelfGamePoints);

    const studentOffsetLeaderboard = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/leaderboard?offset=1",
      studentOne
    );
    assert.equal(studentOffsetLeaderboard.status, 200);
    assert.equal(studentOffsetLeaderboard.body.pageOffset, 0, "Student peer lists must remain on the anonymized top page.");

    const hostPageTwo = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/leaderboard?offset=1",
      teacher
    );
    assert.equal(hostPageTwo.status, 200);
    assert.equal(hostPageTwo.body.pageOffset, 1);
    assert.equal(hostPageTwo.body.leaderboard.length, 1);
    assert.equal(hostPageTwo.body.leaderboard[0].rank, 2);

    const hostLeaderboard = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/leaderboard",
      teacher
    );
    assert.equal(hostLeaderboard.status, 200, JSON.stringify(hostLeaderboard.body));
    assert.ok(hostLeaderboard.body.leaderboard.some(row => row.label === "Student One"), "The host may see the named class leaderboard.");

    const unassignedEvents = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/events?after=0",
      unassigned
    );
    assert.equal(unassignedEvents.status, 403, "A same-school non-enrolled student must not replay the session.");
    const otherSchoolEvents = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/events?after=0",
      outsider
    );
    assert.equal(otherSchoolEvents.status, 404, "Cross-school event requests must be concealed.");

    const pause = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/control",
      teacher,
      { action: "pause" },
      "POST"
    );
    assert.equal(pause.status, 200, JSON.stringify(pause.body));
    assert.equal(pause.body.session.status, "PAUSED");

    const pausedRejoin = await request(
      "/api/lms/live-quiz/join",
      studentOne,
      { joinCode: rotated.body.joinCode },
      "POST"
    );
    assert.equal(pausedRejoin.status, 200, JSON.stringify(pausedRejoin.body));
    assert.equal(pausedRejoin.body.session.status, "PAUSED");
    assert.ok(pausedRejoin.body.session.currentQuestion, "A student rejoining during pause must see the current question.");
    assert.equal(pausedRejoin.body.participant.id, studentOneParticipantId, "Rejoining must preserve participant identity for the offline answer queue.");

    const resume = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/control",
      teacher,
      { action: "resume" },
      "POST"
    );
    assert.equal(resume.status, 200, JSON.stringify(resume.body));
    assert.equal(resume.body.session.status, "IN_PROGRESS");

    const completed = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/control",
      teacher,
      { action: "close" },
      "POST"
    );
    assert.equal(completed.status, 200, JSON.stringify(completed.body));
    assert.equal(completed.body.session.status, "COMPLETED");

    // A previously joined student can re-open a terminal session only for
    // local answer-queue recovery. This must not reactivate participant presence.
    const terminalPresenceTimestamp = new Date("2026-12-01T00:00:00.000Z");
    await pool.query(
      'UPDATE "LmsLiveQuizParticipant" SET "status" = \'LEFT\', "lastSeenAt" = $1 WHERE "sessionId" = $2 AND "studentId" = $3',
      [terminalPresenceTimestamp, sessionId, studentOne.id]
    );
    // Terminal recovery is intentionally independent of the current roster.
    // The student may have left or lost enrollment after their answer was sent.
    await pool.query(
      'DELETE FROM "Enrollment" WHERE "subjectId" = $1 AND "studentUserId" = $2',
      [fixture.subjectId, studentOne.id]
    );
    const terminalRejoin = await request(
      "/api/lms/live-quiz/join",
      studentOne,
      { joinCode: rotated.body.joinCode },
      "POST"
    );
    assert.equal(terminalRejoin.status, 200, JSON.stringify(terminalRejoin.body));
    assert.equal(terminalRejoin.body.session.status, "COMPLETED");
    assert.equal(terminalRejoin.body.session.currentQuestion, null,
      "A terminal recovery join must not disclose or restore a live question.");
    assert.equal(terminalRejoin.body.participant.id, studentOneParticipantId,
      "Terminal recovery must return only the original student's participant identity.");
    assert.equal(terminalRejoin.body.participant.status, "LEFT",
      "Terminal recovery must not reconnect or reactivate participant presence.");

    const terminalReceiptReplay = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/answers",
      studentOne,
      answerRequest,
      "POST"
    );
    assert.equal(terminalReceiptReplay.status, 200, JSON.stringify(terminalReceiptReplay.body));
    assert.equal(terminalReceiptReplay.body.receipt.idempotencyKey, answerKey);
    assert.equal(terminalReceiptReplay.body.receipt.eventSequence, answer.body.receipt.eventSequence,
      "A same-participant retry after session completion must recover the original receipt.");
    assert.equal(terminalReceiptReplay.body.receipt.alreadyReceived, true,
      "A terminal retry must be a read-only replay, not a new answer.");

    const terminalAlternateKeyReplay = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/answers",
      studentOne,
      { ...answerRequest, idempotencyKey: "http-e2e-" + randomUUID() },
      "POST"
    );
    assert.equal(terminalAlternateKeyReplay.status, 200, JSON.stringify(terminalAlternateKeyReplay.body));
    assert.equal(terminalAlternateKeyReplay.body.receipt.idempotencyKey, answerKey,
      "A different tab's local retry key must resolve to the original receipt after terminal recovery.");
    assert.equal(terminalAlternateKeyReplay.body.receipt.eventSequence, answer.body.receipt.eventSequence);
    const terminalReceiptRows = await pool.query(
      'SELECT COUNT(*)::int AS "count" FROM "LmsLiveQuizAnswer" WHERE "sessionId" = $1 AND "idempotencyKey" = $2',
      [sessionId, answerKey]
    );
    assert.equal(terminalReceiptRows.rows[0].count, 1,
      "Terminal receipt recovery must not duplicate the durable answer.");

    const postTerminalKey = "http-e2e-" + randomUUID();
    const postTerminalAnswer = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/answers",
      studentTwo,
      {
        questionKey: fixture.questionId,
        idempotencyKey: postTerminalKey,
        answer: "opt_correct",
        clientQueuedAt: new Date().toISOString()
      },
      "POST"
    );
    assert.equal(postTerminalAnswer.status, 409,
      "A participant without a prior receipt must not submit a new answer after the session ends.");
    const rejectedTerminalRows = await pool.query(
      'SELECT COUNT(*)::int AS "count" FROM "LmsLiveQuizAnswer" WHERE "sessionId" = $1 AND "idempotencyKey" = $2',
      [sessionId, postTerminalKey]
    );
    assert.equal(rejectedTerminalRows.rows[0].count, 0,
      "A new post-terminal answer must not be persisted.");

    const terminalPresence = await pool.query(
      'SELECT "status","lastSeenAt" FROM "LmsLiveQuizParticipant" WHERE "sessionId" = $1 AND "studentId" = $2',
      [sessionId, studentOne.id]
    );
    assert.equal(terminalPresence.rows[0].status, "LEFT");
    assert.equal(new Date(terminalPresence.rows[0].lastSeenAt).getTime(), terminalPresenceTimestamp.getTime(),
      "Terminal recovery must not refresh participant presence or write a reconnect transition.");

    const nonParticipantTerminalJoin = await request(
      "/api/lms/live-quiz/join",
      unassigned,
      { joinCode: rotated.body.joinCode },
      "POST"
    );
    assert.equal(nonParticipantTerminalJoin.status, 404,
      "A same-school student without an existing participant record must not enter a terminal recovery session.");
    const crossSchoolTerminalJoin = await request(
      "/api/lms/live-quiz/join",
      outsider,
      { joinCode: rotated.body.joinCode },
      "POST"
    );
    assert.equal(crossSchoolTerminalJoin.status, 404,
      "Cross-school accounts must not discover terminal sessions through recovery.");

    await pool.query('DELETE FROM "Enrollment" WHERE "subjectId" = $1 AND "studentUserId" = $2', [
      fixture.subjectId, studentTwo.id
    ]);
    const leaveAfterUnenrollment = await request(
      "/api/lms/live-quiz/sessions/" + sessionId + "/leave",
      studentTwo,
      {},
      "POST"
    );
    assert.equal(leaveAfterUnenrollment.status, 200, JSON.stringify(leaveAfterUnenrollment.body));
    assert.equal(leaveAfterUnenrollment.body.left, true, "A participant must be able to leave their own session after enrollment is removed.");

    const attemptCount = await pool.query(
      'SELECT COUNT(*)::int AS "count" FROM "LmsQuizAttempt" WHERE "quizId" = $1',
      [fixture.quizId]
    );
    const responseCount = await pool.query(
      'SELECT COUNT(*)::int AS "count" FROM "LmsQuizResponse" WHERE "attemptId" IN (SELECT "id" FROM "LmsQuizAttempt" WHERE "quizId" = $1)',
      [fixture.quizId]
    );
    const outboxCount = await pool.query(
      'SELECT COUNT(*)::int AS "count" FROM "LmsLiveQuizOutbox" WHERE "sessionId" = $1',
      [sessionId]
    );
    assert.equal(attemptCount.rows[0].count, 0, "Live Quiz must not create a normal LMS quiz attempt.");
    assert.equal(responseCount.rows[0].count, 0, "Live Quiz must not create normal LMS quiz responses.");
    assert.equal(outboxCount.rows[0].count, 0, "The external Pub/Sub outbox must remain unused when no provider is configured.");


    const deadLetterId = id("outbox");
    const sessionSequence = await pool.query(
      'SELECT "eventSequence" FROM "LmsLiveQuizSession" WHERE "id" = $1',
      [sessionId]
    );
    await pool.query(
      'INSERT INTO "LmsLiveQuizOutbox" ("id","sessionId","sequence","attemptCount","availableAt","deadAt","lastErrorCode","createdAt") VALUES ($1,$2,$3,12,$4,$4,$5,$4)',
      [deadLetterId, sessionId, sessionSequence.rows[0].eventSequence + 1, new Date(), "MAX_ATTEMPTS_REACHED"]
    );


    const anonymousOperationsPage = await requestPage("/manage/live-quiz-operations", null);
    assert.ok([302, 307].includes(anonymousOperationsPage.status),
      "Unauthenticated visitors must be redirected away from the operations page.");

    const regularTeacherOperationsPage = await requestPage("/manage/live-quiz-operations", teacher);
    assert.ok([302, 307].includes(regularTeacherOperationsPage.status),
      "A regular teacher must not render the school-admin operations page.");

    const schoolAdminOperationsPage = await requestPage("/manage/live-quiz-operations", fixture.schoolAdmin);
    assert.equal(schoolAdminOperationsPage.status, 200);
    assert.ok(schoolAdminOperationsPage.text.includes("Live Quiz notification health"));

    const regularTeacherOperations = await request(
      "/api/lms/live-quiz/operations/outbox",
      teacher
    );
    assert.equal(regularTeacherOperations.status, 403, "Regular teachers must not inspect school-wide notification operations.");

    const schoolAdminOperations = await request(
      "/api/lms/live-quiz/operations/outbox",
      fixture.schoolAdmin
    );
    assert.equal(schoolAdminOperations.status, 200, JSON.stringify(schoolAdminOperations.body));
    assert.equal(schoolAdminOperations.body.summary.deadLetterCount, 1);
    assert.equal(schoolAdminOperations.body.health.state, "CRITICAL",
      "A dead letter must override credential/runtime configuration and raise a critical health state.");
    assert.equal(schoolAdminOperations.body.deadLetters.length, 1);
    assert.equal(schoolAdminOperations.body.deadLetters[0].id, deadLetterId);
    assert.equal(JSON.stringify(schoolAdminOperations.body).includes("Student One"), false,
      "Operations data must not expose student identities.");

    const otherSchoolOperations = await request(
      "/api/lms/live-quiz/operations/outbox",
      fixture.otherSchoolAdmin
    );
    assert.equal(otherSchoolOperations.status, 200, JSON.stringify(otherSchoolOperations.body));
    assert.equal(otherSchoolOperations.body.summary.deadLetterCount, 0,
      "A school administrator must not see another school's dead-letter queue.");
    assert.equal(otherSchoolOperations.body.deadLetters.length, 0);

    const requeueWithoutProvider = await request(
      "/api/lms/live-quiz/operations/outbox",
      fixture.schoolAdmin,
      { outboxId: deadLetterId },
      "POST"
    );
    assert.equal(requeueWithoutProvider.status, 423,
      "Manual recovery must remain disabled until shared provider configuration and runtime gates are valid.");
    const retainedDeadLetter = await pool.query(
      'SELECT "deadAt","attemptCount" FROM "LmsLiveQuizOutbox" WHERE "id" = $1',
      [deadLetterId]
    );
    assert.ok(retainedDeadLetter.rows[0].deadAt, "A rejected recovery attempt must leave the dead-letter state unchanged.");
    assert.equal(retainedDeadLetter.rows[0].attemptCount, 12);
    const recoveryAudit = await pool.query(
      'SELECT COUNT(*)::int AS "count" FROM "AuditEvent" WHERE "entity" = $1 AND "entityId" = $2',
      ["LmsLiveQuizOutbox", deadLetterId]
    );
    assert.equal(recoveryAudit.rows[0].count, 0, "Rejected recovery must not create an audit event.");

    const loadSessionResponse = await request(
      "/api/lms/quizzes/" + fixture.quizId + "/live-sessions",
      teacher,
      { mode: "STANDARD", questionSeconds: 300, gracePeriodSeconds: 5, speedBonusEnabled: false, maxSpeedBonusPoints: 0 },
      "POST"
    );
    assert.equal(loadSessionResponse.status, 201, JSON.stringify(loadSessionResponse.body));
    const loadSessionId = loadSessionResponse.body.session.id;
    const loadSessionStart = await request(
      "/api/lms/live-quiz/sessions/" + loadSessionId + "/control",
      teacher,
      { action: "start" },
      "POST"
    );
    assert.equal(loadSessionStart.status, 200, JSON.stringify(loadSessionStart.body));

    const loadStartedAt = Date.now();
    const loadJoinResults = await Promise.all(fixture.loadStudents.map(student =>
      request("/api/lms/live-quiz/join", student, { joinCode: loadSessionResponse.body.joinCode }, "POST")
    ));
    const loadJoinDurationMs = Date.now() - loadStartedAt;
    assert.ok(loadJoinResults.every(result => result.status === 200),
      "All 90 concurrent authenticated join requests must succeed: " +
      loadJoinResults.map((result, index) => result.status === 200 ? null : index + ":" + JSON.stringify(result.body)).filter(Boolean).join("; "));
    assert.equal(new Set(loadJoinResults.map(result => result.body.participant.id)).size, 90,
      "Concurrent students must receive 90 distinct participant records.");

    const overflowJoin = await request(
      "/api/lms/live-quiz/join",
      fixture.overflowStudent,
      { joinCode: loadSessionResponse.body.joinCode },
      "POST"
    );
    assert.equal(overflowJoin.status, 409, JSON.stringify(overflowJoin.body));
    assert.match(overflowJoin.body.error, /90-student limit/i,
      "A 91st enrolled account must be rejected by the server-side classroom capacity guard.");
    const boundedParticipants = await pool.query(
      'SELECT COUNT(*)::int AS "count" FROM "LmsLiveQuizParticipant" WHERE "sessionId" = $1',
      [loadSessionId]
    );
    assert.equal(boundedParticipants.rows[0].count, 90,
      "Capacity rejection must not create a 91st participant row.");

    const loadLeaderboard = await request(
      "/api/lms/live-quiz/sessions/" + loadSessionId + "/leaderboard?offset=0",
      teacher
    );
    assert.equal(loadLeaderboard.status, 200, JSON.stringify(loadLeaderboard.body));
    assert.equal(loadLeaderboard.body.totalParticipants, 90, "Host leaderboard must expose all 90 concurrent joiners.");
    assert.equal(loadLeaderboard.body.leaderboard.length, 90);
    assert.ok(loadJoinDurationMs < 60_000,
      "The 90-request CI join burst should finish within 60 seconds; this is a regression bound, not a production capacity guarantee.");

    const loadAnswerStartedAt = Date.now();
    const loadAnswerResults = await Promise.all(fixture.loadStudents.map(student =>
      request(
        "/api/lms/live-quiz/sessions/" + loadSessionId + "/answers",
        student,
        {
          questionKey: fixture.questionId,
          idempotencyKey: "load-answer-" + randomUUID(),
          answer: "opt_correct",
          clientQueuedAt: new Date().toISOString()
        },
        "POST"
      )
    ));
    const loadAnswerDurationMs = Date.now() - loadAnswerStartedAt;
    assert.ok(loadAnswerResults.every(result =>
      result.status === 200 && result.body?.receipt?.status === "ACCEPTED"
    ), "All 90 concurrent authenticated answer submissions must be accepted: " +
      loadAnswerResults.map((result, index) => result.status === 200 && result.body?.receipt?.status === "ACCEPTED"
        ? null
        : index + ":" + JSON.stringify({ status: result.status, body: result.body })
      ).filter(Boolean).join("; "));
    assert.ok(loadAnswerDurationMs < 60_000,
      "The 90-request CI answer burst should finish within 60 seconds; this is a regression bound, not a production capacity guarantee.");
    const persistedLoadAnswers = await pool.query(
      'SELECT COUNT(*)::int AS "count" FROM "LmsLiveQuizAnswer" WHERE "sessionId" = $1 AND "status" = \'ACCEPTED\'',
      [loadSessionId]
    );
    assert.equal(persistedLoadAnswers.rows[0].count, 90,
      "Every successful concurrent response must have one durable answer receipt.");

    // Hold the shared session row lock while all 90 already-connected students
    // refresh presence. Routine heartbeats must update only their participant
    // rows and complete without waiting on this parent lock.
    const heartbeatLockClient = await pool.connect();
    let heartbeatPromise;
    let heartbeatCompletedBeforeUnlock = false;
    let heartbeatStartedAt = 0;
    try {
      await heartbeatLockClient.query("BEGIN");
      await heartbeatLockClient.query(
        'SELECT "id" FROM "LmsLiveQuizSession" WHERE "id" = $1 FOR UPDATE',
        [loadSessionId]
      );
      heartbeatStartedAt = Date.now();
      heartbeatPromise = Promise.all(fixture.loadStudents.map(student =>
        request(
          "/api/lms/live-quiz/sessions/" + loadSessionId + "/heartbeat",
          student,
          {},
          "POST"
        )
      ));
      let heartbeatDeadline;
      const earlyHeartbeatResult = await Promise.race([
        heartbeatPromise.then(results => ({ completed: true, results })),
        new Promise(resolve => {
          heartbeatDeadline = setTimeout(() => resolve({ completed: false, results: null }), 10_000);
        })
      ]);
      if (heartbeatDeadline) clearTimeout(heartbeatDeadline);
      heartbeatCompletedBeforeUnlock = earlyHeartbeatResult.completed;
    } finally {
      await heartbeatLockClient.query("ROLLBACK").catch(() => undefined);
      heartbeatLockClient.release();
    }
    const loadHeartbeatResults = await heartbeatPromise;
    const loadHeartbeatDurationMs = Date.now() - heartbeatStartedAt;
    assert.equal(heartbeatCompletedBeforeUnlock, true,
      "Ninety fresh connected heartbeats must not wait for the shared session-row lock.");
    assert.ok(loadHeartbeatResults.every(result =>
      result.status === 200 && result.body?.status === "CONNECTED"
    ), "All 90 concurrent authenticated heartbeats must succeed: " +
      loadHeartbeatResults.map((result, index) => result.status === 200 && result.body?.status === "CONNECTED"
        ? null
        : index + ":" + JSON.stringify({ status: result.status, body: result.body })
      ).filter(Boolean).join("; "));
    assert.ok(loadHeartbeatDurationMs < 10_000,
      "The 90-heartbeat CI burst should complete within 10 seconds while the session row is locked.");
    const refreshedPresence = await pool.query(
      'SELECT COUNT(*)::int AS "count" FROM "LmsLiveQuizParticipant" WHERE "sessionId" = $1 AND "status" = \'CONNECTED\' AND "lastSeenAt" >= NOW() - INTERVAL \'90 seconds\'',
      [loadSessionId]
    );
    assert.equal(refreshedPresence.rows[0].count, 90,
      "All 90 heartbeat requests must refresh their own durable participant presence.");

    if (process.env.LIVE_QUIZ_BROWSER_E2E === "true") {
      // Run browser automation after the 90-student API burst so Chromium and
      // its page polling cannot affect the synthetic capacity regression.
      const closeLoadSession = await request(
        "/api/lms/live-quiz/sessions/" + loadSessionId + "/control",
        teacher,
        { action: "close" },
        "POST"
      );
      assert.equal(closeLoadSession.status, 200, JSON.stringify(closeLoadSession.body));

      // Earlier access tests intentionally remove Student Two's enrollment.
      // Restore only this disposable fixture enrollment after those assertions so
      // the independent browser player scenario uses a currently enrolled account.
      await pool.query(
        'INSERT INTO "Enrollment" ("id","subjectId","studentUserId","studentName","studentNumber","createdAt") SELECT $1,$2,$3,$4,$5,$6 WHERE NOT EXISTS (SELECT 1 FROM "Enrollment" WHERE "subjectId" = $2 AND "studentUserId" = $3)',
        [id("enrollment"), fixture.subjectId, studentTwo.id, "Student Two", "E2E-002", new Date()]
      );

      const browserSession = await request(
        "/api/lms/quizzes/" + fixture.quizId + "/live-sessions",
        teacher,
        { mode: "RESILIENT", questionSeconds: 300, gracePeriodSeconds: 15, speedBonusEnabled: false, maxSpeedBonusPoints: 0 },
        "POST"
      );
      assert.equal(browserSession.status, 201, JSON.stringify(browserSession.body));
      const browserSessionId = browserSession.body.session.id;
      const startBrowserSession = await request(
        "/api/lms/live-quiz/sessions/" + browserSessionId + "/control",
        teacher,
        { action: "start" },
        "POST"
      );
      assert.equal(startBrowserSession.status, 200, JSON.stringify(startBrowserSession.body));

      await runStudentBrowserSmoke({
        student: studentTwo,
        teacher,
        subjectId: fixture.subjectId,
        sessionId: browserSessionId,
        joinCode: browserSession.body.joinCode
      });

      const closeBrowserSession = await request(
        "/api/lms/live-quiz/sessions/" + browserSessionId + "/control",
        teacher,
        { action: "close" },
        "POST"
      );
      assert.equal(closeBrowserSession.status, 200, JSON.stringify(closeBrowserSession.body));

      await runTeacherBrowserSmoke({
        teacher,
        schoolSlug: fixture.schoolA.slug
      });
    }

    const unauthorizedCron = await request("/api/cron/live-quiz-outbox", null, undefined, "GET");
    assert.equal(unauthorizedCron.status, 401, "The outbox drain endpoint must require its private bearer secret.");
    const authorizedCron = await request(
      "/api/cron/live-quiz-outbox",
      null,
      undefined,
      "GET",
      { authorization: "Bearer " + process.env.CRON_SECRET }
    );
    assert.equal(authorizedCron.status, 200, JSON.stringify(authorizedCron.body));
    assert.equal(authorizedCron.body.configured, false, "No provider credentials should be needed for the baseline HTTP tests.");
  } finally {
    if (fixture) {
      const userIds = fixture.users.map(user => user.id);
      await pool.query('DELETE FROM "User" WHERE "id" = ANY($1::text[])', [userIds]).catch(() => undefined);
      await pool.query('DELETE FROM "School" WHERE "id" = ANY($1::text[])', [[fixture.schoolA.id, fixture.schoolB.id]]).catch(() => undefined);
    }
    await pool.end();
  }
});
