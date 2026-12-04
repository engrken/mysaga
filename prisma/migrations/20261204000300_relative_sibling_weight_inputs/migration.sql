-- Restore relative input weights at every category level.
-- Each child sibling group is normalized to 100% of its immediate parent.
-- The ratios between siblings are preserved, so the effective course
-- contribution of every leaf remains unchanged from the existing allocation.
-- Top-level course weights, scores, assessment links, and conversion bases
-- are not modified.
WITH sibling_totals AS (
  SELECT
    "parentId",
    SUM(weight)::numeric AS total_weight
  FROM "GradeCategory"
  WHERE "parentId" IS NOT NULL
  GROUP BY "parentId"
)
UPDATE "GradeCategory" AS category
SET weight = (
  category.weight::numeric * 100 / sibling_totals.total_weight
)::double precision
FROM sibling_totals
WHERE category."parentId" = sibling_totals."parentId"
  AND sibling_totals.total_weight > 0
  AND category.weight IS DISTINCT FROM (
    category.weight::numeric * 100 / sibling_totals.total_weight
  )::double precision;
