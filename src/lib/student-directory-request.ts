export type StudentDirectoryRequestInput = {
  schoolId: string; studentNumber: string; fullName: string; email: string;
  courseProgram: string; yearLevel: string; section?: string | null;
};
export type NormalizedStudentDirectoryRequest = {
  schoolId: string; studentNumber: string; fullName: string; email: string;
  courseProgram: string; yearLevel: string; section: string;
};
export function normalizeStudentDirectoryRequest(input: StudentDirectoryRequestInput): NormalizedStudentDirectoryRequest {
  return {
    schoolId: input.schoolId.trim(),
    studentNumber: input.studentNumber.trim().toLocaleUpperCase("en"),
    fullName: input.fullName.trim().replace(/\s+/g, " "),
    email: input.email.trim().toLocaleLowerCase("en"),
    courseProgram: input.courseProgram.trim().replace(/\s+/g, " "),
    yearLevel: input.yearLevel.trim().replace(/\s+/g, " "),
    section: (input.section ?? "").trim().replace(/\s+/g, " ") || "A"
  };
}
/** Bind the verification challenge to every field that will be stored. */
export function studentDirectoryRequestBinding(input: NormalizedStudentDirectoryRequest): string[] {
  return ["student-directory-request", input.schoolId, input.studentNumber, input.fullName,
    input.email, input.courseProgram, input.yearLevel, input.section];
}
