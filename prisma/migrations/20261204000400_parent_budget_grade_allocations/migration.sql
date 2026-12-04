-- Convert the relative descendant weights introduced in 20261204000300
-- into explicit percentage-point allocations of each immediate parent.
--
-- Root sibling groups remain course allocations (sum 100).
-- Direct children of roots remain allocations within a 100-point root score.
-- At depth 2 and below, scale each child's previous relative ratio by the
-- parent's already-converted allocation. This preserves every leaf's
-- effective course contribution without touching scores, assessment weights,
-- conversion bases, grade bands, or submitted/finalized grade overrides.
WITH RECURSIVE parent_budget_weights AS (
  SELECT
    category.id,
    category."parentId",
    category.weight::numeric AS new_weight
  FROM "GradeCategory" AS category
  WHERE category."parentId" IS NULL

  UNION ALL

  SELECT
    child.id,
    child."parentId",
    CASE
      WHEN parent."parentId" IS NULL THEN child.weight::numeric
      ELSE child.weight::numeric * parent_budget_weights.new_weight / 100
    END AS new_weight
  FROM "GradeCategory" AS child
  JOIN parent_budget_weights ON child."parentId" = parent_budget_weights.id
  JOIN "GradeCategory" AS parent ON parent.id = parent_budget_weights.id
)
UPDATE "GradeCategory" AS category
SET weight = parent_budget_weights.new_weight::double precision
FROM parent_budget_weights
WHERE category.id = parent_budget_weights.id
  AND category.weight IS DISTINCT FROM parent_budget_weights.new_weight::double precision;
