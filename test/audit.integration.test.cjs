const { developFixture } = require("./develop-fixture.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@prisma/client");
const { PrismaClient: Catalog } = require("../generated/catalog");

test(
  "auditoría persistente, atómica, privada y aislada por organización",
  { timeout: 240000 },
  async (t) => {
    const url = new URL(process.env.DATABASE_URL);
    assert.equal(url.pathname, "/app_develop");
    assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
    const fixture = await developFixture();
    const catalog = new Catalog({
      datasources: { db: { url: process.env.CATALOG_DATABASE_URL } },
    });
    const tenant = await catalog.tenant.findUniqueOrThrow({
      where: { slug: fixture.slug("demo") },
    });
    url.searchParams.set("schema", tenant.schema);
    const db = new PrismaClient({
      datasources: { db: { url: url.toString() } },
    });
    const server = spawn(process.execPath, ["dist-develop/main.js"], {
      env: { ...process.env, PORT: "3102", NODE_ENV: "test" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    server.stdout.on("data", (d) => (output += d));
    server.stderr.on("data", (d) => (output += d));
    const prefix = "Auditoría " + randomUUID();
    const email = "audit-" + randomUUID() + "@demo.local";
    const saleIds = [];
    t.after(async () => {
      try {
        await db.$transaction(async (tx) => {
          if (saleIds.length) {
            await tx.cashMovement.deleteMany({
              where: { saleId: { in: saleIds } },
            });
            await tx.sale.deleteMany({ where: { id: { in: saleIds } } });
          }
          await tx.stockItem.deleteMany({
            where: { name: { startsWith: prefix } },
          });
          await tx.productCategory.deleteMany({
            where: { name: { startsWith: prefix } },
          });
          await tx.user.deleteMany({ where: { email } });
        });
      } finally {
        server.kill();
        await db.$disconnect();
        await catalog.$disconnect();
        await fixture.dispose();
      }
    });
    const base = "http://127.0.0.1:3102/api";
    let ready = false;
    for (let i = 0; i < 300; i++) {
      try {
        if ((await fetch(base + "/health")).ok) {
          ready = true;
          break;
        }
      } catch {}
      if (server.exitCode !== null) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready, "La API no inició: " + output);
    async function api(slug, token, route, method = "GET", body) {
      const response = await fetch(base + route, {
        method,
        headers: {
          "X-Tenant-Slug": fixture.slug(slug),
          ...(token ? { Authorization: "Bearer " + token } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await response.json();
      return {
        status: response.status,
        data,
        auditId: response.headers.get("x-audit-id"),
      };
    }
    async function login(
      slug,
      role = "admin",
      password = process.env.DEVELOP_SEED_PASSWORD,
      loginEmail = role + "@" + fixture.slug(slug) + ".local",
    ) {
      const result = await api(slug, null, "/auth/login", "POST", {
        email: loginEmail,
        password,
      });
      assert.equal(result.status, 201, "Falló el login de prueba");
      return result;
    }
    const admin = await login("demo"),
      other = await login("otro"),
      basic = await login("base"),
      user = await login("demo", "usuario");
    const token = admin.data.accessToken;
    const branches = (await api("demo", token, "/branches")).data;
    const stock = (
      await api("demo", token, "/stock?branchId=" + branches[0].id)
    ).data.data[0];
    const detail = async (id) => {
      const response = await api("demo", token, "/audit/" + id);
      assert.equal(response.status, 200, JSON.stringify(response.data));
      return response.data;
    };
    let categoryId, createdAuditId, deletedAuditId;
    await t.test(
      "creación, modificación y eliminación conservan actor y valores",
      async () => {
        const created = await api("demo", token, "/categories", "POST", {
          name: prefix,
        });
        assert.equal(created.status, 201, JSON.stringify(created.data));
        categoryId = created.data.id;
        createdAuditId = created.auditId;
        const creation = await detail(created.auditId);
        assert.equal(creation.operation.actorId, admin.data.user.id);
        assert.equal(creation.operation.actorEmail, admin.data.user.email);
        assert.equal(creation.operation.tenantSlug, fixture.slug("demo"));
        assert.equal(creation.operation.action, "CREATE");
        assert.equal(creation.operation.outcome, "SUCCESS");
        assert.equal(creation.changes.data[0].before, null);
        assert.equal(creation.changes.data[0].after.name, prefix);
        const updated = await api(
          "demo",
          token,
          "/categories/" + categoryId,
          "PATCH",
          { name: prefix + " editada" },
        );
        assert.equal(updated.status, 200, JSON.stringify(updated.data));
        const modification = await detail(updated.auditId);
        assert.equal(modification.changes.data[0].before.name, prefix);
        assert.equal(
          modification.changes.data[0].after.name,
          prefix + " editada",
        );
        assert.deepEqual(modification.changes.data[0].changedFields, ["name"]);
        const removed = await api(
          "demo",
          token,
          "/categories/" + categoryId,
          "DELETE",
        );
        assert.equal(removed.status, 200, JSON.stringify(removed.data));
        deletedAuditId = removed.auditId;
        const deletion = await detail(removed.auditId);
        assert.equal(deletion.changes.data[0].before.name, prefix + " editada");
        assert.equal(deletion.changes.data[0].after, null);
        assert.equal(deletion.changes.data[0].action, "DELETE");
        assert.equal(
          await db.productCategory.findUnique({ where: { id: categoryId } }),
          null,
        );
      },
    );
    await t.test(
      "una venta agrupa recursos asociados y conserva la sucursal",
      async () => {
        const sale = await api("demo", token, "/sales", "POST", {
          branchId: branches[0].id,
          customer: prefix,
          amount: 100,
          paymentMethod: "Efectivo",
          discountPercentage: 0,
          items: [{ stockItemId: stock.id, units: 1, unitPrice: 100 }],
        });
        assert.equal(sale.status, 201, JSON.stringify(sale.data));
        saleIds.push(sale.data.id);
        const audit = await detail(sale.auditId);
        const resources = audit.changes.data.map((change) => change.resource);
        for (const resource of ["Sale", "SaleItem", "CashMovement"])
          assert.ok(resources.includes(resource), resource);
        assert.ok(
          audit.changes.data.every(
            (change) => change.branchId === branches[0].id,
          ),
        );
        assert.equal(audit.operation.actorId, admin.data.user.id);
        const scoped = await api(
          "demo",
          token,
          "/audit?branchId=" +
            branches[0].id +
            "&search=" +
            encodeURIComponent(prefix),
        );
        assert.ok(scoped.data.data.some((row) => row.id === sale.auditId));
      },
    );
    await t.test(
      "redacta secretos anidados y registra cambios de contraseña sin exponerlos",
      async () => {
        const password = "Audit!" + randomUUID(),
          nextPassword = "Audit!" + randomUUID();
        const created = await api(
          "demo",
          token,
          "/administration/users",
          "POST",
          {
            name: prefix,
            email,
            password,
            role: "USUARIO",
            isActive: true,
            branchIds: [branches[0].id],
          },
        );
        assert.equal(created.status, 201, JSON.stringify(created.data));
        const userId = created.data.id;
        const saved = await api(
          "demo",
          token,
          "/administration/users/" + userId,
          "PUT",
          {
            name: prefix,
            email,
            password: nextPassword,
            role: "USUARIO",
            isActive: true,
            branchIds: [branches[0].id],
          },
        );
        assert.equal(saved.status, 200, JSON.stringify(saved.data));
        const change = await detail(saved.auditId);
        const json = JSON.stringify(change);
        assert.ok(
          change.changes.data
            .find((item) => item.resource === "User")
            .changedFields.includes("password"),
        );
        for (const secret of [password, nextPassword, "passwordHash", "$2b$"])
          assert.ok(!json.includes(secret));
        const access = await login("demo", "usuario", nextPassword, email);
        const loginAudit = await detail(access.auditId);
        assert.equal(loginAudit.operation.actorId, userId);
        assert.ok(
          !JSON.stringify(loginAudit).includes(access.data.accessToken),
        );
        const renamed = await api(
          "demo",
          token,
          "/administration/users/" + userId,
          "PUT",
          {
            name: prefix + " renombrada",
            email,
            role: "USUARIO",
            isActive: true,
            branchIds: [branches[0].id],
          },
        );
        assert.equal(renamed.status, 200);
        await db.user.delete({ where: { id: userId } });
        assert.equal(
          (await detail(access.auditId)).operation.actorName,
          prefix,
        );
        const redacted =
          await db.$queryRaw`SELECT audit_redact(${JSON.stringify({ safe: 1, password: "never", nested: { apiKey: "secret", keep: "yes" }, items: [{ accessToken: "secret", name: "visible" }] })}::jsonb) AS value`;
        assert.deepEqual(redacted[0].value, {
          safe: 1,
          nested: { keep: "yes" },
          items: [{ name: "visible" }],
        });
      },
    );
    await t.test(
      "registra rechazos de permisos y login sin guardar credenciales",
      async () => {
        const denied = await api("demo", user.data.accessToken, "/audit");
        assert.equal(denied.status, 403);
        const audit = await detail(denied.auditId);
        assert.equal(audit.operation.outcome, "FAILURE");
        assert.equal(audit.operation.actorId, user.data.user.id);
        assert.equal(audit.operation.statusCode, 403);
        assert.equal(audit.changes.meta.total, 0);
        const failures = await api("demo", token, "/audit?outcome=FAILURE");
        assert.ok(failures.data.data.some((row) => row.id === denied.auditId));
        const bad = await api("demo", null, "/auth/login", "POST", {
          email: admin.data.user.email,
          password: "NoGuardar!" + prefix,
        });
        assert.equal(bad.status, 401);
        const failed = await detail(bad.auditId);
        assert.equal(failed.operation.action, "LOGIN");
        assert.equal(failed.operation.actorId, null);
        assert.equal(failed.operation.subject, admin.data.user.email);
        assert.ok(!JSON.stringify(failed).includes("NoGuardar!"));
        const invalid = await api("demo", token, "/categories", "POST", {});
        assert.equal(invalid.status, 400);
        assert.equal((await detail(invalid.auditId)).changes.meta.total, 0);
      },
    );
    await t.test(
      "aislamiento entre clientes, acceso ADMIN en BASE y consultas sin recursión",
      async () => {
        assert.equal(
          (
            await api(
              "otro",
              other.data.accessToken,
              "/audit/" + createdAuditId,
            )
          ).status,
          404,
        );
        assert.equal(
          (await api("base", basic.data.accessToken, "/audit")).status,
          200,
        );
        const before = await db.auditOperation.count();
        await detail(deletedAuditId);
        await api("demo", token, "/audit");
        assert.equal(await db.auditOperation.count(), before);
        const read = await api("demo", token, "/categories");
        assert.equal(read.status, 200);
        assert.equal((await detail(read.auditId)).operation.action, "READ");
        const page1 = await api(
          "demo",
          token,
          "/audit?limit=1&resource=categories&search=" +
            encodeURIComponent(prefix),
        );
        const page2 = await api(
          "demo",
          token,
          "/audit?limit=1&page=2&resource=categories&search=" +
            encodeURIComponent(prefix),
        );
        assert.ok(page1.data.meta.total >= 3);
        assert.notEqual(page1.data.data[0].id, page2.data.data[0].id);
        assert.ok(
          (
            await api(
              "otro",
              other.data.accessToken,
              "/audit?search=" + encodeURIComponent(prefix),
            )
          ).data.data.every((row) => row.tenantSlug === fixture.slug("otro")),
        );
      },
    );
    await t.test(
      "el registro es inmutable y un cambio sin auditoría válida revierte",
      async () => {
        const operation = await db.auditOperation.findUniqueOrThrow({
          where: { id: createdAuditId },
        });
        const change = await db.auditChange.findFirstOrThrow({
          where: { operationId: createdAuditId },
        });
        await assert.rejects(
          db.auditOperation.update({
            where: { id: operation.id },
            data: { actorName: "Falsificado" },
          }),
        );
        await assert.rejects(
          db.auditOperation.delete({ where: { id: operation.id } }),
        );
        await assert.rejects(
          db.auditChange.delete({ where: { id: change.id } }),
        );
        assert.equal(
          (
            await db.auditOperation.findUniqueOrThrow({
              where: { id: operation.id },
            })
          ).actorName,
          operation.actorName,
        );
        const missing = randomUUID(),
          name = prefix + " rollback";
        await assert.rejects(
          db.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT set_config('app.audit_operation',${missing},true)`;
            await tx.productCategory.create({ data: { name } });
          }),
        );
        assert.equal(await db.productCategory.count({ where: { name } }), 0);
        assert.equal(
          await db.auditChange.count({ where: { operationId: missing } }),
          0,
        );
      },
    );
    await t.test(
      "las importaciones agrupan más de cien altas y el detalle se pagina",
      async () => {
        const ExcelJS = require("exceljs");
        const workbook = new ExcelJS.Workbook();
        const sheet = workbook.addWorksheet("Productos");
        sheet.addRow(["NOM_FAM", "DESCRIP", "PRECIO"]);
        for (let index = 0; index < 105; index++)
          sheet.addRow([
            prefix + " categoría",
            prefix + " producto " + index,
            10,
          ]);
        const form = new FormData();
        form.append(
          "file",
          new Blob([await workbook.xlsx.writeBuffer()], {
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          }),
          "auditoria.xlsx",
        );
        const response = await fetch(base + "/stock/import-excel", {
          method: "POST",
          headers: {
            "X-Tenant-Slug": fixture.slug("demo"),
            Authorization: "Bearer " + token,
          },
          body: form,
        });
        const data = await response.json();
        assert.equal(response.status, 201, JSON.stringify(data));
        assert.equal(data.created, 105);
        const operation = await detail(response.headers.get("x-audit-id"));
        assert.equal(operation.operation.action, "IMPORT");
        assert.equal(operation.operation.actorId, admin.data.user.id);
        assert.equal(operation.changes.meta.total, 106);
        const last = (
          await api(
            "demo",
            token,
            "/audit/" + operation.operation.id + "?page=6&limit=20",
          )
        ).data;
        assert.equal(last.changes.data.length, 6);
        assert.equal(last.changes.meta.page, 6);
      },
    );
    await t.test(
      "el cierre voluntario de sesión identifica al usuario",
      async () => {
        const result = await api(
          "demo",
          user.data.accessToken,
          "/auth/logout",
          "POST",
          {},
        );
        assert.equal(result.status, 201);
        const logout = await detail(result.auditId);
        assert.equal(logout.operation.action, "LOGOUT");
        assert.equal(logout.operation.actorId, user.data.user.id);
        assert.equal(logout.operation.outcome, "SUCCESS");
      },
    );
    await t.test(
      "TRUNCATE se rechaza para evitar eliminaciones sin historial",
      async () => {
        let blocked = false;
        try {
          await db.$transaction(async (tx) => {
            await tx.$executeRawUnsafe(
              'TRUNCATE TABLE "ProductCategory" CASCADE',
            );
            throw Error("rollback de seguridad");
          });
        } catch (error) {
          blocked = error.meta?.code === "42501";
        }
        assert.ok(blocked);
      },
    );
    await t.test(
      "captura modificaciones directas a la base con el usuario de conexión",
      async () => {
        const row = await db.productCategory.create({
          data: { name: prefix + " SQL" },
        });
        await db.$executeRaw`UPDATE "ProductCategory" SET name=${prefix + " SQL editada"} WHERE id=${row.id}`;
        const changes = await db.auditChange.findMany({
          where: { resource: "ProductCategory", recordId: String(row.id) },
          include: { operation: true },
          orderBy: { id: "desc" },
        });
        assert.equal(changes[0].action, "UPDATE");
        assert.equal(changes[0].operation.source, "DATABASE");
        assert.equal(changes[0].operation.actorId, null);
        assert.ok(changes[0].operation.databaseUser);
        assert.equal(changes[0].before.name, prefix + " SQL");
        assert.equal(changes[0].after.name, prefix + " SQL editada");
        const filtered = await api(
          "demo",
          token,
          "/audit?resource=categories&search=" +
            encodeURIComponent(prefix + " SQL editada"),
        );
        assert.ok(
          filtered.data.data.some((row) => row.id === changes[0].operationId),
        );
        const installed =
          await db.$queryRaw`SELECT COUNT(*)::int AS count FROM pg_trigger WHERE tgname='audit_changes' AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace=current_schema()::regnamespace)`;
        assert.equal(installed[0].count, 15);
      },
    );
  },
);
