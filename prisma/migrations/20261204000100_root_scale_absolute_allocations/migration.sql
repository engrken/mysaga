-- Restore the root-scale absolute allocation model.
-- The prior migration scaled every descendant to its immediate parent's
-- course-point budget. The intended model keeps the first nested level on a
-- 100-point internal scale and descendants on that same root scale:
--   Lecture 60; children 50/25/15/10; Child 1 grandchildren 20/30.
-- Reversing the previous root scaling restores those entered values while
-- preserving every leaf's effective course contribution. Root weights and
-- conversionBase values are untouched.
WITH RECURSIVE category_roots AS (
  SELECT
    category.id,
    category."parentId",
    category.weight::numeric AS root_weight,
    ARRAY[category.id]::text[] AS ancestry
  FROM "GradeCategory" AS category
  WHERE category."parentId" IS NULL

  UNION ALL

  SELECT
    child.id,
    child."parentId",
    parent.root_weight,
    parent.ancestry || child.id
  FROM "GradeCategory" AS child
  JOIN category_roots AS parent
    ON child."parentId" = parent.id
  WHERE NOT child.id = ANY(parent.ancestry)
)
UPDATE "GradeCategory" AS category
SET weight = (category.weight::numeric * 100 / category_roots.root_weight)::double precision
FROM category_roots
WHERE category.id = category_roots.id
  AND category."parentId" IS NOT NULL
  AND category_roots.root_weight > 0
  AND category.weight IS DISTINCT FROM
    (category.weight::numeric * 100 / category_roots.root_weight)::double precision;
