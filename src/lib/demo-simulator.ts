export type DemoRole = "TEACHER" | "STUDENT" | "ADMIN";
export type DemoAttendance = "PRESENT" | "LATE" | "ABSENT" | "EXCUSED";
export type DemoLearningType = "QUIZ" | "ASSIGNMENT" | "LESSON" | "RESOURCE";
export type DemoPublication = "DRAFT" | "PUBLISHED";
export type DemoStudent = {
  id: string; studentNumber: string; firstName: string; lastName: string; email: string;
  program: string; yearLevel: string; section: string; verified: boolean;
  portalAccountCreated: boolean; active: boolean;
};
export type DemoClass = {
  id: string; code: string; title: string; schedule: string; room: string;
  term: string; academicYear: string; program: string; yearLevel: string;
  section: string; instructor: string;
};
export type DemoAssessment = {
  id: string; classId: string; title: string; categoryId: string; maxScore: number;
  dueDate: string; linkedLearningItemId?: string;
};
export type DemoLearningItem = {
  id: string; classId: string; title: string; type: DemoLearningType; module: string;
  status: DemoPublication; dueAt: string; content: string; perfectScore: number;
  assessmentId?: string; attachments: string[]; materialLinks: string[];
};
export type DemoSubmission = {
  id: string; classId: string; studentId: string; learningItemId: string;
  status: "DRAFT" | "SUBMITTED" | "GRADED"; answer: string; files: string[];
  score: number | null; feedback: string;
};
export type DemoAnnouncement = {
  id: string; classId: string; title: string; body: string; status: DemoPublication;
  pinned: boolean; createdAt: string;
};
export type DemoSchool = {
  id: string; name: string; plan: "FREE" | "PREMIUM" | "PRO";
  teachers: number; students: number; active: boolean;
};
export type DemoSimulatorData = {
  students: DemoStudent[]; classes: DemoClass[]; assessments: DemoAssessment[];
  scores: Record<string, number | null>; attendance: Record<string, DemoAttendance>;
  gradeStatus: Record<string, "DRAFT" | "SUBMITTED" | "VERIFIED">;
  gradeVisible: Record<string, boolean>; categoryWeights: Record<string, number>;
  learningItems: DemoLearningItem[]; submissions: DemoSubmission[];
  announcements: DemoAnnouncement[]; schools: DemoSchool[]; selectedStudentId: string;
};

export const DEMO_GRADE_TREE = [
  { id: "lecture", parentId: null, name: "Lecture", weight: 60 },
  { id: "major-exams", parentId: "lecture", name: "Major Exams", weight: 50 },
  { id: "midterm", parentId: "major-exams", name: "Midterm", weight: 20 },
  { id: "final", parentId: "major-exams", name: "Final", weight: 30 },
  { id: "self-eval", parentId: "lecture", name: "Self Evaluation", weight: 25 },
  { id: "quiz-assignment", parentId: "lecture", name: "Quizzes + Assignments", weight: 15 },
  { id: "attendance", parentId: "lecture", name: "Attendance / Participation", weight: 10 },
  { id: "laboratory", parentId: null, name: "Laboratory", weight: 40 },
  { id: "lab-exam", parentId: "laboratory", name: "Laboratory Exam", weight: 50 },
  { id: "lab-exercise", parentId: "laboratory", name: "Laboratory Exercise", weight: 50 }
] as const;
export const DEMO_ATTENDANCE_OPTIONS: DemoAttendance[] = ["PRESENT", "LATE", "ABSENT", "EXCUSED"];
export function scoreKey(classId: string, studentId: string, assessmentId: string) {
  return classId + ":" + studentId + ":" + assessmentId;
}
export function attendanceKey(classId: string, studentId: string) {
  return classId + ":" + studentId;
}

export function createDemoData(): DemoSimulatorData {
  const students: DemoStudent[] = [
    { id: "demo-stu-001", studentNumber: "DEMO-26-001", firstName: "Mika", lastName: "Cruz", email: "mika.cruz@example.test", program: "BSECE", yearLevel: "3rd Year", section: "A", verified: true, portalAccountCreated: true, active: true },
    { id: "demo-stu-002", studentNumber: "DEMO-26-002", firstName: "Alex", lastName: "Santos", email: "alex.santos@example.test", program: "BSECE", yearLevel: "3rd Year", section: "A", verified: true, portalAccountCreated: true, active: true },
    { id: "demo-stu-003", studentNumber: "DEMO-26-003", firstName: "Sam", lastName: "Rivera", email: "sam.rivera@example.test", program: "BSECE", yearLevel: "3rd Year", section: "A", verified: false, portalAccountCreated: false, active: true },
    { id: "demo-stu-004", studentNumber: "DEMO-26-004", firstName: "Casey", lastName: "Reyes", email: "casey.reyes@example.test", program: "BSECE", yearLevel: "3rd Year", section: "A", verified: true, portalAccountCreated: false, active: true },
    { id: "demo-stu-005", studentNumber: "DEMO-26-005", firstName: "Jamie", lastName: "Navarro", email: "jamie.navarro@example.test", program: "BSECE", yearLevel: "3rd Year", section: "A", verified: false, portalAccountCreated: false, active: true },
    { id: "demo-stu-006", studentNumber: "DEMO-26-006", firstName: "Taylor", lastName: "Garcia", email: "taylor.garcia@example.test", program: "BSECE", yearLevel: "3rd Year", section: "A", verified: true, portalAccountCreated: true, active: true }
  ];
  const classes: DemoClass[] = [
    { id: "demo-ece18", code: "ECE 18", title: "Wireless Communications", schedule: "Mon & Wed · 9:00–10:30 AM", room: "Engineering 302", term: "First Semester", academicYear: "2026–2027", program: "BSECE", yearLevel: "3rd Year", section: "A", instructor: "Prof. Andrea Flores" },
    { id: "demo-ece23", code: "ECE 23", title: "Microprocessor Systems", schedule: "Tue & Thu · 1:00–2:30 PM", room: "Engineering Laboratory 2", term: "First Semester", academicYear: "2026–2027", program: "BSECE", yearLevel: "3rd Year", section: "A", instructor: "Prof. Andrea Flores" }
  ];
  const definitions = [
    { id: "midterm", title: "Midterm Examination", categoryId: "midterm", maxScore: 100, dueDate: "2026-10-21" },
    { id: "final", title: "Final Examination", categoryId: "final", maxScore: 100, dueDate: "2026-12-09" },
    { id: "self-eval", title: "Self Evaluation", categoryId: "self-eval", maxScore: 100, dueDate: "2026-12-05" },
    { id: "quiz-1", title: "Digital Modulation Quiz", categoryId: "quiz-assignment", maxScore: 20, dueDate: "2026-11-25", learningId: "demo-quiz-1" },
    { id: "assignment-1", title: "Transmission Line Worksheet", categoryId: "quiz-assignment", maxScore: 30, dueDate: "2026-12-04", learningId: "demo-assignment-1" },
    { id: "attendance-1", title: "Attendance · Current Period", categoryId: "attendance", maxScore: 100, dueDate: "2026-12-10" },
    { id: "lab-exam", title: "Laboratory Practical Exam", categoryId: "lab-exam", maxScore: 100, dueDate: "2026-12-02" },
    { id: "lab-exercise", title: "Laboratory Exercises", categoryId: "lab-exercise", maxScore: 100, dueDate: "2026-12-06" }
  ];
  const assessments: DemoAssessment[] = classes.flatMap(course => definitions.map(item => ({
    id: course.id + "-" + item.id, classId: course.id, title: item.title,
    categoryId: item.categoryId, maxScore: item.maxScore, dueDate: item.dueDate,
    ...(item.learningId ? { linkedLearningItemId: course.id + "-" + item.learningId } : {})
  })));
  const scores: Record<string, number | null> = {};
  const attendance: Record<string, DemoAttendance> = {};
  const rows = [
    [86, 91, 95, 18, 28, 84, 91],
    [92, 88, 92, 17, 27, 90, 94],
    [78, 82, 88, 15, 24, 77, 82],
    [89, 94, 90, 19, 29, 92, 90],
    [74, 79, 85, 14, 22, 75, 80],
    [95, 96, 97, 20, 30, 96, 98]
  ];
  classes.forEach((course, classIndex) => {
    students.forEach((person, index) => {
      const row = rows[index];
      const shift = classIndex === 0 ? 0 : -3;
      const values = [row[0] + shift, row[1] + shift, row[2], row[3], row[4], row[5] + shift, row[6] + shift];
      ["midterm", "final", "self-eval", "quiz-1", "assignment-1", "lab-exam", "lab-exercise"].forEach((id, scoreIndex) => {
        scores[scoreKey(course.id, person.id, course.id + "-" + id)] = values[scoreIndex];
      });
      attendance[attendanceKey(course.id, person.id)] = index === 4 ? "ABSENT" : index === 2 ? "LATE" : "PRESENT";
    });
  });
  const learningItems: DemoLearningItem[] = classes.flatMap(course => [
    { id: course.id + "-lesson-3", classId: course.id, title: "Module 3 · Digital Modulation", type: "LESSON" as const, module: "Module 3", status: "PUBLISHED" as const, dueAt: "", content: "Digital modulation changes a carrier signal to encode information. Review ASK, FSK, PSK, and QAM, then compare bandwidth efficiency and noise performance.", perfectScore: 0, attachments: ["Digital-Modulation-Notes.pdf"], materialLinks: ["https://example.test/digital-modulation"] },
    { id: course.id + "-resource-1", classId: course.id, title: "Transmission Line Formula Sheet", type: "RESOURCE" as const, module: "Reference Materials", status: "PUBLISHED" as const, dueAt: "", content: "A quick reference for characteristic impedance, reflection coefficient, VSWR, and input impedance.", perfectScore: 0, attachments: ["Transmission-Line-Formula-Sheet.pdf"], materialLinks: ["https://example.test/transmission-lines"] },
    { id: course.id + "-demo-quiz-1", classId: course.id, title: "Digital Modulation Quiz", type: "QUIZ" as const, module: "Module 3", status: "PUBLISHED" as const, dueAt: "2026-11-25T23:59", content: "Explain the difference between coherent and non-coherent detection.", perfectScore: 20, assessmentId: course.id + "-quiz-1", attachments: [], materialLinks: [] },
    { id: course.id + "-demo-assignment-1", classId: course.id, title: "Transmission Line Worksheet", type: "ASSIGNMENT" as const, module: "Module 4", status: "PUBLISHED" as const, dueAt: "2026-12-04T23:59", content: "Solve the sample transmission-line problems and show your working.", perfectScore: 30, assessmentId: course.id + "-assignment-1", attachments: [], materialLinks: [] },
    { id: course.id + "-draft-lesson", classId: course.id, title: "Module 4 · Hardware Interfaces", type: "LESSON" as const, module: "Module 4", status: "DRAFT" as const, dueAt: "", content: "Draft notes for serial and parallel transmission, synchronization, and modem interfaces.", perfectScore: 0, attachments: [], materialLinks: [] }
  ]);
  const submissions: DemoSubmission[] = classes.flatMap(course => [
    { id: course.id + "-submission-1", classId: course.id, studentId: students[0].id, learningItemId: course.id + "-demo-assignment-1", status: "SUBMITTED" as const, answer: "The reflection coefficient compares the reflected wave amplitude with the incident wave amplitude at the load.", files: ["mika-transmission-line-solution.pdf"], score: null, feedback: "" },
    { id: course.id + "-submission-2", classId: course.id, studentId: students[1].id, learningItemId: course.id + "-demo-quiz-1", status: "GRADED" as const, answer: "Coherent detection uses a reference carrier; non-coherent detection does not require carrier phase synchronization.", files: [], score: 18, feedback: "Good comparison. Add one practical example." }
  ]);
  const announcements: DemoAnnouncement[] = classes.map(course => ({
    id: course.id + "-announcement-1", classId: course.id, title: "Welcome to the new module",
    body: "Please review the published lesson and check Learning Management for the next activity.",
    status: "PUBLISHED", pinned: true, createdAt: "2026-12-08"
  }));
  return {
    students, classes, assessments, scores, attendance,
    gradeStatus: { "demo-ece18": "VERIFIED", "demo-ece23": "DRAFT" },
    gradeVisible: { "demo-ece18": true, "demo-ece23": false },
    categoryWeights: { lecture: 60, laboratory: 40 },
    learningItems, submissions, announcements,
    schools: [
      { id: "demo-school-1", name: "SAGA Sample College", plan: "PREMIUM", teachers: 12, students: 380, active: true },
      { id: "demo-school-2", name: "Eastview Technical Institute", plan: "FREE", teachers: 3, students: 86, active: true },
      { id: "demo-school-3", name: "Northfield Learning Academy", plan: "PRO", teachers: 18, students: 524, active: false }
    ],
    selectedStudentId: students[0].id
  };
}

export function isValidDemoSeed(data: DemoSimulatorData) {
  const rootWeight = DEMO_GRADE_TREE.filter(item => item.parentId === null)
    .reduce((sum, item) => sum + (data.categoryWeights[item.id] ?? item.weight), 0);
  const rootGroupsValid = rootWeight === 100;
  const directGroupsValid = ["lecture", "laboratory"].every(parent =>
    DEMO_GRADE_TREE.filter(item => item.parentId === parent).reduce((sum, item) => sum + item.weight, 0) === 100
  );
  const majorExamBudgetValid = DEMO_GRADE_TREE.filter(item => item.parentId === "major-exams")
    .reduce((sum, item) => sum + item.weight, 0) === 50;
  const syntheticIdentitiesOnly = data.students.every(person =>
    person.id.startsWith("demo-stu-") && person.email.endsWith("@example.test")
  );
  const syntheticClassesOnly = data.classes.every(course => course.id.startsWith("demo-"));
  const assessmentLinksResolve = data.assessments.every(item =>
    !item.linkedLearningItemId || data.learningItems.some(learning => learning.id === item.linkedLearningItemId)
  );
  return rootGroupsValid && directGroupsValid && majorExamBudgetValid && syntheticIdentitiesOnly && syntheticClassesOnly && assessmentLinksResolve;
}
