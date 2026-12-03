-- Convert descendants from the legacy 100-point root scale to absolute
-- allocations within each immediate parent's configured weight.
--
-- For each old root category, every descendant is multiplied by root.weight/100.
-- This preserves each leaf's effective course contribution:
--   old: root.weight * leaf.weight / 100
--   new: leaf.weight * root.weight / 100
-- Root weights, conversionBase values, assessment links, and scores are untouched.
-- The update is intentionally applied to the full descendant tree so every
-- sibling group remains internally proportional at every depth.
WITH RECURSIVE category_descendants AS (
  SELECT
    child.id,
    child."parentId",
    root.weight::numeric AS root_weight,
    ARRAY[root.id, child.id]::text[] AS ancestry
  FROM "GradeCategory" AS root
  JOIN "GradeCategory" AS child
    ON child."parentId" = root.id
  WHERE root."parentId" IS NULL

  UNION ALL

  SELECT
    child.id,
    child."parentId",
    parent.root_weight,
    parent.ancestry || child.id
  FROM "GradeCategory" AS child
  JOIN category_descendants AS parent
    ON child."parentId" = parent.id
  WHERE NOT child.id = ANY(parent.ancestry)
)
UPDATE "GradeCategory" AS category
SET weight = (category.weight::numeric * category_descendants.root_weight / 100)::double precision
FROM category_descendants
WHERE category.id = category_descendants.id
  AND category_descendants.root_weight > 0
  AND category.weight IS DISTINCT FROM
    (category.weight::numeric * category_descendants.root_weight / 100)::double precision;
