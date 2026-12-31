# LoroPost

[Web de presentación](https://loropost.com/es) · [Configurar la portada en tu servidor](docs/railway.md#optional-public-website)

[English](README.md) · [Estado de las pruebas](docs/ESTADO.md) · [Instalación en Railway](docs/railway.md)

**LoroPost es una plataforma de código disponible (*source-available*) con autoalojamiento gratuito bajo [Elastic License 2.0](LICENSE).** Para ofrecer LoroPost como SaaS a terceros necesitas una autorización independiente del titular de los derechos. [Detalles de la licencia](#licencia).

Gestiona varias marcas desde un mismo calendario. Puedes preparar una publicación, personalizar el texto y los archivos para cada cuenta, programarla y comprobar qué ha ocurrido en cada red. El panel está disponible en español e inglés. También puedes usar la API o conectar un agente por MCP.

**Versión en desarrollo.** La instalación local incluye un simulador de Instagram, páginas de Facebook, YouTube, TikTok y LinkedIn. Los envíos reales vienen desactivados. Los conectores necesitan credenciales y pruebas con cuentas autorizadas antes de usarlos en producción.

**Cloud en preparación** · [Despliegue cerrado](docs/cloud.md) · [Revisión de proveedores](docs/cloud-review.md) · [Migración y recuperación](docs/cloud-migration.md). Cloud tiene su propia base de datos, almacén y credenciales. Mantén tu instalación personal en modo autoalojado.

![Resumen de una marca ficticia con seis publicaciones programadas, tres borradores y una incidencia](docs/images/overview-es.png)

[Guías de configuración en modo oscuro](docs/images/guides-es.png)

## Arranque rápido

Necesitas Git, Node.js 24 LTS y Docker con Compose. Abre una terminal y ejecuta estos comandos desde el directorio donde quieras instalar el proyecto.

```sh
git clone https://github.com/loropost/loropost.git
cd loropost
node scripts/local.mjs
docker compose -f compose.yaml -f infra/compose-app.yaml --profile app up -d --build --wait
```

Si ya tienes el repositorio, comienza en su carpeta y omite los dos primeros comandos. La primera compilación descarga las dependencias y las imágenes. El instalador conserva el archivo `.env` si ya existe.

1. Abre [LoroPost en tu equipo](http://127.0.0.1:3410). Si la página aparece en inglés, pulsa **Español**.
2. En la terminal de tu equipo, ejecuta `cat .local/setup-code`. Copia el código de un solo uso en **Código de instalación**. Crea la cuenta propietaria con un correo y una contraseña de 12 caracteres como mínimo. Guarda el código y los secretos fuera de cualquier chat o repositorio.
3. Elige un nombre de marca y tu zona horaria. Selecciona **Cuentas simuladas** y marca **Empezar con cuatro cuentas simuladas** si quieres un calendario con ejemplos y 90 días de estadísticas ficticias. Deja la casilla vacía si prefieres empezar desde cero.
4. En **Ajustes → Marca**, activa la verificación en dos pasos y guarda los códigos de recuperación por separado.

El panel se abre en modo claro. Pulsa la luna junto al idioma para activar el **modo oscuro**. El sol vuelve al modo claro. El navegador recuerda tu elección al volver a entrar.

## Prueba una publicación

1. Pulsa **Nueva publicación**, escribe el texto común y selecciona dos cuentas. Puedes subir un MP4 con vídeo H.264, un JPEG o un PNG. Espera a que termine la verificación del archivo.
2. En **Personalizar por cuenta**, cambia una descripción. Pulsa **Revisar** para guardar la versión y comprueba los datos de cada destino.
3. Elige **Programar** y verifica la fecha, la zona y la hora equivalente en UTC. También puedes elegir **Publicar de inmediato**. Las marcas simuladas se quedan en tu instalación.
4. Abre la publicación desde el calendario. Si una entrega falla, reintenta solo ese destino. Ante un resultado incierto, comprueba primero si la red ya publicó la pieza.
5. En **Analíticas**, elige todas las plataformas o una concreta y filtra por canal. En **Resumen** puedes comparar periodos y en **Publicaciones** puedes buscar, ordenar y abrir el historial de cada pieza. Consulta la [guía de métricas](docs/analytics.md) para interpretar los contadores.

Para preparar varias piezas, abre **Calendario → Programar lote** y descarga la [plantilla CSV](apps/web/public/loropost.csv). Puedes importar hasta 50 borradores. Elige la hora del primero y pulsa **Aplicar intervalo** para distribuirlos en el orden de selección. Si dos publicaciones coinciden en la misma cuenta y a la misma hora, revisa el aviso antes de confirmar. Consulta la [guía de importación](docs/import.md) para conocer las columnas admitidas.

El **Calendario** permite buscar por título, texto, variante o canal. Pulsa **Envíos bloqueados** para ver qué cuentas están afectadas y abre una publicación para consultar el motivo. En **Biblioteca** puedes buscar por nombre, filtrar por formato y estado, y ordenar por fecha o tamaño.

En **Automatización** puedes crear colas semanales, repetir una publicación, convertir un feed RSS en borradores, gestionar etiquetas y [enviar avisos](docs/operations.md#receive-alerts-outside-the-dashboard) a Slack o Discord. En **Comentarios** puedes leer y responder los comentarios recientes de Instagram, páginas de Facebook y YouTube cuando [actives el permiso](docs/providers.md#comments).

En **Ajustes → Sesiones** puedes cerrar las demás sesiones del navegador y conservar la actual. En **Historial de acceso** puedes filtrar por origen y resultado, incluidos los intentos fallidos. Las claves de API y MCP se gestionan por separado.

## Conectar una IA

Abre **API y MCP** en el menú lateral. Si tu instalación tiene una dirección HTTPS pública, puedes conectar un asistente sin crear una clave.

- **Claude** abre el formulario con el nombre y la URL de LoroPost. Añade el conector y pulsa **Conectar**.
- **Conectar con ChatGPT** abre la ficha del complemento de esta instalación. Pulsa **Instalar** si aparece y después **Conectar**. El complemento ya incluye el servidor y la configuración de OAuth.

Si tu instalación aún no tiene ficha, **Configurar ChatGPT a mano** muestra los datos y copia la URL. Abre el catálogo de complementos, pulsa **+ → Añadir servidor MCP personalizado**, escribe **LoroPost**, pega la URL y elige **OAuth (CIMD)**. Revisa el aviso, crea el complemento e instálalo. Para habilitar el acceso directo, el operador debe configurar `CHATGPT_PLUGIN_ID` en Web con el identificador de su ficha publicada para ese servidor.

En ambos casos, confirma la marca y los permisos en LoroPost. Solo la lectura viene seleccionada cuando se solicita. Puedes revocar el acceso desde **API y MCP**. Si el navegador bloquea el portapapeles o el formulario está vacío, copia la URL de MCP desde esa misma pantalla. Consulta la [guía de conexión](docs/mcp.md#connect-claude-or-chatgpt).

Para un cliente local o para limitar el acceso a cuentas concretas, crea una clave de MCP en **API y MCP**, elige una marca y empieza con **Leer cuentas y publicaciones**. Usa el endpoint `http://127.0.0.1:3410/mcp` desde un cliente local. Guarda la clave en una variable de entorno. La [guía de MCP y Codex](docs/mcp.md) incluye los comandos y una explicación de los permisos. Los clientes HTTP usan una clave de API distinta.

## Si olvidas la contraseña

Desde una terminal privada en el servidor, con las dependencias instaladas y la base de datos correcta, ejecuta `pnpm owner:reset-password`. Introduce dos veces la nueva contraseña sin escribirla en el comando. Para Docker o Railway, consulta los [pasos en el contenedor del publicador](docs/operations.md#reset-a-forgotten-owner-password).

Se cierran las sesiones web del propietario. Conservas el segundo factor, las claves de API y MCP, las cuentas, las publicaciones y la programación. Si activaste el segundo factor, necesitarás el autenticador o un código de recuperación para entrar. La recuperación por correo queda pendiente para LoroPost Cloud.

## Mantener la instalación

Con pnpm puedes usar `pnpm run up` y `pnpm run stop`. Si has instalado las dependencias del repositorio con `pnpm install --frozen-lockfile`, ejecuta `pnpm run doctor` para revisar la configuración sin llamar a las redes. Para detener todos los servicios conservando los datos con Docker Compose, ejecuta

```sh
docker compose -f compose.yaml -f infra/compose-app.yaml --profile app stop
```

Las programaciones locales necesitan el publicador en marcha. Apagar el equipo interrumpe los envíos locales. Una programación que YouTube ya haya aceptado puede ejecutarse aunque el equipo esté apagado. Antes de actualizar, haz una [copia y un ensayo de restauración](docs/operations.md).

## Pasar a cuentas reales

En tu propia instalación, entra como propietario y abre **Conexiones → Empezar guía** en Instagram, Facebook, YouTube, TikTok o LinkedIn. Puedes empezar desde una marca simulada. Cada red recuerda el último paso y permite retomarlo con **Continuar guía**.

1. Comprueba qué cuenta necesitas y abre la consola de desarrollo desde la guía.
2. Crea o elige la aplicación de la red. Copia la dirección de retorno, los permisos y las demás direcciones que muestra LoroPost.
3. Sigue las instrucciones para Railway, Docker Compose u otro servidor. Guarda las credenciales directamente en el servidor. El panel solo muestra si están presentes.
4. Tras desplegar, pulsa **Comprobar estado**. Elige o crea una marca real, pulsa **Conectar** y revisa la cuenta al volver. Solo la autorización con la red verifica las credenciales.

Los pasos de instalación son exclusivos del propietario en `DEPLOYMENT_MODE=self-hosted`, el valor predeterminado. El modo gestionado `cloud` mantiene la conexión de cuentas con las aplicaciones ya configuradas por el operador. La [guía del servidor](docs/providers.md#guided-setup) explica los límites de las comprobaciones.

Prepara un dominio HTTPS y un almacenamiento privado con enlaces firmados. Revisa los [permisos por red](docs/providers.md) y las [políticas de tu instalación](docs/operator-policies.md). En TikTok, el modo inicial envía el vídeo a la bandeja del creador para terminar en la aplicación. La publicación directa requiere acceso y consentimiento específicos. En YouTube, la programación nativa es opcional.

Haz un [piloto por cuenta](docs/pilot.md) antes de trasladar una cola desde otro servicio. Mantén un único responsable para cada envío y verifica las publicaciones programadas directamente en la red.

## Licencia

La plataforma LoroPost, incluido el código para Cloud y para instalaciones propias, se distribuye bajo [Elastic License 2.0 (ELv2)](LICENSE), con identificador SPDX `Elastic-2.0`.

- Puedes consultar, modificar y alojar LoroPost gratis para ti o para tu organización, incluso en infraestructura alquilada. Los proveedores de infraestructura y las redes pueden aplicar sus propias tarifas.
- Para ofrecer a terceros un servicio alojado o gestionado que les dé acceso a una parte sustancial de las funciones de LoroPost necesitas autorización independiente del titular de los derechos. Esto incluye ofrecerlo como SaaS, incluso gratis.
- Conserva los avisos de licencia y autoría, entrega la licencia al distribuir copias, identifica las modificaciones y respeta las protecciones de las claves de licencia. Consulta todas las condiciones en [LICENSE](LICENSE).
- El [SDK independiente de JavaScript y TypeScript](clients/sdk) conserva [Apache-2.0](clients/sdk/LICENSE). Los [componentes de terceros](THIRD_PARTY.md) mantienen sus licencias. La [marca](TRADEMARK.md) tiene sus propias condiciones.

El cambio se aplica desde el commit de licencia en adelante. Las versiones anteriores conservan sus condiciones originales. Consulta la [licencia de la revisión anterior](https://github.com/loropost/loropost/blob/98cc68ed5a01b54fe6376349d102f26403338be6/LICENSE) y la [de v0.1.0](https://github.com/loropost/loropost/blob/v0.1.0/LICENSE).

Consulta también [seguridad](SECURITY.md) y [contribuciones](CONTRIBUTING.md).
