BEGIN;
CREATE FUNCTION audit_require_delete() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Usá DELETE para conservar la auditoría de los recursos' USING ERRCODE='42501';
END;
$$;
DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['User','UserBranch','Branch','ProductCategory','Supplier','StockItem','BranchStock','Sale','SaleItem','Order','OrderItem','Expense','CashMovement','CashClosure','TenantConfiguration'] LOOP
    EXECUTE format('CREATE TRIGGER audit_require_delete BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION audit_require_delete()', table_name);
  END LOOP;
END;
$$;
COMMIT;
