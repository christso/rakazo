BEGIN;

DO $lock$
BEGIN
  IF to_regclass('push_tokens') IS NOT NULL THEN
    LOCK TABLE "push_tokens" IN SHARE ROW EXCLUSIVE MODE;
  END IF;
END $lock$;

-- Match the most recent registration for each device, preferring live sessions.
LOCK TABLE "push_registrations" IN ACCESS EXCLUSIVE MODE;
WITH ranked AS (
  SELECT registration."userId", registration."sessionId",
    row_number() OVER (
      PARTITION BY registration."tokenDigest"
      ORDER BY (session.id IS NOT NULL) DESC, registration."updatedAt" DESC,
        registration."userId", registration."sessionId"
    ) AS rank
  FROM "push_registrations" AS registration
  LEFT JOIN "session" AS session
    ON session.id = registration."sessionId"
    AND session."userId" = registration."userId"
    AND session."expiresAt" > CURRENT_TIMESTAMP
)
DELETE FROM "push_registrations" AS registration USING ranked
WHERE ranked.rank > 1
  AND registration."userId" = ranked."userId"
  AND registration."sessionId" = ranked."sessionId";

CREATE UNIQUE INDEX "push_registrations_tokenDigest_key" ON "push_registrations"("tokenDigest");
DROP INDEX "push_registrations_tokenDigest_idx";

-- Keep older API deployments that still write push_tokens compatible during transition.
DO $mirror$
BEGIN
  IF to_regclass('push_tokens') IS NOT NULL THEN
    CREATE OR REPLACE FUNCTION push_tokens_mirror() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN
        -- Deferred until commit: an old API's token handover must not revoke a saved account.
        IF NOT EXISTS (SELECT 1 FROM "push_tokens" WHERE "tokenDigest" = OLD."tokenDigest") THEN
          DELETE FROM "push_registrations" WHERE "userId" = OLD."userId"
            AND "sessionId" = OLD."sessionId" AND "tokenDigest" = OLD."tokenDigest";
        END IF;
        RETURN OLD;
      END IF;
      IF TG_OP = 'UPDATE' AND OLD."tokenDigest" = NEW."tokenDigest"
          AND OLD."ciphertext" = NEW."ciphertext" THEN
        -- Retarget only the old login. An already-registered replacement login wins.
        UPDATE "push_registrations" r SET "sessionId" = NEW."sessionId",
          "presentation" = NEW."presentation", "updatedAt" = NEW."updatedAt"
          WHERE r."userId" = OLD."userId" AND r."sessionId" = OLD."sessionId"
            AND r."tokenDigest" = OLD."tokenDigest"
            AND (OLD."sessionId" = NEW."sessionId" OR NOT EXISTS (
              SELECT 1 FROM "push_registrations" n
                WHERE n."userId" = NEW."userId" AND n."sessionId" = NEW."sessionId"));
        IF OLD."sessionId" <> NEW."sessionId" THEN
          DELETE FROM "push_registrations" WHERE "userId" = OLD."userId"
            AND "sessionId" = OLD."sessionId" AND "tokenDigest" = OLD."tokenDigest";
        END IF;
        RETURN NEW;
      END IF;
      DELETE FROM "push_registrations" WHERE "tokenDigest" = NEW."tokenDigest"
        AND ("userId", "sessionId") <> (NEW."userId", NEW."sessionId");
      INSERT INTO "push_registrations" ("userId", "sessionId", "ciphertext", "tokenDigest", "presentation", "updatedAt")
        VALUES (NEW."userId", NEW."sessionId", NEW."ciphertext", NEW."tokenDigest", NEW."presentation", NEW."updatedAt")
        ON CONFLICT ("userId", "sessionId") DO UPDATE
          SET "ciphertext" = EXCLUDED."ciphertext", "tokenDigest" = EXCLUDED."tokenDigest",
            "presentation" = EXCLUDED."presentation", "updatedAt" = EXCLUDED."updatedAt";
      RETURN NEW;
    END $$;
  END IF;
END $mirror$;

COMMIT;
