import { trialDescription } from "@loro/contracts/cloud";
import type { PublicCloud } from "@loro/core/cloud/public";
import { copy, type Locale } from "./copy";
import { icon } from "./icons";

const titles = {
  help: ["Help and support", "Ayuda y soporte"],
  privacy: ["Privacy policy", "Política de privacidad"],
  terms: ["Terms of service", "Condiciones del servicio"],
  deletion: ["Delete your data", "Eliminar tus datos"],
  processing: ["Data processing agreement", "Acuerdo de tratamiento de datos"],
  acceptable: ["Acceptable use", "Uso aceptable"],
  legal: ["Legal notice", "Aviso legal"],
};
type Page = keyof typeof titles;
const paths = Object.keys(titles) as Page[];
export const cloudPaths = paths.flatMap((page) => ["/" + page, "/es/" + page]);
const esc = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const link = (url: string, label: string) => `<a href="${esc(url)}" rel="noreferrer">${esc(label)}</a>`;
export function cloudLinks(locale: Locale) {
  const es = locale === "es";
  return paths.map((page) => link((es ? "/es/" : "/") + page, titles[page][es ? 1 : 0])).join("");
}
type Section = [string, string, ...string[]];
function contents(es: boolean, app: string, config: PublicCloud): Record<Page, Section[]> {
  const l = (en: string, spanish: string) => (es ? spanish : en);
  const base = es ? "/es" : "";
  const name = config.legal ? esc(config.legal.name) : "LoroPost Cloud";
  const contact = config.email
    ? link("mailto:" + config.email, config.email)
    : l("the service operator", "la persona responsable del servicio");
  const privacy = config.privacy ? link("mailto:" + config.privacy, config.privacy) : contact;
  const account = link(app + "/?cloud=privacy", l("Data and privacy", "Datos y privacidad"));
  const billing = link(app + "/?cloud=billing", l("Subscription", "Suscripción"));
  const withdraw = link(
    app + "/?cloud=withdraw",
    l("Withdraw from contract here", "Desistir del contrato aquí"),
  );
  const google = link(
    "https://security.google.com/settings/security/permissions",
    l("Google permissions", "Permisos de Google"),
  );
  const googleData = link(
    "https://developers.google.com/terms/api-services-user-data-policy",
    l(
      "Google API Services User Data Policy",
      "Política de Datos de Usuario de los Servicios de API de Google",
    ),
  );
  const terms = link(
    "https://www.youtube.com/t/terms",
    l("YouTube Terms of Service", "Condiciones de YouTube"),
  );
  const policy = link(
    "https://policies.google.com/privacy",
    l("Google Privacy Policy", "Política de Privacidad de Google"),
  );
  const deletion = link(base + "/deletion", l("deletion guide", "guía de eliminación"));
  const report = link(
    "https://www.aepd.es/",
    l("Spanish Data Protection Agency", "Agencia Española de Protección de Datos"),
  );
  const docs = link(
    "https://github.com/loropost/loropost",
    l("installation guide", "guía de instalación"),
  );
  const security = link(
    "https://github.com/loropost/loropost/security/policy",
    l(
      "private security reporting instructions",
      "instrucciones para comunicar fallos de seguridad en privado",
    ),
  );
  const available = link(base + "/#networks", l("network availability", "disponibilidad de las redes"));
  const sale = link("https://app.link.com/", "Link");
  return {
    help: [
      [
        "start",
        l("Start with a workspace", "Empieza con un espacio"),
        l(
          "Sign in with a verified address. Open the email link in the browser you used to request it within ten minutes. If registration is closed, only authorized accounts can join.",
          "Entra con una dirección verificada. Abre el enlace de correo en el mismo navegador en los siguientes diez minutos. Con el registro cerrado solo se admiten cuentas autorizadas.",
        ),
        l(
          "Create a brand, set its time zone and use Team to invite people. Only the owner can change billing. A workspace can contain several brands.",
          "Crea una marca, elige su zona horaria e invita a personas desde Equipo. Solo el propietario gestiona los pagos. Un espacio puede tener varias marcas.",
        ),
      ],
      [
        "connect",
        l("Connect your accounts", "Conecta tus cuentas"),
        l(
          `Check ${available}. In Connections choose the network and authorize your account on its own website. Select the profile or Page that belongs to the brand. Repeat Connect for each additional account. Never share passwords or access tokens with us.`,
          `Consulta la ${available}. En Conexiones elige la red y autoriza tu cuenta en la web de la red. Selecciona el perfil o la página de la marca. Repite Conectar para cada cuenta adicional. Nunca nos envíes contraseñas ni claves.`,
        ),
      ],
      [
        "tiktok",
        l("Share an original TikTok video", "Comparte un vídeo original en TikTok"),
        l(
          "Upload an MP4 you have permission to publish. Create a post, choose a TikTok profile and edit the caption. For Direct Post, select privacy, allowed interactions, AI and commercial disclosures. Review the preview and time, read the music and branded content notices, then authorize this version.",
          "Sube un MP4 que tengas permiso para publicar. Crea una publicación, elige el perfil de TikTok y edita el texto. En publicación directa elige privacidad, interacciones y avisos de IA y promoción. Revisa la vista previa y la hora, lee los avisos de música y contenido de marca y autoriza esa versión.",
        ),
        l(
          "TikTok may need several minutes to process a video. Check the calendar before retrying. If Inbox is shown, finish in TikTok. Direct Post requires separate approval. Before the audit, authorized tests are limited to private accounts and Only me.",
          "TikTok puede tardar varios minutos en procesar el vídeo. Consulta el calendario antes de reintentar. Si aparece Bandeja, termina en TikTok. La publicación directa exige aprobación independiente. Antes de la auditoría las pruebas autorizadas se limitan a cuentas privadas y Solo yo.",
        ),
      ],
      [
        "billing",
        l("Payment and support", "Pagos y soporte"),
        l(
          `Open ${billing} to review renewals, invoices and limits. For a payment issue, contact ${sale}. For a failed post, send its reference, network and time to ${contact}. Omit credentials, links to private files and personal details of other users.`,
          `En ${billing} puedes consultar renovaciones, facturas y límites. Para un problema de pago, contacta con ${sale}. Para un envío fallido, escribe a ${contact} con la referencia, la red y la hora. Omite las claves, enlaces a archivos privados y datos de otras personas.`,
        ),
      ],
      [
        "self-host",
        l("Self-hosting", "Instalación propia"),
        l(
          `To operate your own server, use the ${docs}. Your administrator manages that installation's accounts, credentials, data and backups.`,
          `Si quieres gestionar tu servidor, consulta la ${docs}. La persona administradora de esa instalación gestiona sus cuentas, credenciales, datos y copias.`,
        ),
      ],
    ],
    legal: [
      [
        "operator",
        l("Service provider", "Titular del servicio"),
        config.legal
          ? l(
              `${name}, self-employed in Spain. Tax ID ${esc(config.legal.tax)}. Business address ${esc(config.legal.address)}. Contact ${contact}.`,
              `${name}, profesional autónomo en España. NIF ${esc(config.legal.tax)}. Domicilio profesional en ${esc(config.legal.address)}. Contacto en ${contact}.`,
            )
          : l(
              `Prelaunch service in Spain. Public registration is closed. Contact ${contact}.`,
              `Servicio en preparación en España. El registro público está cerrado. Contacta en ${contact}.`,
            ),
      ],
      [
        "source",
        l("Software and marks", "Software y marcas"),
        l(
          `The platform is source-available under Elastic License 2.0 (ELv2). Self-hosting is free. Providing third parties with a hosted or managed service exposing a substantial set of LoroPost features requires separate authorization. The SDK remains under Apache-2.0. See the ${docs} and the source link inside the app. Each third-party service is responsible for its own installation. Social network names identify compatibility and do not imply endorsement.`,
          `La plataforma es de código disponible (source-available) bajo Elastic License 2.0 (ELv2). El autoalojamiento es gratuito. Ofrecer a terceros un servicio alojado o gestionado con una parte sustancial de las funciones de LoroPost requiere autorización independiente. El SDK conserva Apache-2.0. Consulta la ${docs} y el enlace al código de la aplicación. Cada servicio externo es responsable de su instalación. Los nombres de las redes indican compatibilidad sin implicar su respaldo.`,
        ),
      ],
    ],
    terms: [
      [
        "service",
        l("Who can use Cloud", "Uso del servicio"),
        l(
          `These terms cover the hosted service operated by ${name}. Use a working address, keep your login links private and make sure you can act for each brand. Independent installations follow their own operator's terms.`,
          `Estas condiciones cubren el servicio alojado que gestiona ${name}. Usa un correo operativo, protege tus enlaces de acceso y comprueba que puedes representar a cada marca. Las instalaciones independientes tienen sus propias condiciones.`,
        ),
      ],
      [
        "approval",
        l("Your posts and permissions", "Publicaciones y permisos"),
        l(
          `You retain your rights and grant us the permissions necessary to store, process and deliver your content as instructed. You must hold the rights to footage, music and personal data and make required disclosures. Check ${available} before subscribing. Network rules, outages, quota and moderation may delay or prevent delivery.`,
          `Conservas tus derechos y nos autorizas a almacenar, procesar y enviar el contenido según tus instrucciones. Debes tener derechos sobre vídeos, música y datos personales, e incluir los avisos necesarios. Comprueba la ${available} antes de suscribirte. Las reglas, caídas, cuotas y moderación de cada red pueden retrasar o impedir envíos.`,
        ),
      ],
      [
        "platforms",
        l("Connected services", "Servicios conectados"),
        l(
          `By using the YouTube integration, you also agree to the ${terms}. See the ${policy}. TikTok requires an explicit approval before transferring a video. You remain responsible for the version, privacy, promotional labels, music rights and schedule you approve.`,
          `Al utilizar la integración de YouTube aceptas también las ${terms}. Consulta la ${policy}. TikTok requiere autorización expresa antes de transferir el vídeo. Eres responsable de la versión, la privacidad, las etiquetas comerciales, los derechos musicales y el horario que apruebas.`,
        ),
      ],
      [
        "payments",
        l("Plans, trial and renewal", "Planes, prueba y renovación"),
        l(
          `Each workspace is billed separately. Stripe Managed Payments handles checkout as merchant of record. Check the currency, total with applicable taxes and renewal frequency at checkout. Annual payment covers twelve months for the price of ten. A three-day trial requires a payment method and renews automatically. ${trialDescription("en")} A first-month discount, if offered, applies to the first monthly payment and replaces the trial. Future payments are at the normal rate.`,
          `Cada espacio se factura por separado. Stripe Managed Payments gestiona la venta como comerciante registrado. Comprueba la moneda, el total con los impuestos aplicables y la frecuencia de renovación antes de pagar. El pago anual cubre doce meses por el precio de diez. La prueba de tres días requiere método de pago y se renueva automáticamente. ${trialDescription("es")} Si se ofrece un descuento para el primer mes, se aplica al primer pago mensual y sustituye la prueba. Las siguientes cuotas se cobran al precio normal.`,
        ),
      ],
      [
        "cancellation",
        l("Cancel renewal or withdraw", "Cancelación y desistimiento"),
        l(
          `Cancel renewal in ${billing} before the next charge. Access continues until the current term ends. Later deliveries pause, but a post already delivered to a network may still go live there. Failed payments can also pause publishing. For invoices and payment support use ${sale}.`,
          `Cancela la renovación en ${billing} antes del siguiente cobro. Mantendrás el acceso hasta el fin del periodo. Los envíos posteriores se pausan. Una red puede publicar lo que ya ha recibido. Un impago también puede pausar la publicación. Para facturas y asistencia de pago usa ${sale}.`,
        ),
        l(
          `Statutory consumer rights apply, including withdrawal within 14 calendar days where applicable. ${withdraw} or email ${contact} identifying the contract and your decision. A request to withdraw is separate from ending future renewals. The merchant processes eligible refunds. You may save or print these terms.`,
          `Se respetan los derechos de consumo, incluido el desistimiento en 14 días naturales cuando proceda. ${withdraw} o escribe a ${contact} indicando el contrato y tu decisión. Desistir es distinto de cancelar futuras renovaciones. El vendedor tramita los reembolsos que correspondan. Puedes guardar o imprimir estas condiciones.`,
        ),
      ],
      [
        "safety",
        l("Restrictions and complaints", "Restricciones y reclamaciones"),
        l(
          `We may pause access to contain abuse or protect accounts. Contact ${contact} to report an issue or request a review. Spanish law applies without limiting mandatory consumer protections and jurisdiction in your country.`,
          `Podemos pausar accesos para contener abusos o proteger cuentas. Comunica incidencias y solicita revisiones en ${contact}. Se aplica la legislación española respetando las garantías y la jurisdicción imperativas de consumo de tu país.`,
        ),
      ],
    ],
    privacy: [
      [
        "controller",
        l("Who handles your data", "Quién trata tus datos"),
        l(
          `${name} manages Cloud accounts, service security and support in Spain. For privacy matters contact ${privacy}. When an organization directs us to process content for it, the organization controls that processing. See the ${link(base + "/processing", "DPA")}.`,
          `${name} gestiona desde España las cuentas, la seguridad y la asistencia de Cloud. Para privacidad escribe a ${privacy}. Cuando una organización nos encarga procesar contenido bajo sus instrucciones, es la responsable de ese tratamiento. Consulta el ${link(base + "/processing", "acuerdo de tratamiento")}.`,
        ),
      ],
      [
        "data",
        l("Data and purposes", "Datos y finalidades"),
        l(
          "We use your email, verified login identifier, memberships, invitations, scheduled content and account choices to perform the service contract. Billing references and invoices are processed for the contract and legal obligations. Payment details are entered at Stripe. Access records, limited network identifiers and hashed trial eligibility signals help prevent abuse in our legitimate interest. No automatic decision determines your legal rights.",
          "Usamos el correo, identificador verificado, membresías, invitaciones, contenido y cuentas elegidas para ejecutar el contrato. Las referencias de pago y facturas se tratan por el contrato y las obligaciones legales. Los datos de pago se introducen en Stripe. Usamos registros de acceso, identificadores de red limitados y señales seudonimizadas de promociones por interés legítimo en evitar abusos. Ninguna decisión automática determina tus derechos legales.",
        ),
      ],
      [
        "platforms",
        l("Social profiles and content", "Perfiles sociales y contenido"),
        l(
          "With your authorization we obtain account identifiers, display names, images, access and refresh tokens, published post metadata and engagement metrics to show your profiles, deliver approved posts and display results. Enabled comment tools read threads on demand and submit your replies or moderation choices. You choose the networks, assistants and webhook recipients. We do not sell this data or use it to train AI models.",
          "Con tu autorización obtenemos identificadores, nombres, imágenes, credenciales de acceso y renovación, metadatos de publicaciones y métricas para mostrar tus perfiles, enviar lo aprobado y medir resultados. Los comentarios se consultan bajo demanda y se envían las respuestas o decisiones de moderación que indicas. Tú eliges las redes, asistentes y destinos de webhooks. No vendemos estos datos ni los utilizamos para entrenar modelos de IA.",
        ),
      ],
      [
        "tiktok",
        "TikTok",
        l(
          "Login Kit identifies the authorized profile. Basic profile details, account statistics and video lists support selection and analytics. For Direct Post we request creator settings, display allowed choices and deliver your approved video, text, privacy and disclosures through the Content Posting API. TikTok reads a time-limited video link and processes the post. Disconnect in Connections to stop future transfers.",
          "Login Kit identifica el perfil autorizado. Los datos básicos, estadísticas y lista de vídeos sirven para elegir la cuenta y mostrar analíticas. En publicación directa solicitamos los ajustes del creador, mostramos las opciones permitidas y entregamos el vídeo aprobado, texto, privacidad y avisos mediante Content Posting API. TikTok descarga el vídeo con un enlace temporal y procesa la publicación. Desconecta la cuenta en Conexiones para interrumpir futuras transferencias.",
        ),
      ],
      [
        "youtube",
        "Google · YouTube",
        l(
          `When you sign in with Google we store your verified email and account identifier to recognize you. Connecting a channel is a separate choice. With your permission, we use YouTube API Services to identify the channel, list videos, upload the videos you approve and show publication status and analytics. Native scheduling and comment management require additional permissions. See the ${policy} and ${terms}.`,
          `Al iniciar sesión con Google guardamos tu correo verificado y el identificador de tu cuenta para reconocerte. Tú decides por separado si conectas un canal. Con tu permiso usamos los servicios de la API de YouTube para identificar el canal, listar vídeos, subir los que apruebes y mostrar su estado y estadísticas. La programación nativa y la gestión de comentarios requieren permisos adicionales. Consulta la ${policy} y las ${terms}.`,
        ),
        l(
          `We encrypt channel access and refresh tokens. People with access to the brand can see the connected channel and results according to their role. We limit our use and sharing of Google data to the purposes allowed by the ${googleData}, including its Limited Use requirements. We do not use Google data for advertising or to train AI models. We will ask for your consent before using these data for a new purpose.`,
          `Ciframos las credenciales de acceso y renovación del canal. Las personas con acceso a la marca ven el canal y los resultados según su función. Limitamos el uso y la comunicación de datos de Google a los fines permitidos por la ${googleData}, incluidas sus condiciones de uso limitado. No usamos estos datos para publicidad ni para entrenar modelos de IA. Te pediremos permiso antes de usarlos para un fin nuevo.`,
        ),
        l(
          `We refresh channel data while connected. After 29 days without a refresh or confirmation we remove stale YouTube metrics, thumbnails and links to published videos. A report can cover older dates if YouTube supplies the data again. Disconnect in Connections, revoke access in ${google} or follow the ${deletion} to request removal.`,
          `Actualizamos los datos del canal mientras esté conectado. Tras 29 días sin actualización o confirmación eliminamos las estadísticas, miniaturas y enlaces a vídeos publicados de YouTube que hayan quedado desactualizados. Un informe puede abarcar fechas anteriores si YouTube vuelve a facilitar esos datos. Desconecta el canal en Conexiones, revoca el acceso en ${google} o solicita el borrado mediante la ${deletion}.`,
        ),
      ],
      [
        "providers",
        l("Infrastructure and recipients", "Infraestructura y destinatarios"),
        l(
          "Railway hosts the service, database and private media. Resend delivers account mail. Stripe and Link process payments, receipts and purchase support under their own privacy terms. Your connected services receive the content you send. International transfers may occur. Applicable safeguards include adequacy decisions or standard contractual clauses. Request information on the safeguards by email.",
          "Railway aloja el servicio, la base y los medios privados. Resend envía correos de cuenta. Stripe y Link gestionan pagos, justificantes y asistencia de compra con sus propias condiciones de privacidad. Los servicios conectados reciben lo que envías. Puede haber transferencias internacionales. Entre las garantías aplicables están las decisiones de adecuación o las cláusulas contractuales tipo. Solicita más información por correo.",
        ),
      ],
      [
        "retention",
        l("Retention and cookies", "Conservación y cookies"),
        l(
          "Sign-in links last ten minutes. Sessions last up to twelve hours. Cookies keep the session, sign-in challenge, theme and language. The browser remembers your selected brand in local storage. This site uses no advertising cookies. We retain your own content until you delete it or close the workspace. Closing it starts deletion. Legal records, security evidence and restricted backups follow separate retention periods. Network copies remain subject to each network's rules.",
          "Los enlaces de acceso duran diez minutos y las sesiones hasta doce horas. Las cookies conservan la sesión, verificación, tema e idioma. El navegador recuerda la marca seleccionada en el almacenamiento local. Esta web no usa cookies publicitarias. Conservamos tu contenido hasta que lo elimines o cierres el espacio. El cierre inicia el borrado. Los registros legales, pruebas de seguridad y copias restringidas tienen plazos independientes. Las copias en redes se rigen por cada proveedor.",
        ),
      ],
      [
        "deletion",
        l("Exercise your rights", "Ejercicio de derechos"),
        l(
          `Use ${account} or the ${deletion}. Contact ${privacy} for access, correction, erasure, restriction, portability, objections or withdrawal of consent. You may complain to the ${report} or your local supervisory authority.`,
          `Usa ${account} o la ${deletion}. Escribe a ${privacy} para ejercer acceso, rectificación, supresión, limitación, portabilidad, oposición o retirada del consentimiento. Puedes reclamar ante la ${report} o tu autoridad de control.`,
        ),
      ],
    ],
    deletion: [
      [
        "disconnect",
        l("Disconnect a social profile", "Desconectar un perfil social"),
        l(
          `Open Connections, choose the correct brand and disconnect the profile. Revoke LoroPost in the network's authorized applications. For YouTube, use ${google}. Delete posts already published from the network itself.`,
          `En Conexiones elige la marca y desconecta el perfil. Revoca LoroPost en las aplicaciones autorizadas de la red. Para YouTube usa ${google}. Elimina desde la propia red las publicaciones que ya recibió.`,
        ),
      ],
      [
        "youtube",
        l("YouTube data deletion", "Borrado de datos de YouTube"),
        l(
          "Disconnecting a channel removes its synchronized profile and metrics from the workspace. We delete the associated YouTube API data as soon as possible, within 7 calendar days of disconnection or a deletion request. If you revoke access directly through Google, the deadline is 30 calendar days from revocation.",
          "Al desconectar el canal se retiran del espacio el perfil y las estadísticas sincronizadas. Eliminamos los datos asociados de la API de YouTube lo antes posible y en un máximo de 7 días naturales desde la desconexión o la solicitud de borrado. Si revocas el acceso directamente en Google, el plazo máximo es de 30 días naturales desde la revocación.",
        ),
        l(
          "Removing data from LoroPost leaves videos and schedules on YouTube. Manage them in YouTube Studio. You can delete the original files you uploaded to LoroPost separately in the media library.",
          "Borrar datos en LoroPost conserva los vídeos y las programaciones que ya recibió YouTube. Para modificarlos o eliminarlos usa YouTube Studio. Puedes borrar por separado los archivos originales que subiste a la biblioteca de LoroPost.",
        ),
      ],
      [
        "close",
        l("Close a workspace", "Cerrar un espacio"),
        l(
          `Open ${account}, export your content and request closure as workspace owner. Check renewals and posts already scheduled at each network first. Closure stops new deliveries and starts removal of stored media and access credentials.`,
          `Entra en ${account}, exporta los contenidos y solicita el cierre como propietario. Revisa antes las renovaciones y las publicaciones ya programadas en cada red. El cierre detiene nuevos envíos e inicia la eliminación de archivos y credenciales.`,
        ),
      ],
      [
        "request",
        l("Without access", "Si no puedes entrar"),
        l(
          `Email ${privacy} from your account address. Identify the workspace or network and tell us what to delete. We may verify your identity. Never send a password, token or payment card. We confirm requests by email and explain any legal retention.`,
          `Escribe a ${privacy} desde la dirección de tu cuenta. Identifica el espacio o red e indica qué hay que borrar. Podemos comprobar tu identidad. Nunca envíes contraseñas, tokens ni tarjetas. Confirmaremos la solicitud por correo y explicaremos cualquier conservación obligatoria.`,
        ),
      ],
    ],
    acceptable: [
      [
        "rules",
        l("Authorized use", "Uso autorizado"),
        l(
          "Use profiles you can represent and publish content you have permission to use. Do not send spam, copy other creators without permission, impersonate people, evade provider controls or distribute unlawful or abusive content. Respect copyright, privacy and platform-specific disclosure rules.",
          "Usa perfiles que puedes representar y contenidos autorizados. Se prohíben el spam, copiar a otros creadores sin permiso, suplantar identidades, eludir controles de proveedores y difundir contenido ilícito o abusivo. Respeta los derechos de autor, la privacidad y los avisos de cada red.",
        ),
      ],
      [
        "report",
        l("Report a problem", "Comunicar un problema"),
        l(
          `Report misuse to ${contact} with a public reference. For sensitive reports use the ${security}.`,
          `Comunica abusos a ${contact} con una referencia pública. Para informes sensibles sigue las ${security}.`,
        ),
      ],
    ],
    processing: [
      [
        "scope",
        l("Scope and instructions", "Ámbito e instrucciones"),
        l(
          `Where the customer controls personal data in content, team accounts and social interactions, ${name} processes it only on documented instructions to deliver scheduling, storage, analytics and support during the contract. Data subjects may include team members, creators, customers and people appearing in content or comments. The customer is responsible for lawful instructions and notices. We report instructions we believe infringe applicable law.`,
          `Cuando el cliente es responsable de los datos personales del contenido, equipo e interacciones, ${name} solo los trata siguiendo instrucciones documentadas para programación, almacenamiento, analítica y soporte durante el contrato. Los interesados pueden ser miembros, creadores, clientes y personas que aparecen en contenidos o comentarios. El cliente debe garantizar la licitud de las instrucciones e informar a los interesados. Comunicaremos las instrucciones que consideremos contrarias a la ley.`,
        ),
      ],
      [
        "security",
        l("Safeguards and assistance", "Garantías y asistencia"),
        l(
          "We restrict access to authorized personnel bound by confidentiality, isolate workspaces, encrypt provider tokens, log administrative activity and support export and deletion. We assist with rights requests, impact assessments, security obligations and regulatory consultations. We notify the customer of personal data breaches without undue delay and provide information as it becomes available.",
          "Limitamos el acceso a personas autorizadas sujetas a confidencialidad, aislamos espacios, ciframos credenciales de redes, registramos la actividad administrativa y facilitamos la exportación y eliminación. Ayudamos con derechos, evaluaciones de impacto, obligaciones de seguridad y consultas regulatorias. Notificamos al cliente las violaciones de datos personales sin dilación indebida y facilitamos la información disponible.",
        ),
      ],
      [
        "subprocessors",
        l("Service providers and transfers", "Proveedores y transferencias"),
        l(
          "The customer authorizes Railway for hosting and storage and Resend for service email. We require equivalent protection, remain responsible for their work and provide advance notice of changes and an opportunity to object. Transfers outside the EEA require a valid legal basis and appropriate safeguards.",
          "El cliente autoriza a Railway para alojamiento y almacenamiento y a Resend para correos del servicio. Exigimos protección equivalente, seguimos respondiendo de sus actuaciones y comunicaremos los cambios con antelación para permitir objeciones. Las transferencias fuera del EEE requieren base jurídica válida y garantías apropiadas.",
        ),
      ],
      [
        "return",
        l("Return and review", "Devolución y verificación"),
        l(
          `When the service ends, we return or erase personal data as directed unless retention is legally required. We provide evidence and allow proportionate audits. Send instructions and audit requests to ${privacy}.`,
          `Al terminar el servicio devolveremos o borraremos los datos siguiendo las instrucciones del cliente, salvo obligación legal de conservación. Facilitaremos evidencias y permitiremos auditorías proporcionadas. Envía instrucciones y solicitudes de revisión a ${privacy}.`,
        ),
      ],
    ],
  };
}
export function renderCloudPage(path: string, site: URL, app: URL, config: PublicCloud) {
  const es = path.startsWith("/es/"),
    locale = es ? "es" : "en",
    page = path.split("/").at(-1) as Page;
  const title = titles[page][es ? 1 : 0],
    home = es ? "/es" : "/";
  const sections = contents(es, app.origin, config)[page];
  const t = copy[locale];
  return `<!doctype html><html lang="${locale}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · LoroPost Cloud</title>
<link rel="canonical" href="${site.origin}${path}">
<link rel="alternate" hreflang="en" href="${site.origin}/${page}">
<link rel="alternate" hreflang="es" href="${site.origin}/es/${page}">
<link rel="alternate" hreflang="x-default" href="${site.origin}/${page}">
<link rel="icon" href="/website/logo.svg" type="image/svg+xml">
<link rel="stylesheet" href="/website/home.css"><link rel="stylesheet" href="/website/policies.css"><link rel="stylesheet" href="/website/cloud.css">
</head><body>
<a class="skip" href="#content">${t.skip}</a>
<header class="container"><a href="${home}" class="logo"><img src="/website/logo.svg" width="42" height="42" alt="">LoroPost</a>
<a class="language" aria-label="${t.changeLanguage}" href="${es ? "" : "/es"}/${page}">${icon("globe", 17)} ${es ? "EN" : "ES"}</a></header>
<main id="content"><div class="mast"><div class="container">
<p>LoroPost Cloud · ${config.legal ? esc(config.version) : es ? "En preparación" : "Prelaunch"}</p><h1>${title}</h1>
<div>${link(app.origin, t.app)} · ${link(home, es ? "Volver al inicio" : "Back home")}</div></div></div>
<div class="reading container">
<nav><strong>${es ? "En esta página" : "On this page"}</strong>${sections.map(([key, title]) => link("#" + key, title)).join("")}</nav>
<article>${sections.map(([key, title, ...paragraphs]) => `<section id="${key}"><h2>${title}</h2>${paragraphs.map((p) => "<p>" + p + "</p>").join("")}</section>`).join("")}</article>
</div></main>
<footer><div class="container"><nav>${cloudLinks(locale)}</nav></div></footer></body></html>`;
}
