-- Run once after deploying the new deriveRoles (existing accounts keep their old roles otherwise).
-- Every account can now provide work: add RUNNER.
UPDATE "AccountProfile"
SET roles = array_append(roles, 'RUNNER'::"AccountType")
WHERE NOT (roles @> ARRAY['RUNNER']::"AccountType"[]);

-- And every account can hire: add the matching customer role.
UPDATE "AccountProfile"
SET roles = array_append(roles, 'INDIVIDUAL_CUSTOMER'::"AccountType")
WHERE "accountKind" = 'INDIVIDUAL'
  AND NOT (roles @> ARRAY['INDIVIDUAL_CUSTOMER']::"AccountType"[]);

UPDATE "AccountProfile"
SET roles = array_append(roles, 'BUSINESS_BUYER'::"AccountType")
WHERE "accountKind" = 'BUSINESS'
  AND NOT (roles @> ARRAY['BUSINESS_BUYER']::"AccountType"[]);
