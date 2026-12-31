import type { Locale } from "./copy";

// This text is specific to the opt-in private installation on Railway.
// All dynamic values are escaped by the page renderer before interpolation.
type Section = [title: string, ...paragraphs: string[]];
// Shown only for the networks listed in ENGAGEMENT_PROVIDERS.
export const commentsCopy = (locale: Locale, network: string) =>
  locale === "es"
    ? `El permiso de comentarios de ${network} permite a LoroPost publicar el primer comentario que apruebas y, cuando abres la sección Comentarios o la consulta un asistente autorizado, leer los comentarios recientes con el nombre público de quien los escribe, responder y ocultarlos. LoroPost los consulta en ese momento y no los guarda. Solo responde u oculta un comentario cuando tú o un asistente con permiso de publicación lo pedís.`
    : `The ${network} comment permission lets LoroPost post the first comment you approve. When you open Comments, or an authorized assistant requests it, LoroPost also reads recent comments with the public name of their author, and can reply to or hide them. It requests them at that moment and does not store them. It only replies to or hides a comment when you, or an assistant with publishing permission, ask for it.`;
export type PolicyPage = "privacy" | "terms";
export function facebookCopy(
  locale: Locale,
  contact: string,
  comments = false,
): Record<PolicyPage, Section> & { deletion: string } {
  if (locale === "es")
    return {
      privacy: [
        "Tus páginas de Facebook",
        "Al iniciar sesión en Facebook recibimos el identificador de quien autoriza el acceso, los permisos concedidos y la lista de páginas que comparte con LoroPost. Mostramos el nombre, el identificador, la foto y el usuario disponible para que elijas la página correcta. Las opciones de conexión caducan a los diez minutos. Guardamos cifrada la credencial de la página que confirmas. Tu contraseña se queda en Facebook.",
        "Mientras la página esté conectada, sincronizamos su perfil, los textos, identificadores, fechas, enlaces y miniaturas de publicaciones y reels recientes, y los totales disponibles de seguidores, reacciones, comentarios, veces compartidas y visualizaciones. El permiso de lectura de actividad también puede dar acceso a datos de seguidores. LoroPost consulta los totales sin descargar listas de seguidores" +
          (comments ? "" : " ni el contenido de los comentarios") +
          ". Esta conexión excluye mensajes privados y anuncios.",
        ...(comments ? [commentsCopy(locale, "Facebook")] : []),
        'Para publicar enviamos a Meta el contenido que apruebas, incluidos los enlaces temporales que permiten obtener las fotos o vídeos. Meta recibe también las solicitudes de acceso y de estadísticas y puede tratar datos fuera del Espacio Económico Europeo. Consulta la <a href="https://www.facebook.com/privacy/policy/">Política de privacidad de Meta</a>.',
      ],
      terms: [
        "Publicar en páginas de Facebook",
        'Conecta solo páginas que tengas autorización para gestionar. Comprueba los derechos sobre los textos, imágenes, vídeos y música. Se aplican las <a href="https://www.facebook.com/terms.php">Condiciones de Facebook</a>.',
        "El permiso de gestión de publicaciones permite crear, editar y eliminar publicaciones de la página. Al conectar una página, LoroPost no publica ni cambia su contenido. Al aprobar un envío, autorizas a LoroPost a publicar en nombre de esa página a la hora elegida. Revisa el destino y el contenido antes de confirmar. Si el envío se retrasa o falla, comprueba el resultado en Facebook antes de repetirlo.",
      ],
      deletion: `En <strong>Conexiones</strong>, busca la página en Facebook y pulsa <strong>Desconectar</strong>. LoroPost elimina la credencial local, la foto y los datos y estadísticas sincronizados de esa página. Para retirar el permiso en Facebook, revisa Integraciones empresariales en la configuración de tu cuenta. Quitar toda la integración puede afectar a otras cuentas vinculadas. Los archivos que subiste y las publicaciones ya visibles en Facebook se gestionan por separado. Puedes solicitar el borrado en ${contact} indicando el nombre o la URL de la página.`,
    };
  return {
    privacy: [
      "Your Facebook Pages",
      "When you sign in with Facebook, we receive the authorizing user’s ID, granted permissions and the list of Pages shared with LoroPost. We show the Page name, ID, photo and available username to help you choose the correct Page. Connection choices expire after ten minutes. We encrypt the credential we store for the Page you confirm. Your password stays with Facebook.",
      "While a Page is connected, we sync its profile, the text, IDs, dates, links and thumbnails of recent posts and reels, and available counts of followers, reactions, comments, shares and views. The engagement permission can also give access to follower information. LoroPost requests totals without downloading follower lists" +
        (comments ? "" : " or comment text") +
        ". This connection excludes private messages and ads.",
      ...(comments ? [commentsCopy(locale, "Facebook")] : []),
      'When publishing, we send Meta the content you approve, including temporary links to retrieve photos or videos. Meta also receives authorization and analytics requests and may process data outside the European Economic Area. See the <a href="https://www.facebook.com/privacy/policy/">Meta Privacy Policy</a>.',
    ],
    terms: [
      "Publishing to Facebook Pages",
      'Connect only Pages you are authorized to manage. Check that you have the rights to the text, images, videos and music you use. The <a href="https://www.facebook.com/terms.php">Facebook Terms</a> apply.',
      "The post management permission allows creating, editing and deleting Page posts. Connecting a Page does not publish or change its content. Approving a delivery authorizes LoroPost to publish on behalf of that Page at the chosen time. Review the destination and content before confirming. If delivery is delayed or fails, check Facebook before retrying.",
    ],
    deletion: `In <strong>Connections</strong>, find the Page under Facebook and choose <strong>Disconnect</strong>. LoroPost removes that Page’s local credential, photo, synced data and metrics. To revoke access at Facebook, review Business integrations in your account settings. Removing the entire integration can affect other linked accounts. Manage your original uploads and existing Facebook posts separately. You can also request deletion at ${contact} with the Page name or URL.`,
  };
}
export function instagramCopy(
  locale: Locale,
  contact: string,
  comments = false,
): Record<PolicyPage, Section> & { deletion: string } {
  if (locale === "es")
    return {
      privacy: [
        "Tu cuenta profesional de Instagram",
        "Cuando autorizas el acceso en Meta, recibimos los identificadores de la integración, el negocio y los perfiles que compartes. Usamos el nombre de usuario y la foto para que elijas la cuenta correcta. Guardamos cifrada la credencial de la cuenta que conectas. Tu contraseña se queda en Meta.",
        "Con tu permiso sincronizamos el perfil, los totales de seguidores y publicaciones, y los textos, formatos, identificadores, fechas, enlaces y miniaturas de publicaciones recientes. El panel muestra las métricas disponibles, como alcance, visualizaciones, guardados, veces que se ha compartido una publicación, me gusta y número de comentarios. La configuración de esta instalación excluye " +
          (comments
            ? "mensajes privados y publicidad."
            : "mensajes privados, moderación de comentarios y publicidad."),
        ...(comments ? [commentsCopy(locale, "Instagram")] : []),
        'Al publicar, compartimos con Meta el texto y enlaces temporales a los archivos que apruebas. Meta recibe también las solicitudes de acceso y de estadísticas y puede tratar datos fuera del Espacio Económico Europeo. Consulta la <a href="https://privacycenter.instagram.com/policy/">Política de privacidad de Meta</a>.',
      ],
      terms: [
        "Publicar en Instagram",
        'Conecta únicamente perfiles profesionales que puedas gestionar. Asegúrate de contar con los derechos sobre los textos, fotos, vídeos y música. Se aplican las <a href="https://help.instagram.com/581066165581870">Condiciones de uso de Instagram</a>.',
        "Antes de confirmar, comprueba el perfil, los archivos y la hora. Al aprobar la publicación autorizas a LoroPost a enviarla a Instagram en el momento elegido. Una pausa de los envíos, una autorización caducada o el procesamiento de Meta pueden retrasar o impedir la publicación. Revisa el resultado antes de repetirla.",
      ],
      deletion: `En <strong>Conexiones</strong>, busca el perfil en Instagram y pulsa <strong>Desconectar</strong>. LoroPost borra la credencial local, la foto, el perfil sincronizado y sus métricas. Para retirar el permiso en Meta, elimina LoroPost de las aplicaciones o integraciones conectadas en la cuenta con la que autorizaste el acceso. Los originales que subiste a LoroPost y las publicaciones ya visibles en Instagram se gestionan por separado. También puedes pedir el borrado en ${contact} indicando tu @usuario.`,
    };
  return {
    privacy: [
      "Your professional Instagram account",
      "When you authorize access through Meta, we receive identifiers for the integration, business and profiles you share. We use the username and profile photo to help you select the right account. We encrypt the credential we store for the account you connect. Your password stays with Meta.",
      "With your permission, we sync your profile, follower and post counts, and the captions, formats, identifiers, dates, links and thumbnails of recent posts. The dashboard shows available metrics such as reach, views, saves, shares, likes and comment counts. This installation excludes " +
        (comments
          ? "private messaging and advertising permissions."
          : "private messaging, comment moderation and advertising permissions."),
      ...(comments ? [commentsCopy(locale, "Instagram")] : []),
      'When publishing, we send Meta your caption and temporary links to the files you approve. Meta also receives authorization and analytics requests and may process data outside the European Economic Area. See the <a href="https://privacycenter.instagram.com/policy/">Meta Privacy Policy</a>.',
    ],
    terms: [
      "Publishing to Instagram",
      'Connect only professional profiles you have permission to manage. Make sure you have the rights to the captions, photos, videos and music you use. The <a href="https://help.instagram.com/581066165581870">Instagram Terms of Use</a> apply.',
      "Check the profile, files and time before confirming. Approving a post authorizes LoroPost to send it to Instagram at the time you choose. Paused deliveries, expired access or processing by Meta can delay or prevent publication. Check the result before retrying.",
    ],
    deletion: `In <strong>Connections</strong>, find your Instagram profile and choose <strong>Disconnect</strong>. LoroPost deletes the local credential, profile photo, synced profile and metrics. To revoke access at Meta, remove LoroPost from the connected apps or business integrations of the account you used to authorize access. Manage your original uploads in LoroPost and existing Instagram posts separately. You can also request deletion at ${contact} and include your @username.`,
  };
}
export function tiktokInboxCopy(locale: Locale, contact: string): Record<PolicyPage, Section> {
  if (locale === "es")
    return {
      privacy: [
        "Tu cuenta de TikTok",
        `Si decides conectar TikTok, autorizas a LoroPost a consultar tu identificador de cuenta, nombre, foto y estadísticas de seguidores, vídeos y «me gusta». Para mostrar la evolución de tu cuenta consultamos también los identificadores, títulos, fechas, enlaces, miniaturas, visualizaciones, comentarios, «me gusta» y veces que se han compartido tus vídeos públicos recientes. Esto puede incluir vídeos publicados fuera de LoroPost.`,
        `Guardamos las credenciales de acceso cifradas. Tu contraseña de TikTok se queda en TikTok. Mientras la cuenta esté conectada, sincronizamos el perfil y las métricas para mostrarlos en el panel. Eliminamos las miniaturas del perfil y de los vídeos tras 29 días sin actualizarse. Solo enviamos un vídeo a tu bandeja de TikTok cuando apruebas el envío. Para publicar tienes que terminar el proceso en TikTok.`,
        `TikTok recibe las solicitudes de acceso, las consultas y los archivos que apruebas. Puede tratar datos fuera del Espacio Económico Europeo. Consulta la <a href="https://www.tiktok.com/legal/page/eea/privacy-policy/es">política de privacidad de TikTok</a>. Puedes retirar el permiso desde TikTok o desconectar la cuenta en el panel. Para solicitar el borrado de otros datos de esta instalación, escribe a ${contact}.`,
      ],
      terms: [
        "Borradores de TikTok",
        `Solo puedes conectar cuentas que tengas permiso para gestionar y enviar vídeos para los que tengas los derechos necesarios. Consulta los <a href="https://www.tiktok.com/legal/page/eea/terms-of-service/es">Términos de servicio de TikTok</a>. Conectar una cuenta permite consultar el perfil, las estadísticas y los vídeos públicos. La conexión por sí sola no envía contenido.`,
        `Al confirmar un envío autorizas a LoroPost a transferir el vídeo a tu bandeja de TikTok en el momento elegido. La hora programada corresponde a la transferencia. Abre la notificación de TikTok, revisa el contenido y la audiencia y decide si quieres publicarlo. Puedes cancelar un envío pendiente en LoroPost. Si TikTok ya recibió el vídeo, debes gestionarlo allí.`,
      ],
    };
  return {
    privacy: [
      "Your TikTok account",
      `If you choose to connect TikTok, you allow LoroPost to read your account ID, display name, profile photo and follower, video and like counts. To show how your account performs over time, we also read the IDs, titles, dates, links, thumbnails, views, comments, likes and shares of your recent public videos. These may include videos posted outside LoroPost.`,
      `We encrypt the access credentials we store. Your TikTok password stays with TikTok. While the account is connected, we sync your profile and metrics to display them in the dashboard. We delete profile and video thumbnails after 29 days without a refresh. We only transfer a video to your TikTok inbox when you approve the transfer. Publishing requires a separate step in TikTok.`,
      `TikTok receives authorization requests, data queries and the files you approve. It may process data outside the European Economic Area. See <a href="https://www.tiktok.com/legal/page/eea/privacy-policy/en">TikTok’s Privacy Policy</a>. You can revoke access in TikTok or disconnect the account in the dashboard. To request deletion of other data in this installation, contact ${contact}.`,
    ],
    terms: [
      "TikTok drafts",
      `Only connect accounts you have permission to manage and send videos you have the right to use. See <a href="https://www.tiktok.com/legal/page/eea/terms-of-service/en">TikTok’s Terms of Service</a>. Connecting allows LoroPost to read your profile, statistics and public videos. Connecting alone does not send any content.`,
      `When you confirm a transfer, you authorize LoroPost to send the video to your TikTok inbox at the time you choose. The schedule controls the transfer time. Open the TikTok notification, review the content and audience, and decide whether to publish. You can cancel a pending transfer in LoroPost. Once TikTok receives the video, manage it there.`,
    ],
  };
}

export function policyCopy(
  locale: Locale,
  operator: string,
  contact: string,
  host: string,
  tiktokInbox = false,
  comments = false,
): Record<PolicyPage, Section[]> {
  if (locale === "es")
    return {
      privacy: [
        [
          "Quién gestiona el panel",
          `${operator} gestiona la instalación privada de LoroPost en ${host}. Puedes escribir a ${contact} para cualquier consulta sobre tus datos. Esta política solo se aplica a esta instalación. Cada operador de una instalación propia de LoroPost gestiona sus datos.`,
        ],
        [
          "Qué datos utiliza LoroPost",
          `Para identificarnos y proteger la cuenta guardamos el correo de acceso, un verificador de contraseña, los datos necesarios para la autenticación en dos pasos si se activa, las sesiones y un registro de actividad y de aceptación de las políticas. La infraestructura puede procesar la dirección IP y datos técnicos de las solicitudes para prestar el servicio y detectar errores o abusos.`,
          `Guardamos los vídeos que subes, títulos, descripciones, ajustes de visibilidad, canales seleccionados, horarios y resultados de los envíos. LoroPost utiliza los servicios de la API de YouTube. Al autorizar el acceso, Google proporciona credenciales OAuth, que guardamos cifradas, y datos del canal que selecciones. LoroPost no recibe tu contraseña de Google.`,
          `El permiso de lectura permite identificar tu canal y consultar sus vídeos, con título, fecha, miniatura y contadores. El de analítica permite mostrar estadísticas como visualizaciones, minutos vistos y duración media. El de subida permite enviar los archivos y metadatos que apruebes a YouTube. La sincronización periódica puede incluir vídeos que publicaste fuera de LoroPost. Conectar un canal no publica un vídeo.`,
          ...(comments ? [commentsCopy(locale, "YouTube")] : []),
        ],
        [
          "Para qué y con quién se comparten",
          `La autorización de Google es voluntaria. Usamos los datos de YouTube con tu consentimiento para mostrar el canal, publicar lo que apruebes y presentar sus estadísticas. Puedes retirarlo cuando quieras. Usamos los datos necesarios para prestarte el servicio que solicitas y, por nuestro interés legítimo en proteger la instalación, mantener controles de seguridad. No vendemos datos de Google, no los usamos para publicidad ni para entrenar modelos de inteligencia artificial. No tomamos decisiones automatizadas con efectos jurídicos sobre ti.`,
          `Railway aloja los servicios, la base de datos y el almacenamiento privado de esta instalación en Europa. Google y YouTube procesan las autorizaciones, consultas y subidas. Los proveedores pueden tratar datos fuera del Espacio Económico Europeo. Consulta las <a href="https://railway.com/legal/dpa">condiciones de tratamiento de Railway</a> y la <a href="https://policies.google.com/privacy?hl=es">política de privacidad de Google</a>. Puedes pedir información sobre las garantías aplicables escribiendo al contacto anterior.`,
          `El propietario del panel puede consultar la información de la marca. Si habilitas una integración externa mediante API o MCP, el cliente que autorices podrá recibir los datos y realizar las operaciones permitidas por su clave. Por ejemplo, un asistente con permiso de analítica podrá recibir métricas. Revisa los permisos y las condiciones del cliente antes de autorizarlo. Puedes retirar su acceso en Ajustes. La información que subas a YouTube será visible según la audiencia que elijas.`,
        ],
        [
          "Cookies y almacenamiento del navegador",
          `El panel utiliza una cookie de sesión de hasta 12 horas y otra de hasta un año que reconoce el navegador en el que ya iniciaste sesión, para que los intentos de terceros no te bloqueen el acceso. Si eliges idioma o tema, guarda cookies de preferencias de hasta un año. El navegador recuerda la última marca en almacenamiento local hasta que cambies de marca o borres esos datos. La web pública no necesita la cookie de sesión. Esta instalación no incorpora publicidad de terceros.`,
        ],
        [
          "Cuánto tiempo conservamos los datos",
          `Mientras la conexión esté activa, LoroPost actualiza periódicamente los datos del canal. Elimina las observaciones de YouTube, las miniaturas y las referencias remotas que llevan más de 29 días sin actualizarse o confirmarse. Un informe puede abarcar un periodo histórico más largo porque se vuelve a consultar a YouTube.`,
          `Tus archivos originales, textos y programación se conservan hasta que los elimines o dejen de ser necesarios para gestionar el servicio. Los registros internos de seguridad, actividad y aceptación se conservan mientras sean necesarios para proteger el panel y acreditar las operaciones. Una desconexión no borra los vídeos que ya están en YouTube.`,
        ],
        [
          "Cómo borrar tus datos",
          ...(tiktokInbox
            ? [
                `En <strong>Conexiones</strong>, busca tu cuenta en el bloque de TikTok y pulsa <strong>Desconectar</strong>. LoroPost retira el acceso y elimina la foto, el perfil sincronizado y las métricas de esa cuenta. Los archivos que subiste a LoroPost se gestionan por separado. Desconectar la cuenta no elimina los borradores ni los vídeos que ya recibió TikTok.`,
              ]
            : []),
          `En <strong>Conexiones</strong>, selecciona el canal y elige <strong>Desconectar</strong> para retirar el acceso de esta instalación y borrar sus datos sincronizados. También puedes revocar el permiso desde las <a href="https://security.google.com/settings/security/permissions">opciones de seguridad de Google</a>. Revisa las publicaciones y las programaciones que ya haya recibido YouTube directamente en YouTube Studio.`,
          `Con o sin acceso al panel, puedes pedir el borrado en ${contact}. Indica el canal y qué deseas eliminar. Verificaremos que controlas la cuenta sin pedir contraseñas ni códigos. Trataremos las solicitudes de borrado de datos de YouTube y las desconexiones desde la aplicación lo antes posible y en un máximo de siete días naturales. Si retiras el permiso directamente en Google, eliminaremos los datos obtenidos mediante esa autorización en un máximo de 30 días naturales. Aplicaremos las bajas a las copias gestionadas y excluiremos los datos eliminados de cualquier restauración.`,
        ],
        [
          "Tus derechos",
          `Escribe a ${contact} para solicitar acceso, rectificación, supresión, limitación, oposición o portabilidad cuando corresponda. Retirar el consentimiento no afecta a los tratamientos anteriores. También puedes reclamar ante la autoridad de protección de datos competente, como la <a href="https://www.aepd.es/">AEPD</a> en España. Si ampliamos los usos de los datos de YouTube, solicitaremos de nuevo tu consentimiento antes de aplicarlos.`,
        ],
      ],
      terms: [
        [
          "Acceso a la instalación",
          `Estas condiciones regulan el uso autorizado del panel privado de ${operator} en ${host}. Para usarlo debes aceptar estas condiciones y la política de privacidad. Solo puedes conectar canales que tengas derecho a administrar. Protege tus credenciales y limita los permisos de cualquier cliente externo que conectes.`,
        ],
        [
          "Uso de YouTube",
          `Al utilizar las funciones de YouTube de LoroPost aceptas las <a href="https://www.youtube.com/t/terms">Condiciones del Servicio de YouTube</a>. Respeta también las <a href="https://www.youtube.com/howyoutubeworks/community-guidelines/">Normas de la Comunidad</a>. Solo sube material para el que tengas los derechos y los consentimientos necesarios. Respeta la privacidad de las demás personas.`,
        ],
        [
          tiktokInbox ? "Revisión y programación en YouTube" : "Revisión y programación",
          `Antes de aprobar un envío, revisa el canal, el vídeo, el título, la audiencia, la visibilidad y la hora con su zona horaria. Al confirmar una publicación autorizas a LoroPost a transferir a YouTube el archivo y los detalles elegidos, en ese momento o según el horario aprobado. Conservas tus derechos sobre el material. La programación puede verse afectada por cambios de permisos, cuotas o interrupciones. Comprueba el resultado en YouTube antes de repetir un envío incierto.`,
        ],
        [
          "Cancelar o dejar de usar el servicio",
          `Cancela las tareas locales pendientes en LoroPost. Si YouTube ya recibió un envío o una programación, compruébalo y gestiónalo allí. Desconectar el canal o cerrar la sesión no retira publicaciones ya realizadas. Para solicitar el cierre del acceso o resolver una incidencia, escribe a ${contact}.`,
        ],
      ],
    };
  return {
    privacy: [
      [
        "Who runs this dashboard",
        `${operator} runs the private installation of LoroPost at ${host}. Contact ${contact} with any questions about your data. This policy applies only to this installation. Operators of other self-hosted installations manage their own data.`,
      ],
      [
        "What LoroPost uses",
        `To identify you and protect your account we store your sign-in email, a password verifier, the information needed for two-step authentication if enabled, sessions, activity records and policy acceptances. Hosting infrastructure may process your IP address and technical request information to operate the service and detect errors or abuse.`,
        `We store your uploads, titles, descriptions, visibility settings, chosen channels, schedules and delivery results. LoroPost uses YouTube API Services. When you authorize access, Google provides OAuth credentials, which we encrypt in storage, and data about the channel you select. LoroPost never receives your Google password.`,
        `Read access lets LoroPost identify your channel and retrieve its videos with their title, date, thumbnail and counters. Analytics access lets us display views, watch time and average view duration. Upload access lets us send approved files and metadata to YouTube. Periodic synchronization can include videos you published outside LoroPost. Connecting a channel does not publish any video.`,
        ...(comments ? [commentsCopy(locale, "YouTube")] : []),
      ],
      [
        "Why we use data and who receives it",
        `Google authorization is optional. We use YouTube data with your consent to display the channel, publish items you approve and show analytics. You may withdraw consent at any time. We process the data necessary to provide the service you request and maintain security controls based on our legitimate interest in protecting the installation. We do not sell Google data or use it for advertising or AI model training. We do not make automated decisions with legal effects on you.`,
        `Railway hosts the services, database and private storage for this installation in Europe. Google and YouTube process authorization, queries and uploads. Providers may process data outside the European Economic Area. See <a href="https://railway.com/legal/dpa">Railway’s data processing terms</a> and the <a href="https://policies.google.com/privacy?hl=en">Google Privacy Policy</a>. Contact us for details about applicable safeguards.`,
        `The dashboard owner can view information for the brand. If you connect an external API or MCP client, it can receive data and perform actions permitted by the key you authorize. For example, an assistant with analytics access can receive metrics. Check the client’s permissions and terms before you allow access. You can revoke access under Settings. Content sent to YouTube is visible according to the audience you select.`,
      ],
      [
        "Cookies and browser storage",
        `The dashboard uses a session cookie lasting up to 12 hours and another lasting up to one year that recognizes a browser you have already signed in with, so other people's attempts cannot lock you out. If selected, language and theme preferences use cookies lasting up to one year. Local storage remembers the last brand until you switch brands or clear that data. The public website does not need your session cookie. This installation does not serve third-party ads.`,
      ],
      [
        "How long we keep data",
        `LoroPost periodically refreshes connected channel data. It removes YouTube observations, thumbnails and remote references that have gone more than 29 days without a refresh or confirmation. Reports can cover a longer period because the application queries YouTube again.`,
        `We keep your original files, text and schedules until you remove them or they are no longer needed to manage the service. We keep security, activity and acceptance records for as long as needed to protect the dashboard and document operations. Disconnecting does not delete videos already on YouTube.`,
      ],
      [
        "How to delete your data",
        ...(tiktokInbox
          ? [
              `In <strong>Connections</strong>, find your account under TikTok and choose <strong>Disconnect</strong>. LoroPost removes access and deletes the account’s photo, synced profile and metrics. Files you uploaded to LoroPost are managed separately. Disconnecting does not delete drafts or videos TikTok has already received.`,
            ]
          : []),
        `Go to <strong>Connections</strong>, select the channel and choose <strong>Disconnect</strong> to remove this installation’s access and delete synced data. You can also revoke access in your <a href="https://security.google.com/settings/security/permissions">Google security settings</a>. Review any uploads and schedules already received by YouTube in YouTube Studio.`,
        `With or without dashboard access, you can request deletion at ${contact}. Specify the channel and what you want deleted. We will verify that you control the account without asking for passwords or codes. We will handle YouTube data deletion requests and in-app disconnections as soon as possible and within seven calendar days. If you revoke permission directly in Google, we will delete data obtained under that authorization within 30 calendar days. We will apply deletions to managed copies and exclude erased data from any restoration.`,
      ],
      [
        "Your rights",
        `Contact ${contact} to request access, correction, erasure, restriction or portability, or to object to processing where applicable. Withdrawing consent does not affect earlier processing. You may also file a complaint with the appropriate data protection authority, such as the <a href="https://www.aepd.es/">AEPD</a> in Spain. We will ask for fresh consent before expanding the purposes for which we use YouTube data.`,
      ],
    ],
    terms: [
      [
        "Access to the installation",
        `These terms apply to authorized use of the private ${operator} dashboard at ${host}. You must agree to these terms and the privacy policy before using it. Only connect channels you are entitled to manage. Protect your credentials and limit any access you grant external clients.`,
      ],
      [
        "Using YouTube",
        `By using the YouTube features in LoroPost, you agree to be bound by the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>. You must also follow the <a href="https://www.youtube.com/howyoutubeworks/community-guidelines/">Community Guidelines</a>. Upload only content for which you have the necessary rights and permissions. Respect other people’s privacy.`,
      ],
      [
        tiktokInbox ? "YouTube review and scheduling" : "Review and scheduling",
        `Check the channel, video, title, audience, visibility, time and time zone before approving a delivery. Confirming a post authorizes LoroPost to send the selected file and details to YouTube immediately or on the approved schedule. You retain your rights to your material. Changes to permissions, quota limits and outages can affect delivery. Check YouTube before retrying an upload with an uncertain result.`,
      ],
      [
        "Cancellation and account closure",
        `Cancel pending local tasks in LoroPost. If YouTube already received an upload or schedule, review and manage it there. Disconnecting or signing out does not remove published content. To close access or report an issue, contact ${contact}.`,
      ],
    ],
  };
}
