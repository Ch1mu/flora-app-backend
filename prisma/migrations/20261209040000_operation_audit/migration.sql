BEGIN;
CREATE TABLE "AuditOperation" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "tenantSlug" TEXT NOT NULL,
  "actorId" INTEGER,
  "actorName" TEXT NOT NULL,
  "actorEmail" TEXT,
  "actorRole" TEXT,
  "databaseUser" TEXT NOT NULL DEFAULT SESSION_USER,
  "source" TEXT NOT NULL DEFAULT 'API',
  "action" TEXT NOT NULL,
  "resource" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "statusCode" INTEGER,
  "method" TEXT,
  "path" TEXT,
  "sourceIp" TEXT,
  "userAgent" TEXT,
  "subject" TEXT,
  "branchId" INTEGER,
  "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "durationMs" INTEGER,
  CONSTRAINT "AuditOperation_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "AuditChange" (
  "id" BIGSERIAL NOT NULL,
  "operationId" TEXT NOT NULL,
  "resource" TEXT NOT NULL,
  "recordId" TEXT NOT NULL,
  "entityLabel" TEXT,
  "branchId" INTEGER,
  "action" TEXT NOT NULL,
  "before" JSONB,
  "after" JSONB,
  "changedFields" TEXT[] NOT NULL,
  "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AuditChange_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AuditChange_operationId_fkey" FOREIGN KEY ("operationId") REFERENCES "AuditOperation"("id") ON DELETE RESTRICT ON UPDATE RESTRICT DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX "AuditOperation_occurredAt_id_idx" ON "AuditOperation"("occurredAt", "id");
CREATE INDEX "AuditOperation_actorId_occurredAt_idx" ON "AuditOperation"("actorId", "occurredAt");
CREATE INDEX "AuditOperation_resource_action_occurredAt_idx" ON "AuditOperation"("resource", "action", "occurredAt");
CREATE INDEX "AuditOperation_branchId_occurredAt_idx" ON "AuditOperation"("branchId", "occurredAt");
CREATE INDEX "AuditChange_operationId_id_idx" ON "AuditChange"("operationId", "id");
CREATE INDEX "AuditChange_resource_recordId_idx" ON "AuditChange"("resource", "recordId");
CREATE INDEX "AuditChange_branchId_occurredAt_idx" ON "AuditChange"("branchId", "occurredAt");

-- Redact nested JSON as well as user credentials; raw request/response bodies are never stored.
CREATE FUNCTION audit_redact(value JSONB) RETURNS JSONB LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE result JSONB; entry RECORD;
BEGIN
  IF jsonb_typeof(value) = 'object' THEN
    result := '{}'::jsonb;
    FOR entry IN SELECT * FROM jsonb_each(value) LOOP
      IF lower(entry.key) !~ '(password|passwd|token|secret|authorization|cookie|api.?key|credential)' THEN
        result := result || jsonb_build_object(entry.key, audit_redact(entry.value));
      END IF;
    END LOOP;
    RETURN result;
  ELSIF jsonb_typeof(value) = 'array' THEN
    SELECT COALESCE(jsonb_agg(audit_redact(element)), '[]'::jsonb) INTO result FROM jsonb_array_elements(value) AS elements(element);
    RETURN result;
  END IF;
  RETURN value;
END;
$$;
ALTER FUNCTION audit_redact(JSONB) SET search_path FROM CURRENT;

CREATE FUNCTION audit_capture_change() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  old_row JSONB; new_row JSONB; row_data JSONB; fields TEXT[]; field TEXT;
  operation_id TEXT; record_id TEXT; branch_id INTEGER; parent_id INTEGER;
  organization TEXT; label TEXT;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_row := audit_redact(to_jsonb(OLD)); END IF;
  IF TG_OP <> 'DELETE' THEN new_row := audit_redact(to_jsonb(NEW)); END IF;
  IF TG_OP = 'UPDATE' THEN
    SELECT COALESCE(array_agg(key ORDER BY key), ARRAY[]::TEXT[]) INTO fields
    FROM (SELECT jsonb_object_keys(old_row || new_row) AS key) keys
    WHERE key <> 'updatedAt' AND (old_row -> key) IS DISTINCT FROM (new_row -> key);
    IF TG_TABLE_NAME = 'User' AND (to_jsonb(OLD) -> 'passwordHash') IS DISTINCT FROM (to_jsonb(NEW) -> 'passwordHash') THEN
      fields := array_append(fields, 'password');
    END IF;
    IF cardinality(fields) = 0 THEN RETURN NULL; END IF;
  ELSE
    SELECT COALESCE(array_agg(key ORDER BY key), ARRAY[]::TEXT[]) INTO fields
    FROM jsonb_object_keys(COALESCE(new_row, old_row)) AS key WHERE key NOT IN ('createdAt', 'updatedAt');
  END IF;
  row_data := COALESCE(new_row, old_row);
  record_id := COALESCE(row_data ->> 'id', (row_data ->> 'stockItemId') || ':' || (row_data ->> 'branchId'), (row_data ->> 'userId') || ':' || (row_data ->> 'branchId'));
  branch_id := (row_data ->> 'branchId')::INTEGER;
  IF TG_TABLE_NAME = 'Branch' THEN branch_id := (row_data ->> 'id')::INTEGER; END IF;
  IF TG_TABLE_NAME IN ('SaleItem', 'OrderItem') THEN
    parent_id := (row_data ->> CASE WHEN TG_TABLE_NAME = 'SaleItem' THEN 'saleId' ELSE 'orderId' END)::INTEGER;
    EXECUTE format('SELECT "branchId" FROM %I.%I WHERE id=$1', TG_TABLE_SCHEMA, CASE WHEN TG_TABLE_NAME = 'SaleItem' THEN 'Sale' ELSE 'Order' END) INTO branch_id USING parent_id;
  END IF;
  operation_id := NULLIF(current_setting('app.audit_operation', true), '');
  IF operation_id IS NULL THEN
    operation_id := gen_random_uuid()::text;
    SELECT slug INTO organization FROM platform."Tenant" WHERE "schema"=TG_TABLE_SCHEMA;
    EXECUTE format('INSERT INTO %I."AuditOperation" (id,"tenantSlug","actorName",source,action,resource,outcome) VALUES ($1,$2,$3,$4,$5,$6,$7)', TG_TABLE_SCHEMA)
      USING operation_id, COALESCE(organization, TG_TABLE_SCHEMA), 'Base de datos', 'DATABASE', 'DATABASE', TG_TABLE_NAME, 'SUCCESS';
    PERFORM set_config('app.audit_operation', operation_id, true);
  END IF;
  label := left(COALESCE(row_data ->> 'name', row_data ->> 'customer', row_data ->> 'description', row_data ->> 'email', record_id), 200);
  EXECUTE format('INSERT INTO %I."AuditChange" ("operationId",resource,"recordId","entityLabel","branchId",action,"before","after","changedFields") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', TG_TABLE_SCHEMA)
    USING operation_id, TG_TABLE_NAME, record_id, label, branch_id, CASE TG_OP WHEN 'INSERT' THEN 'CREATE' WHEN 'DELETE' THEN 'DELETE' ELSE 'UPDATE' END, old_row, new_row, fields;
  RETURN NULL;
END;
$$;
ALTER FUNCTION audit_capture_change() SET search_path FROM CURRENT;

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['User','UserBranch','Branch','ProductCategory','Supplier','StockItem','BranchStock','Sale','SaleItem','Order','OrderItem','Expense','CashMovement','CashClosure','TenantConfiguration'] LOOP
    EXECUTE format('CREATE TRIGGER audit_changes AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION audit_capture_change()', table_name);
  END LOOP;
END;
$$;

CREATE FUNCTION audit_reject_mutation() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'El historial de auditoría no admite modificaciones ni eliminaciones' USING ERRCODE='42501';
END;
$$;
CREATE TRIGGER audit_operation_immutable BEFORE UPDATE OR DELETE ON "AuditOperation" FOR EACH ROW EXECUTE FUNCTION audit_reject_mutation();
CREATE TRIGGER audit_change_immutable BEFORE UPDATE OR DELETE ON "AuditChange" FOR EACH ROW EXECUTE FUNCTION audit_reject_mutation();
CREATE TRIGGER audit_operation_no_truncate BEFORE TRUNCATE ON "AuditOperation" FOR EACH STATEMENT EXECUTE FUNCTION audit_reject_mutation();
CREATE TRIGGER audit_change_no_truncate BEFORE TRUNCATE ON "AuditChange" FOR EACH STATEMENT EXECUTE FUNCTION audit_reject_mutation();

COMMIT;
