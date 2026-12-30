CREATE TABLE "ApiRateLimit" (
    "key" TEXT NOT NULL,
    "totalHits" INTEGER NOT NULL,
    "resetTime" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ApiRateLimit_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "ApiRateLimit_resetTime_idx" ON "ApiRateLimit"("resetTime");
ALTER TABLE "ApiRateLimit" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "ApiRateLimit" FROM PUBLIC;

DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM %I', current_schema(), 'ApiRateLimit', role_name);
    END IF;
  END LOOP;
END $$;
