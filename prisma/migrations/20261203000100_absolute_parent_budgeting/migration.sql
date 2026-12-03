-- Convert legacy relative child percentages into absolute allocations
-- within each immediate parent's budget. Process from roots downward so that
-- each descendant is scaled against its parent's newly allocated weight.
-- Root-level course weights are unchanged. conversionBase is never modified.
WITH RECURSIVE absolute_budgets AS (
  SELECT
    category.id,
    category."parentId",
    category.weight::numeric AS budget_weight,
    ARRAY[category.id]::text[] AS ancestry
  FROM "GradeCategory" AS category
  WHERE category."parentId" IS NULL

  UNION ALL

  SELECT
    child.id,
    child."parentId",
    CASE
      WHEN sibling_totals.total_weight > 0
        THEN child.weight::numeric * parent.budget_weight / sibling_totals.total_weight
      ELSE 0::numeric
    END AS budget_weight,
    parent.ancestry || child.id
  FROM "GradeCategory" AS child
  JOIN absolute_budgets AS parent
    ON child."parentId" = parent.id
  CROSS JOIN LATERAL (
    SELECT SUM(sibling.weight)::numeric AS total_weight
    FROM "GradeCategory" AS sibling
    WHERE sibling."parentId" = child."parentId"
  ) AS sibling_totals
  WHERE NOT child.id = ANY(parent.ancestry)
)
UPDATE "GradeCategory" AS category
SET weight = absolute_budgets.budget_weight::double precision
FROM absolute_budgets
WHERE category.id = absolute_budgets.id
  AND category.weight IS DISTINCT FROM absolute_budgets.budget_weight::double precision;
