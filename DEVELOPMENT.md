# Develop multitenant

La nueva aplicación vive en develop. Flora sigue exclusivamente en release/release-flora. No aplicar estas migraciones ni usar las credenciales de Flora.

## Ambiente local

Requisitos: Node.js 22, Docker Desktop y npm ci.

```sh
npm run develop:prepare
npm run start:dev
```

API: http://localhost:3100/api. PostgreSQL: localhost:5544, base nueva app_develop. El frontend se inicia con npm start desde su repositorio, en http://localhost:4200.

La preparación genera credenciales aleatorias en .env.develop (ignorado por Git), aplica migraciones solo a app_develop y crea datos sintéticos. Es idempotente y conserva usuarios, contraseñas, configuración y planes existentes.

Organizaciones de prueba: demo y otro tienen COMPLETO; base tiene BASE. Emails: admin@demo.local, usuario@demo.local y gestor@demo.local (reemplazar demo por el cliente). La contraseña está en DEVELOP_SEED_PASSWORD dentro de .env.develop. No subir ese archivo.

## Arquitectura y permisos

Una base dedicada contiene el catálogo en el esquema platform y un esquema por organización con usuarios, sucursales, catálogo y operaciones. X-Tenant-Slug resuelve la organización desde el catálogo; el navegador no puede elegir un nombre de esquema. Cada JWT está vinculado al ID de su organización.

El acceso efectivo combina rol, sucursales asignadas y módulos contratados. Se aplica en la API, incluyendo IDs, agregados y transacciones, además de menús y botones.

| Rol     | Operaciones                                                                                                 |
| ------- | ----------------------------------------------------------------------------------------------------------- |
| ADMIN   | Todas las operaciones y administración dentro de los módulos de su plan; todas las sucursales de su cliente |
| USUARIO | Consultar, crear y editar ventas; no eliminarlas. Consultar productos y categorías necesarios para vender   |
| GESTOR  | Consultar reportes y caja; registrar cierres, sin editarlos ni eliminarlos                                  |

USUARIO y GESTOR requieren sucursales asignadas. No se permite desactivar o degradar al último ADMIN activo. Cambiar estado, rol o plan afecta la siguiente solicitud, sin renovar el token.

Los productos, categorías y proveedores se comparten entre sucursales del mismo cliente. Las ventas, pedidos, gastos y caja tienen sucursal. Las cantidades pueden compartirse o separarse por sucursal mediante la configuración del cliente.

## Planes y organizaciones

BASE habilita ventas, productos y caja; excluye reportes, pedidos y gastos. COMPLETO es un ejemplo con todos los módulos; no se definieron precios comerciales. Los planes y sus features son registros de base de datos; un ADMIN de cliente no puede cambiar su propio plan.

```sh
node --env-file=.env.develop scripts/manage-plan.cjs upsert archivo-plan.json
node --env-file=.env.develop scripts/manage-plan.cjs assign demo BASE
node --env-file=.env.develop scripts/provision-develop.cjs nuevo-cliente "Nuevo comercio" BASE
```

Ejemplo de archivo de plan:

```json
{
  "id": "INTERMEDIO",
  "name": "Intermedio",
  "features": ["sales", "stock", "cash", "orders"]
}
```

Las sucursales se aprovisionan según la cantidad contratada. La administración del comercio permite asignar sucursales existentes a usuarios, pero no crear sucursales por interfaz ni por API. La gestión comercial de cantidades y precios queda fuera del panel del cliente.

## Configuración

ADMIN configura en la interfaz el multiplicador sobre costo, divisor de importación PDF, redondeo, descuentos habilitados, medios de pago e ítems del cierre. Se guarda por cliente en la base. La API valida y calcula los importes; distribuye descuentos en centavos conservando el total de venta.

Los cambios no recalculan productos, ventas ni cierres anteriores. Los cierres guardan códigos, etiquetas e importes históricos; editarlos usa esa definición. Deshabilitar opciones evita reutilizar códigos con otro significado.

Los ítems del cierre admiten paymentMethodCodes (lista de códigos de medios de pago) para precargar sus importes. Un medio puede alimentar un solo ítem habilitado; un ítem puede sumar varios medios. Una lista vacía deja el importe para carga manual. La configuración original se vincula automáticamente a Efectivo, Debito y Transferencia. No se modifica ningún cierre histórico. El resumen de caja devuelve closurePrefill con los ingresos registrados de la fecha y sucursal, incluyendo señas y saldos efectivamente cobrados, sin duplicar ventas provenientes de pedidos. Los medios sin vínculo se informan por separado.

## Verificación

```sh
npm run build
npm test
npm run test:isolation
```

Las pruebas de integración solo aceptan PostgreSQL local con base app_develop. Usan una API temporal en 3101 y prueban concurrencia entre clientes, SQL de búsquedas, sucursales, permisos, planes, revocaciones y configuración.

## Hosting

Los blueprints preparan servicios nuevos: app-develop-api y app-develop-web, desde develop, con autodeploy desactivado. No incluyen los nombres ni IDs de los servicios actuales de Flora. No crean servicios por agregarlos a Git.

Para el hosting online se requiere una base nueva app_develop y credenciales nuevas. DATABASE_URL y CATALOG_DATABASE_URL deben apuntar a ella; la segunda debe incluir schema=platform. FRONTEND_URL debe contener el frontend nuevo, y DEVELOP_API_URL debe contener la API nueva terminada en /api. El backend rechaza otras bases; el frontend rechaza la URL de Flora.

El hosting online queda pendiente de elegir servicios y base separados. Referencia: [Render Blueprint YAML](https://render.com/docs/blueprint-spec).

## Inventario configurable

El parámetro settings.inventory.mode admite SHARED (existencias comunes) y PER_BRANCH (cantidades independientes por sucursal). El catálogo y los precios permanecen comunes dentro del cliente. ADMIN puede cambiarlo desde Configuración. Los clientes existentes se inicializan en SHARED conservando las cantidades actuales.

Al pasar a PER_BRANCH se debe enviar inventoryMigrationBranchId, que identifica la sucursal que recibe las existencias compartidas actuales; las restantes comienzan con cero. Este dato de transición no se guarda como configuración. Al volver a SHARED se suman las cantidades por producto y se unifica el inventario.

La transición es atómica y se coordina con las escrituras de cantidades mediante bloqueos de base de datos. Las consultas de productos, la búsqueda SQL, los selectores de ventas/pedidos y los reportes de bajo stock usan las cantidades de la sucursal seleccionada. En modo PER_BRANCH, branchId es obligatorio para consultar o editar existencias; se validan las sucursales asignadas del usuario. Las cantidades se administran desde Productos.

## Auditoría de operaciones

Aplicar migraciones a todos los clientes existentes con npm run develop:migrate antes de iniciar la nueva API. El script solo acepta APP_ENV=develop y una base independiente app_develop; el catálogo debe estar en el mismo servidor y en schema platform. El aprovisionamiento de clientes nuevos también incorpora estas migraciones. No ejecutar estas migraciones en Flora.

Cada esquema de organización contiene AuditOperation (usuario y rol como snapshot, fecha UTC, acción, recurso, resultado, método/ruta sin query string, IP observada por el servidor y referencia) y AuditChange (recurso, ID, sucursal, valores antes/después y campos modificados). No hay claves foráneas al usuario ni al recurso: borrar o renombrar entidades conserva la identidad y los datos históricos.

Un interceptor registra altas, cambios, eliminaciones, importaciones, conversiones, inicios/cierres de sesión y consultas de negocio. Las solicitudes mutantes comparten una transacción PostgreSQL con sus registros; los callbacks y lotes internos reutilizan esa transacción. Se conserva READ COMMITTED para los flujos existentes y SERIALIZABLE para la administración de usuarios que protege al último ADMIN activo. Los cambios reales y su auditoría se confirman juntos; los errores revierten recursos y cambios, y se registra el rechazo por separado. Un conflicto de concurrencia devuelve 409 y requiere reintento explícito.

Los triggers capturan INSERT/UPDATE/DELETE, incluidos SQL directo, createMany/updateMany/deleteMany, relaciones anidadas, cascadas e importaciones. Se cubren los 15 modelos operativos actuales. Incorporar nuevos modelos exige agregar sus triggers en una nueva migración. Las modificaciones directas a la base se identifican como DATABASE con el usuario SQL de conexión; no se atribuyen a un usuario de la app. Con credenciales SQL compartidas no se puede identificar qué persona usó esa conexión.

Los triggers impiden UPDATE, DELETE y TRUNCATE del historial. TRUNCATE de recursos operativos se rechaza: se debe usar DELETE para conservar snapshots. Un propietario/superusuario de PostgreSQL conserva facultades de DDL, como desactivar triggers o eliminar esquemas; esto no es almacenamiento WORM ni una protección contra el administrador de la base. La limpieza de las pruebas elimina solamente organizaciones y esquemas temporales creados por esa ejecución.

Se eliminan recursivamente campos con contraseñas, hashes, tokens, secretos, credenciales, cookies y claves API. No se guardan cuerpos HTTP completos, archivos subidos ni respuestas con JWT. Un cambio de contraseña se indica mediante el nombre del campo, sin su valor. Los rechazos se guardan con el estado HTTP y sin el texto interno del error. El email de un login fallido se marca como identidad informada, no como identidad verificada.

Solo ADMIN puede usar GET /audit y GET /audit/:id, siempre dentro de su propia organización y en cualquier plan. Hay filtros y paginación tanto de operaciones como de cambios; las consultas READ exitosas quedan fuera del listado por defecto, mientras que sus rechazos permanecen visibles. El filtro de recurso incluye tanto la operación como sus cambios relacionados, incluidos los realizados por SQL. Health, auth/me y las lecturas exitosas del propio historial se omiten para evitar ruido/recursión. Los rechazos asociados a organizaciones válidas se registran aunque los guards impidan llegar al controlador. Los errores previos a resolver una organización y los fallos SQL directos no se asignan a un historial de cliente. No se reconstruyen operaciones anteriores a la activación ni se purga el historial automáticamente.

Verificación: npm test, npm run test:isolation y npm run test:audit. Las suites de integración crean organizaciones temporales con datos sintéticos, verifican el aislamiento y las eliminan al finalizar; no cambian los datos ni el modo de inventario de demo/base/otro. La auditoría verifica CRUD, privacidad, identidad tras eliminar usuarios, rechazos, rollback, consultas, importaciones de más de cien recursos, paginación y SQL directo.


## Importación de productos de Orbenda

El Excel acepta Categoría, Producto y Precio de costo como obligatorios, y Precio de venta, Existencias y Prioridad como opcionales. Admite tildes, espacios y distinto orden de columnas. Los encabezados NOM_FAM, DESCRIP y PRECIO siguen disponibles como compatibilidad de lectura. Precio de venta vacío usa pricing.multiplier; Existencias y Prioridad vacías conservan el valor existente, con valores iniciales 0 y 999 para altas. Los ceros explícitos se respetan. Los importes y enteros se validan antes de escribir; un error identifica hoja/fila y rechaza el archivo completo.

POST /stock/import-excel recibe file y branchId opcional. Al incluir cantidades en PER_BRANCH, branchId es obligatorio y se valida dentro de la transacción junto con el bloqueo de configuración de inventario. Las cantidades reemplazan las existencias de esa sucursal; en SHARED reemplazan las compartidas. Catálogo, costo y precio de venta permanecen comunes. Todos los recursos afectados comparten la operación de auditoría IMPORT. No requiere migraciones. Solo develop / Orbenda; no modificar ni desplegar release/release-flora.

Validación: npm test (parser nuevo y compatibilidad), npm run test:isolation (importación real con cantidades compartidas/por sucursal, permisos, rollback y auditoría), npm run test:audit (incluye importación de más de cien productos).
