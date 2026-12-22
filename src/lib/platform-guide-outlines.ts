export type PlatformGuideOutline = {
  slug: string;
  title: string;
  category: string;
  summary: string;
  lastUpdated: string;
  sections: { heading: string; outline: string[]; todo: string }[];
};

export const platformGuideOutlines: PlatformGuideOutline[] = [
  {
    slug: "create-a-school-workspace",
    title: "Create or Join a School Workspace",
    category: "Getting started",
    summary: "An outline for teachers selecting a school workspace and students joining through the school's account and enrollment process.",
    lastUpdated: "December 22, 2026",
    sections: [
      { heading: "Before you begin", outline: ["Confirm whether your school already has a SAGA workspace.", "Use the school name and account details supplied by the school."], todo: "TODO(author): verify the current teacher registration and school-selection screens." },
      { heading: "Teacher setup", outline: ["Select an existing school or follow the available new-school workspace flow.", "Complete account verification and wait for any required school or platform approval."], todo: "TODO(author): document the current approval and invitation states." },
      { heading: "Student access", outline: ["Use the school-provided registration and directory matching process.", "Join only the classes linked to your own account."], todo: "TODO(author): add current student activation screenshots and school-specific exceptions." }
    ]
  },
  {
    slug: "configure-a-class-gradebook",
    title: "Configure a Class Gradebook",
    category: "Teaching workflows",
    summary: "A practical outline for creating a class record, configuring grading components, and checking assessment weights.",
    lastUpdated: "December 22, 2026",
    sections: [
      { heading: "Prepare the class", outline: ["Confirm the correct school, subject, academic year, and class roster.", "Review the course grading policy before entering weights."], todo: "TODO(author): verify the current class creation fields and role permissions." },
      { heading: "Build the grading structure", outline: ["Add the course's top-level grading components.", "Add nested components only where the course policy requires them.", "Check totals and validation messages before entering student scores."], todo: "TODO(author): document the exact parent/child weight rules from the current grading implementation." },
      { heading: "Add assessment items", outline: ["Create assessment items under the intended category.", "Confirm score limits and dates before recording results."], todo: "TODO(author): confirm supported item types and the exact item-edit workflow." }
    ]
  },
  {
    slug: "record-class-attendance",
    title: "Record and Review Class Attendance",
    category: "Teaching workflows",
    summary: "An outline for marking attendance against scheduled class dates and recording make-up class information.",
    lastUpdated: "December 22, 2026",
    sections: [
      { heading: "Check the class schedule", outline: ["Open the correct class and confirm the meeting date.", "Use the make-up class workflow only when it matches the school's record."], todo: "TODO(author): verify date creation, rescheduling, and make-up class controls." },
      { heading: "Mark attendance", outline: ["Select the applicable status for each enrolled student.", "Review the roster and date before saving."], todo: "TODO(author): confirm the exact status labels and any consecutive-absence rules." },
      { heading: "Correct a saved record", outline: ["Follow the class's authorized correction process.", "Keep any required explanation or school documentation."], todo: "TODO(author): document edit permissions, audit trail, and late-entry limits." }
    ]
  },
  {
    slug: "submit-and-finalize-grades",
    title: "Submit, Review, and Finalize Grades",
    category: "Registrar workflow",
    summary: "An outline explaining why submitted grades may remain provisional and what authorized verification means.",
    lastUpdated: "December 22, 2026",
    sections: [
      { heading: "Review before submission", outline: ["Check scores, attendance, incomplete work, and assessment settings.", "Resolve pending grading or review items before submission."], todo: "TODO(author): verify the current submission checklist and role requirements." },
      { heading: "Understand provisional results", outline: ["Distinguish a teacher-submitted record from an authorized final verification.", "Explain what students can see at each status."], todo: "TODO(author): confirm current status names and student visibility." },
      { heading: "Correct a submitted record", outline: ["Use the controlled correction process where permitted.", "Resubmit the amended record for the required review."], todo: "TODO(author): validate all correction/resubmission steps with the Registrar role." }
    ]
  },
  {
    slug: "manage-learning-files-and-drive",
    title: "Manage Learning Files and Google Drive Links",
    category: "Learning materials",
    summary: "An outline for attaching class resources and understanding private storage versus owner-managed Drive sharing.",
    lastUpdated: "December 22, 2026",
    sections: [
      { heading: "Choose an appropriate file source", outline: ["Use the supported SAGA upload flow for eligible files.", "Use a connected Google Drive account only where the feature requires it."], todo: "TODO(author): confirm current file types, upload size limits, and role differences." },
      { heading: "Check access before sharing", outline: ["Confirm that the file is attached to the correct class or activity.", "Use the intended recipient and school access controls."], todo: "TODO(author): document exact Google Drive permission behavior and link-sharing warnings." },
      { heading: "Understand ownership and cleanup", outline: ["Removing an attachment is not necessarily the same as deleting the original Drive file.", "Drive owners remain responsible for owner-managed sharing permissions."], todo: "TODO(author): verify all owner authorization and cleanup rules before publication." }
    ]
  }
];

export function getPlatformGuideOutline(slug: string) {
  return platformGuideOutlines.find(guide => guide.slug === slug) ?? null;
}
