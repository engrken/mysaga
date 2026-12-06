import { z } from "zod";
import { STUDY_AI_MAX_ITEMS, studyItemSchema } from "./ai";
import { STUDY_MAX_SOURCE_CHARS, STUDY_MIN_NOTES_CHARS } from "./text";

const title = z.string().trim().min(1).max(160);
const count = z.number().int().min(1).max(STUDY_AI_MAX_ITEMS).default(10);
const sourceText = z.string().trim().min(STUDY_MIN_NOTES_CHARS).max(STUDY_MAX_SOURCE_CHARS);

/** Body of POST /api/study/generate. Lesson text is always read server-side; the client never supplies it. */
export const generateStudySetSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("lesson"), lessonId: z.string().min(1).max(64), title: title.optional(), count }),
  z.object({ source: z.literal("notes"), text: sourceText, title, count }),
  z.object({ source: z.literal("file"), text: sourceText, title, count })
]);
export type GenerateStudySetInput = z.infer<typeof generateStudySetSchema>;

export const updateStudyItemSchema = studyItemSchema.partial();
export const createStudyItemSchema = studyItemSchema;

export const studyProgressSchema = z.object({
  itemId: z.string().min(1).max(64),
  result: z.enum(["got_it", "again"])
});
