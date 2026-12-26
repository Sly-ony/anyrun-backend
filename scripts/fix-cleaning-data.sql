-- Run once on your database. Check the category names first: SELECT name, "companyManaged" FROM "JobCategory";
-- Add any cleaning-related category whose name does not contain "clean".
UPDATE "JobCategory" SET "companyManaged" = true WHERE name ILIKE '%clean%';

-- Make cleaning jobs that were posted publicly private again.
UPDATE "Post" SET status = 'CLOSED'
WHERE type = 'NEED' AND status = 'OPEN'
  AND "categoryId" IN (SELECT id FROM "JobCategory" WHERE "companyManaged");

UPDATE "ErrandRequest" SET "isCleaning" = true
WHERE status = 'OPEN'
  AND lower(category) IN (SELECT lower(name) FROM "JobCategory" WHERE "companyManaged");
