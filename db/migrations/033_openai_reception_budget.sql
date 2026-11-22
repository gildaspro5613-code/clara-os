-- Reconstructed from the archived reception gate, not recovered from aee547c.
-- Additive, one-time migration. DOES NOT initialize a spend authorization.
-- Deliberately no IF NOT EXISTS, reset, refund, role grant, or business mutation.
BEGIN;

CREATE TABLE clara_openai_reception_budget (
 run_id TEXT PRIMARY KEY CHECK (run_id ~ '^[A-Za-z0-9_-]{1,80}$'),
 authorization_ref TEXT NOT NULL UNIQUE CHECK (length(authorization_ref)>0),
 policy_text TEXT NOT NULL,
 policy_digest TEXT NOT NULL CHECK (policy_digest ~ '^[a-f0-9]{64}$'),
 ledger_text TEXT NOT NULL,
 ledger_checksum TEXT NOT NULL CHECK (ledger_checksum ~ '^[a-f0-9]{64}$'),
 reserved_micro_usd BIGINT NOT NULL DEFAULT 0 CHECK (reserved_micro_usd BETWEEN 0 AND 3000000),
 live_reserved_micro_usd BIGINT NOT NULL DEFAULT 0 CHECK (live_reserved_micro_usd BETWEEN 0 AND 2100000),
 os_reserved_micro_usd BIGINT NOT NULL DEFAULT 0 CHECK (os_reserved_micro_usd BETWEEN 0 AND 900000),
 version BIGINT NOT NULL DEFAULT 0 CHECK (version>=0),
 lock_owner UUID,
 created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 CHECK (reserved_micro_usd=live_reserved_micro_usd+os_reserved_micro_usd)
);

CREATE FUNCTION clara_openai_reception_budget_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE p JSONB; d JSONB; previous JSONB; e JSONB; old_e JSONB; new_e JSONB;
        i INTEGER; total_ BIGINT; live_ BIGINT; os_ BIGINT;
BEGIN
 -- An acknowledged reservation must survive a process/instance interruption.
 PERFORM set_config('synchronous_commit','on',true);
 IF TG_OP IN ('DELETE','TRUNCATE') THEN
  RAISE EXCEPTION 'RECEPTION_BUDGET_RESET_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 p:=NEW.policy_text::jsonb; d:=NEW.ledger_text::jsonb;
 IF encode(sha256(convert_to(NEW.policy_text,'UTF8')),'hex')<>NEW.policy_digest
    OR encode(sha256(convert_to(NEW.ledger_text,'UTF8')),'hex')<>NEW.ledger_checksum THEN
  RAISE EXCEPTION 'RECEPTION_BUDGET_CHECKSUM';
 END IF;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(d) IS DISTINCT FROM 'object'
    OR p-ARRAY['runId','scopeDigest','messageDigests','authorized','authorizationRef','tariffVerified','tariffEvidenceDigest',
               'expiresAt','model','inputMicroUsd','outputMicroUsd','countMicroUsd','markupBps','maxInputTokens','ceilingMicroUsd','os']<>'{}'::jsonb
    OR d-ARRAY['runId','policyDigest','reservedMicroUsd','entries','closed']<>'{}'::jsonb
    OR p->>'runId' IS DISTINCT FROM NEW.run_id OR p->>'authorizationRef' IS DISTINCT FROM NEW.authorization_ref
    OR d->>'runId' IS DISTINCT FROM NEW.run_id OR d->>'policyDigest' IS DISTINCT FROM NEW.policy_digest
    OR jsonb_typeof(d->'entries') IS DISTINCT FROM 'array'
    OR jsonb_array_length(d->'entries')>18
    OR NOT (d ? 'closed') OR d->'closed' NOT IN ('null'::jsonb,'"UNCERTAIN_ATTEMPT"'::jsonb) THEN
  RAISE EXCEPTION 'RECEPTION_BUDGET_INVALID_STATE';
 END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.version<>0 OR NEW.lock_owner IS NOT NULL OR NEW.reserved_micro_usd<>0
     OR d->'entries'<>'[]'::jsonb OR d->'closed'<>'null'::jsonb THEN
   RAISE EXCEPTION 'RECEPTION_BUDGET_INITIAL_STATE';
  END IF;
 ELSE
  previous:=OLD.ledger_text::jsonb;
  IF NEW.run_id IS DISTINCT FROM OLD.run_id OR NEW.authorization_ref IS DISTINCT FROM OLD.authorization_ref
     OR NEW.policy_text IS DISTINCT FROM OLD.policy_text OR NEW.policy_digest IS DISTINCT FROM OLD.policy_digest
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.version<>OLD.version+1
     OR NEW.reserved_micro_usd<OLD.reserved_micro_usd
     OR NEW.live_reserved_micro_usd<OLD.live_reserved_micro_usd OR NEW.os_reserved_micro_usd<OLD.os_reserved_micro_usd
     OR jsonb_array_length(d->'entries')<jsonb_array_length(previous->'entries')
     OR (previous->'closed'<>'null'::jsonb AND d->'closed' IS DISTINCT FROM previous->'closed') THEN
   RAISE EXCEPTION 'RECEPTION_BUDGET_RESET_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF OLD.lock_owner IS NULL THEN
   IF NEW.lock_owner IS NULL OR NEW.ledger_text IS DISTINCT FROM OLD.ledger_text
      OR previous->'closed'<>'null'::jsonb
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(previous->'entries') x WHERE x->>'state' IS DISTINCT FROM 'completed') THEN
    RAISE EXCEPTION 'RECEPTION_BUDGET_CLAIM_REFUSED';
   END IF;
  ELSIF NEW.lock_owner IS NULL THEN
   IF NEW.ledger_text IS DISTINCT FROM OLD.ledger_text OR
      (d->'closed'='null'::jsonb AND EXISTS(SELECT 1 FROM jsonb_array_elements(d->'entries') x WHERE x->>'state' IS DISTINCT FROM 'completed')) THEN
    RAISE EXCEPTION 'RECEPTION_BUDGET_UNCERTAIN_OWNER';
   END IF;
  ELSIF NEW.lock_owner<>OLD.lock_owner THEN
   RAISE EXCEPTION 'RECEPTION_BUDGET_OWNER_CHANGED';
  END IF;
  IF jsonb_array_length(previous->'entries')>0 THEN
   FOR i IN 0..jsonb_array_length(previous->'entries')-1 LOOP
    old_e:=previous->'entries'->i; new_e:=d->'entries'->i;
    IF old_e-ARRAY['state','countedInput','reportedInput','reportedOutput'] IS DISTINCT FROM
       new_e-ARRAY['state','countedInput','reportedInput','reportedOutput']
       OR (old_e ? 'countedInput' AND old_e->'countedInput' IS DISTINCT FROM new_e->'countedInput')
       OR (old_e ? 'reportedInput' AND old_e->'reportedInput' IS DISTINCT FROM new_e->'reportedInput')
       OR (old_e ? 'reportedOutput' AND old_e->'reportedOutput' IS DISTINCT FROM new_e->'reportedOutput')
       OR (old_e->>'state'='reserved' AND new_e->>'state' NOT IN ('reserved','completed','uncertain'))
       OR (old_e->>'state'='completed' AND new_e->>'state' NOT IN ('completed','uncertain'))
       OR (old_e->>'state'='uncertain' AND new_e->>'state'<>'uncertain') THEN
     RAISE EXCEPTION 'RECEPTION_BUDGET_RECEIPT_CHANGED';
    END IF;
   END LOOP;
  END IF;
 END IF;

 FOR e IN SELECT value FROM jsonb_array_elements(d->'entries') LOOP
  IF jsonb_typeof(e) IS DISTINCT FROM 'object'
     OR e-ARRAY['job','message','phase','bodyDigest','channel','maxOutput','reservedMicroUsd','state','countedInput','reportedInput','reportedOutput']<>'{}'::jsonb
     OR COALESCE(e->>'job','') !~ '^[a-f0-9]{64}$' OR COALESCE(e->>'message','') !~ '^[a-f0-9]{64}$'
     OR COALESCE(e->>'bodyDigest','') !~ '^[a-f0-9]{64}$'
     OR COALESCE(e->>'channel','') NOT IN ('live','os') OR COALESCE(e->>'phase','') NOT IN ('reasoning','composition')
     OR COALESCE(e->>'state','') NOT IN ('counting','reserved','completed','uncertain')
     OR COALESCE(e->>'maxOutput','') !~ '^[1-9][0-9]*$' OR COALESCE(e->>'reservedMicroUsd','') !~ '^[0-9]+$' THEN
   RAISE EXCEPTION 'RECEPTION_BUDGET_INVALID_ENTRY';
  END IF;
  IF (e->>'maxOutput')::bigint>(CASE WHEN e->>'phase'='reasoning' THEN 1200 WHEN e->>'channel'='os' THEN 3200 ELSE 5200 END)
     OR (e->>'reservedMicroUsd')::bigint<>ceil((12000*5+(e->>'maxOutput')::bigint*30)*11000::numeric/10000)::bigint
     OR NOT (CASE WHEN e->>'channel'='live' THEN p->'messageDigests' ELSE p#>'{os,messageDigests}' END ? (e->>'message')) THEN
   RAISE EXCEPTION 'RECEPTION_BUDGET_ENTRY_POLICY';
  END IF;
  IF e->>'state'='completed' AND
     (COALESCE(e->>'countedInput','') !~ '^[0-9]+$' OR COALESCE(e->>'reportedInput','') !~ '^[0-9]+$'
      OR COALESCE(e->>'reportedOutput','') !~ '^[0-9]+$'
      OR (e->>'countedInput')::bigint>12000 OR (e->>'reportedInput')::bigint>12000
      OR (e->>'reportedOutput')::bigint>(e->>'maxOutput')::bigint) THEN
   RAISE EXCEPTION 'RECEPTION_BUDGET_INVALID_RECEIPT';
  END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(d->'entries') x GROUP BY x->>'channel',x->>'message',x->>'phase' HAVING count(*)>1)
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(d->'entries') x GROUP BY x->>'channel',x->>'message' HAVING count(DISTINCT x->>'job')>1)
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(d->'entries') x GROUP BY x->>'channel',x->>'phase'
              HAVING count(*)>CASE WHEN x->>'channel'='live' THEN 6 ELSE 3 END) THEN
  RAISE EXCEPTION 'RECEPTION_BUDGET_REPLAY';
 END IF;
 SELECT COALESCE(sum((x->>'reservedMicroUsd')::bigint),0),
        COALESCE(sum((x->>'reservedMicroUsd')::bigint) FILTER (WHERE x->>'channel'='live'),0),
        COALESCE(sum((x->>'reservedMicroUsd')::bigint) FILTER (WHERE x->>'channel'='os'),0)
 INTO total_,live_,os_ FROM jsonb_array_elements(d->'entries') x;
 IF total_<>NEW.reserved_micro_usd OR live_<>NEW.live_reserved_micro_usd OR os_<>NEW.os_reserved_micro_usd
    OR COALESCE(d->>'reservedMicroUsd','') !~ '^[0-9]+$' OR (d->>'reservedMicroUsd')::bigint<>total_ THEN
  RAISE EXCEPTION 'RECEPTION_BUDGET_TOTAL_MISMATCH';
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER clara_openai_reception_budget_validate
 BEFORE INSERT OR UPDATE OR DELETE ON clara_openai_reception_budget
 FOR EACH ROW EXECUTE FUNCTION clara_openai_reception_budget_guard();
CREATE TRIGGER clara_openai_reception_budget_no_truncate
 BEFORE TRUNCATE ON clara_openai_reception_budget
 FOR EACH STATEMENT EXECUTE FUNCTION clara_openai_reception_budget_guard();
COMMIT;
