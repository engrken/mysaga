"use client";

import { useMemo } from "react";
import { calculateAssessmentBreakdown, calculateCategoryHierarchySummaries, calculateGradeBreakdown } from "@/lib/grades";

type GradeCategory = {
  id: string; parentId: string | null; name: string; weight: number; conversionBase: number;
};
type GradeAssessment = {
  id: string; categoryId: string; title: string; maxScore: number; weight: number | null; dueDate: string | null;
};
type RecordedScore = {
  assessmentId: string; points: number | null; remark: string | null;
};
type Props = {
  categories: GradeCategory[];
  assessments: GradeAssessment[];
  scores: RecordedScore[];
};

export default function GradeContributionPanel({ categories, assessments, scores }: Props) {
  const breakdown = useMemo(() => calculateGradeBreakdown(categories.map(category => ({
    id: category.id,
    parentId: category.parentId,
    weight: category.weight,
    conversionBase: category.conversionBase,
    assessments: assessments.filter(item => item.categoryId === category.id).map(item => ({
      title: item.title,
      dueDate: item.dueDate,
      maxScore: item.maxScore,
      weight: item.weight,
      scores: scores.filter(score => score.assessmentId === item.id)
    }))
  }))), [categories, assessments, scores]);
  const hierarchySummaries = calculateCategoryHierarchySummaries(categories, breakdown);
  const summaryById = new Map(hierarchySummaries.map(item => [item.categoryId, item]));
  const itemById = new Map(breakdown.items.map(item => [item.categoryId, item]));
  const byId = new Map(categories.map(category => [category.id, category]));
  const pathFor = (category: GradeCategory) => {
    const names: string[] = [category.name];
    const visited = new Set([category.id]);
    let parent = category.parentId ? byId.get(category.parentId) : undefined;
    while (parent && !visited.has(parent.id)) {
      visited.add(parent.id);
      names.unshift(parent.name);
      parent = parent.parentId ? byId.get(parent.parentId) : undefined;
    }
    return names.join(" / ");
  };
  const rootFor = (category: GradeCategory) => {
    let root = category;
    const visited = new Set([root.id]);
    while (root.parentId && byId.has(root.parentId) && !visited.has(root.parentId)) {
      root = byId.get(root.parentId)!;
      visited.add(root.id);
    }
    return root;
  };

  return <div className="earned-course-summary">
    <div className="earned-course-title">
      <strong>Earned course weight</strong>
      <span>{breakdown.totalPercent === null ? "No recorded assessments" : `${breakdown.totalPercent.toFixed(1)} / 100.0% course total`}</span>
    </div>
    <div className="earned-course-items">
      {categories.map(category => {
        const summary = summaryById.get(category.id);
        const item = itemById.get(category.id);
        if (!summary || summary.weight <= 0) return null;
        const root = rootFor(category);
        const categoryAssessments = assessments.filter(assessment => assessment.categoryId === category.id);
        const conversionBase = category.parentId ? byId.get(category.parentId)?.conversionBase ?? category.conversionBase : category.conversionBase;
        const componentBreakdown = categoryAssessments.length ? calculateAssessmentBreakdown({
          conversionBase,
          assessments: categoryAssessments.map(assessment => ({
            title: assessment.title,
            dueDate: assessment.dueDate,
            maxScore: assessment.maxScore,
            weight: assessment.weight,
            scores: scores.filter(score => score.assessmentId === assessment.id)
          }))
        }) : [];
        return <div className="earned-course-item" key={category.id} title={item ? `${item.recordedItems} recorded · ${item.pendingItems} pending · ${item.excusedItems} excused` : category.name}>
          <span className="earned-course-name">{pathFor(category)}</span>
          <b>Total Raw: {summary.rawEquivalentPercent === null ? "—" : summary.rawEquivalentPercent.toFixed(2) + "%"} · Equivalent: {summary.weightedEquivalent === null ? "—" : summary.weightedEquivalent.toFixed(2) + "%"}</b>
          <small>{summary.weightedEquivalent === null ? "—" : summary.weightedEquivalent.toFixed(2)} / {summary.weight.toFixed(2)}% of {category.parentId ? root.name : "course"}</small>
          {componentBreakdown.length > 0 && <div className="earned-course-components">
            <small><b>Components</b></small>
            {componentBreakdown.map((component, componentIndex) => {
              const assessment = categoryAssessments[componentIndex];
              const score = scores.find(value => value.assessmentId === assessment?.id);
              const rawScore = score?.remark === "EXCUSED" ? "EX" :
                score?.remark === "ABSENT" ? "AB" :
                score?.remark === "DID_NOT_SUBMIT" ? "DNS" :
                score?.remark === "PRESENT" ? "Present" :
                score?.remark === "LATE" ? "Late" :
                score?.points == null ? "—" : `${score.points} / ${assessment?.maxScore ?? 0}`;
              return <div className="earned-course-component" key={assessment?.id ?? componentIndex}>
                <span>{assessment?.title ?? component.title ?? "Assessment"} <small>Raw: {rawScore}{component.rawPercent === null ? "" : ` · ${component.rawPercent.toFixed(2)}%`}</small></span>
                <b>Equivalent: {component.equivalentPercent === null ? "—" : component.equivalentPercent.toFixed(2) + "%"}</b>
              </div>;
            })}
            <small>Component equivalents contribute to this category's Total Raw.</small>
          </div>}
          {item && item.pendingItems > 0 && <small className="earned-course-pending">{item.recordedItems} recorded · {item.pendingItems} pending</small>}
        </div>;
      })}
    </div>
    <small className="earned-course-footnote">Earned weight uses the category's recorded scores and grading base. Pending scores are excluded; excused scores do not count. Category contributions retain their precision; the official course total is rounded to one decimal place.</small>
  </div>;
}
