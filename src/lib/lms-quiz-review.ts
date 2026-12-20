import type { LmsQuestionRecord } from "@/lib/lms-quiz-engine";

type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as RecordValue : {};
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0 || value.every(isEmpty);
  if (typeof value === "object") return Object.values(record(value)).every(isEmpty);
  return false;
}

export function formatLmsQuizStudentAnswer(question: LmsQuestionRecord, answer: unknown): string {
  if (isEmpty(answer)) return "No answer";
  const config = record(question.configJson);
  const optionLabels = new Map(
    (Array.isArray(config.options) ? config.options : [])
      .map(item => record(item))
      .filter(item => typeof item.id === "string" && typeof item.label === "string")
      .map(item => [item.id as string, item.label as string])
  );

  switch (question.questionType) {
    case "SINGLE_CHOICE":
    case "TRUE_FALSE":
    case "IMAGE_CHOICE":
      return optionLabels.get(String(answer)) ?? String(answer);
    case "MULTIPLE_CHOICE":
      return strings(answer).map(id => optionLabels.get(id) ?? id).join(", ");
    case "FILL_BLANK":
      return Array.isArray(answer) ? answer.map(value => String(value ?? "")).join(" · ") : String(answer);
    case "SHORT_ANSWER":
    case "RANGE_SLIDER":
      return String(answer);
    case "ESSAY": {
      const essay = record(answer);
      const text = typeof essay.text === "string" ? essay.text.trim() : "";
      const attachments = Array.isArray(essay.attachments)
        ? essay.attachments.map(item => record(item))
            .filter(item => typeof item.fileName === "string")
            .map(item => item.fileName as string)
        : [];
      return [text || "No written text", attachments.length ? "Attachments: " + attachments.join(", ") : ""]
        .filter(Boolean).join(" · ");
    }
    case "MATCHING": {
      const pairs = record(answer);
      const rightLabels = new Map(
        (Array.isArray(config.rightItems) ? config.rightItems : [])
          .map(item => record(item))
          .filter(item => typeof item.id === "string" && typeof item.label === "string")
          .map(item => [item.id as string, item.label as string])
      );
      return (Array.isArray(config.leftItems) ? config.leftItems : [])
        .map(item => record(item))
        .filter(item => typeof item.id === "string")
        .map(item => {
          const id = item.id as string;
          return String(item.label ?? id) + " → " + (typeof pairs[id] === "string" ? rightLabels.get(pairs[id] as string) ?? pairs[id] as string : "—");
        }).join("; ");
    }
    case "ORDERING": {
      const labels = new Map(
        (Array.isArray(config.items) ? config.items : [])
          .map(item => record(item))
          .filter(item => typeof item.id === "string" && typeof item.label === "string")
          .map(item => [item.id as string, item.label as string])
      );
      return strings(answer).map(id => labels.get(id) ?? id).join(" → ");
    }
    case "IMAGE_MARKING":
      return Array.isArray(answer)
        ? answer.map((value, index) => {
            const marker = record(value);
            if (typeof marker.x !== "number" || typeof marker.y !== "number") return "Marker " + (index + 1);
            return "Marker " + (index + 1) + " (" + marker.x.toFixed(1) + "%, " + marker.y.toFixed(1) + "%)";
          }).join("; ") || "No markers placed"
        : "No markers placed";
    default:
      return String(answer);
  }
}

export function formatLmsQuizCorrectAnswer(question: LmsQuestionRecord): string {
  const config = record(question.configJson);
  const optionLabels = new Map(
    (Array.isArray(config.options) ? config.options : [])
      .map(item => record(item))
      .filter(item => typeof item.id === "string" && typeof item.label === "string")
      .map(item => [item.id as string, item.label as string])
  );

  switch (question.questionType) {
    case "SINGLE_CHOICE":
    case "TRUE_FALSE":
    case "IMAGE_CHOICE":
    case "MULTIPLE_CHOICE":
      return strings(config.correctOptionIds).map(id => optionLabels.get(id) ?? id).join(", ");
    case "FILL_BLANK":
      return strings(config.correctAnswers).join(" · ");
    case "SHORT_ANSWER":
      return strings(config.acceptedAnswers).join(" / ") || "Requires teacher review";
    case "ESSAY":
      return "Requires teacher review";
    case "MATCHING": {
      const pairs = record(config.correctPairs);
      const rightLabels = new Map(
        (Array.isArray(config.rightItems) ? config.rightItems : [])
          .map(item => record(item))
          .filter(item => typeof item.id === "string" && typeof item.label === "string")
          .map(item => [item.id as string, item.label as string])
      );
      return (Array.isArray(config.leftItems) ? config.leftItems : [])
        .map(item => record(item))
        .filter(item => typeof item.id === "string")
        .map(item => {
          const id = item.id as string;
          const rightId = typeof pairs[id] === "string" ? pairs[id] as string : "";
          return String(item.label ?? id) + " → " + (rightLabels.get(rightId) ?? rightId);
        }).join("; ");
    }
    case "ORDERING": {
      const labels = new Map(
        (Array.isArray(config.items) ? config.items : [])
          .map(item => record(item))
          .filter(item => typeof item.id === "string" && typeof item.label === "string")
          .map(item => [item.id as string, item.label as string])
      );
      return strings(config.correctOrder).map(id => labels.get(id) ?? id).join(" → ");
    }
    case "IMAGE_MARKING": {
      const markers = Array.isArray(config.markers) ? config.markers.map(item => record(item)) : [];
      return markers.map((marker, index) => {
        const label = typeof marker.label === "string" && marker.label.trim()
          ? marker.label.trim() : "Target " + (index + 1);
        return label + " (" + Number(marker.x).toFixed(1) + "%, " + Number(marker.y).toFixed(1) + "%)";
      }).join("; ") || "No target markers configured";
    }
    case "RANGE_SLIDER":
      return typeof config.correctValue === "number"
        ? String(config.correctValue) + (typeof config.tolerance === "number" ? " (±" + config.tolerance + ")" : "")
        : "No correct value configured";
    default:
      return "No configured answer";
  }
}
