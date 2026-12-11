import { z } from "zod";

const rubricId = z.string().trim().min(1).max(80);
const rubricLevelSchema = z.object({
  id: rubricId,
  label: z.string().trim().min(1).max(60)
});
const rubricCellSchema = z.object({
  levelId: rubricId,
  points: z.number().finite().min(0).max(100000),
  descriptor: z.string().max(600)
});
const rubricCriterionSchema = z.object({
  id: rubricId,
  title: z.string().trim().min(1).max(120),
  description: z.string().max(600),
  levels: z.array(rubricCellSchema).min(2).max(6)
});

export const activityRubricSchema = z.object({
  levels: z.array(rubricLevelSchema).min(2).max(6),
  criteria: z.array(rubricCriterionSchema).min(1).max(20)
}).superRefine((rubric, context) => {
  const levelIds = rubric.levels.map(level => level.id);
  if (new Set(levelIds).size !== levelIds.length) {
    context.addIssue({ code: "custom", path: ["levels"], message: "Performance-level IDs must be unique." });
  }
  if (new Set(rubric.levels.map(level => level.label.toLocaleLowerCase())).size !== rubric.levels.length) {
    context.addIssue({ code: "custom", path: ["levels"], message: "Use a different name for each performance level." });
  }
  if (new Set(rubric.criteria.map(criterion => criterion.id)).size !== rubric.criteria.length) {
    context.addIssue({ code: "custom", path: ["criteria"], message: "Rubric criteria must have unique IDs." });
  }

  let totalMaximum = 0;
  rubric.criteria.forEach((criterion, criterionIndex) => {
    const criterionLevelIds = criterion.levels.map(cell => cell.levelId);
    if (criterionLevelIds.length !== levelIds.length ||
        new Set(criterionLevelIds).size !== criterionLevelIds.length ||
        levelIds.some(levelId => !criterionLevelIds.includes(levelId))) {
      context.addIssue({
        code: "custom",
        path: ["criteria", criterionIndex, "levels"],
        message: "Each criterion needs exactly one score and descriptor for every performance level."
      });
      return;
    }

    const orderedCells = levelIds.map(levelId => criterion.levels.find(cell => cell.levelId === levelId)!);
    if (orderedCells[0].points <= 0) {
      context.addIssue({
        code: "custom",
        path: ["criteria", criterionIndex, "levels", 0, "points"],
        message: "The highest performance level must award more than zero points."
      });
    }
    for (let index = 1; index < orderedCells.length; index++) {
      if (orderedCells[index].points > orderedCells[index - 1].points) {
        context.addIssue({
          code: "custom",
          path: ["criteria", criterionIndex, "levels", index, "points"],
          message: "Points must stay the same or decrease from the highest to the lowest performance level."
        });
        break;
      }
    }
    totalMaximum += orderedCells[0].points;
  });
  if (totalMaximum > 100000) {
    context.addIssue({ code: "custom", path: ["criteria"], message: "The rubric total cannot exceed 100,000 points." });
  }
});

export type ActivityRubricConfig = z.infer<typeof activityRubricSchema>;
export type ActivityRubricSelection = {
  criterionId: string;
  levelId: string;
  comment: string;
};
export type ActivityRubricCriterionEvaluation = {
  criterionId: string;
  title: string;
  description: string;
  levelId: string;
  levelLabel: string;
  points: number;
  descriptor: string;
  comment: string;
};
export type ActivityRubricEvaluation = {
  rubricSnapshot: ActivityRubricConfig;
  criteria: ActivityRubricCriterionEvaluation[];
  maximumPoints: number;
  totalPoints: number;
  feedback: string;
  gradedAt: string;
};

export function stableActivityRubricString(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return "[" + value.map(stableActivityRubricString).join(",") + "]";
  const record = value as Record<string, unknown>;
  return "{" + Object.keys(record).sort().map(key =>
    JSON.stringify(key) + ":" + stableActivityRubricString(record[key])
  ).join(",") + "}";
}

export function rubricMaximumPoints(rubric: ActivityRubricConfig | null | undefined): number {
  if (!rubric) return 0;
  return rubric.criteria.reduce((total, criterion) => {
    const topLevel = rubric.levels[0];
    return total + (criterion.levels.find(cell => cell.levelId === topLevel.id)?.points ?? 0);
  }, 0);
}

export function validateActivityRubric(
  value: unknown,
  requireDescriptors = false
): { valid: true; rubric: ActivityRubricConfig; maximumPoints: number } |
   { valid: false; message: string } {
  const parsed = activityRubricSchema.safeParse(value);
  if (!parsed.success) {
    return { valid: false, message: parsed.error.issues[0]?.message ?? "Check the rubric criteria and performance levels." };
  }
  if (requireDescriptors && parsed.data.criteria.some(criterion =>
    criterion.levels.some(cell => !cell.descriptor.trim())
  )) {
    return { valid: false, message: "Add a performance descriptor to every criterion and performance-level cell before publishing." };
  }
  return { valid: true, rubric: parsed.data, maximumPoints: rubricMaximumPoints(parsed.data) };
}

export function createActivityRubricEvaluation(
  rubric: ActivityRubricConfig,
  selections: ActivityRubricSelection[],
  feedback: string,
  gradedAt = new Date().toISOString()
): ActivityRubricEvaluation {
  const valid = validateActivityRubric(rubric, true);
  if (!valid.valid) throw new Error(valid.message);
  if (selections.length !== rubric.criteria.length ||
      new Set(selections.map(selection => selection.criterionId)).size !== selections.length) {
    throw new Error("Select one performance level for every rubric criterion.");
  }

  const criteria = rubric.criteria.map(criterion => {
    const selection = selections.find(item => item.criterionId === criterion.id);
    if (!selection) throw new Error("Select one performance level for every rubric criterion.");
    const selectedCell = criterion.levels.find(cell => cell.levelId === selection.levelId);
    const level = rubric.levels.find(item => item.id === selection.levelId);
    if (!selectedCell || !level) throw new Error("One of the selected performance levels is no longer available.");
    return {
      criterionId: criterion.id,
      title: criterion.title,
      description: criterion.description,
      levelId: level.id,
      levelLabel: level.label,
      points: selectedCell.points,
      descriptor: selectedCell.descriptor,
      comment: selection.comment.trim()
    };
  });

  const totalPoints = criteria.reduce((sum, criterion) => sum + criterion.points, 0);
  return {
    rubricSnapshot: rubric,
    criteria,
    maximumPoints: valid.maximumPoints,
    totalPoints: Math.round((totalPoints + Number.EPSILON) * 100) / 100,
    feedback: feedback.trim(),
    gradedAt
  };
}

export function createDefaultActivityRubric(): ActivityRubricConfig {
  const levels = [
    { id: "level-exemplary", label: "Exemplary" },
    { id: "level-proficient", label: "Proficient" },
    { id: "level-developing", label: "Developing" },
    { id: "level-beginning", label: "Beginning" }
  ];
  const criteria = [
    {
      id: "criterion-content",
      title: "Content and accuracy",
      description: "Correctness, depth, and relevance of the work.",
      scores: [10, 8, 6, 3]
    },
    {
      id: "criterion-application",
      title: "Application and analysis",
      description: "Application of concepts, reasoning, and analysis.",
      scores: [6, 5, 4, 2]
    },
    {
      id: "criterion-communication",
      title: "Organization and presentation",
      description: "Clarity, organization, and communication.",
      scores: [4, 3, 2, 1]
    }
  ];
  return {
    levels,
    criteria: criteria.map(criterion => ({
      id: criterion.id,
      title: criterion.title,
      description: criterion.description,
      levels: criterion.scores.map((points, index) => ({
        levelId: levels[index].id,
        points,
        descriptor: [
          "Meets the criterion thoroughly and accurately.",
          "Meets the criterion with minor gaps.",
          "Meets the criterion partially; improvement is needed.",
          "Does not yet meet the criterion."
        ][index]
      }))
    }))
  };
}
