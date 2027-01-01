import type { Network } from "@loro/contracts/index";
import type { Language } from "../common";

type ActionLink = { label: string; href: string };
type Task = { title: string; body: string; links?: ActionLink[] };
export type GuideContent = {
  label: string;
  intro: string;
  account: string;
  accountHint: string;
  access: string;
  console: ActionLink;
  docs: string;
  tasks: Task[];
  oauth: string;
  webhook?: string;
  scopeHelp: string;
  idName: string;
  secretName: string;
  findKeys: string;
  authorize: string;
  trouble: string;
  troubleLink?: ActionLink;
};

export const instagramInvites = "https://www.instagram.com/accounts/manage_access/";

export function guideContent(
  network: Network,
  language: Language,
  directPost: boolean,
  unified = false,
): GuideContent {
  const text = (en: string, es: string) => (language === "es" ? es : en);
  const meta = { label: "Meta for Developers", href: "https://developers.facebook.com/apps/" };
  const testerInvites = {
    label: text("Open Instagram tester invites", "Abrir invitaciones de Instagram"),
    href: instagramInvites,
  };
  switch (network) {
    case "instagram":
      if (unified)
        return {
          label: text("Professional account", "Cuenta profesional"),
          intro: text(
            "Connect a Business or Creator profile through Meta Unified Login.",
            "Vincula un perfil de empresa o creador con el acceso unificado de Meta.",
          ),
          account: text("An Instagram professional profile", "Un perfil profesional de Instagram"),
          accountHint: text(
            "Use a Business or Creator profile. You can switch in Instagram before connecting. A Facebook Page is optional.",
            "Usa una cuenta de empresa o creador. Puedes hacer el cambio en Instagram antes de conectar. La página de Facebook es opcional.",
          ),
          access: text(
            "Access to Meta for Developers, the business portfolio that will manage the app and the Instagram account you’ll use for testing.",
            "Acceso a Meta for Developers, al portfolio empresarial que gestionará la aplicación y al perfil de Instagram que usarás para las pruebas.",
          ),
          console: meta,
          docs: "https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started",
          tasks: [
            {
              title: text("Choose your Meta app", "Elige tu aplicación de Meta"),
              body: text(
                "Open My Apps. Select an existing app or click Create App. Choose the Instagram use case, name your app and add a contact email.",
                "Abre Mis aplicaciones. Selecciona una existente o pulsa Crear aplicación. Elige el caso de uso de Instagram, añade un nombre y un correo de contacto.",
              ),
            },
            {
              title: text("Choose the business portfolio", "Elige el portfolio empresarial"),
              body: text(
                "In Use cases, customize Instagram and open API setup with Unified login. If Meta asks for a portfolio, choose or create one for the business that will manage the entire app.",
                "En Casos de uso, personaliza Instagram y abre API setup with Unified login. Si Meta pide un portfolio, elige o crea el del negocio que gestionará toda la aplicación.",
              ),
            },
            {
              title: text("Enable the three permissions", "Activa los tres permisos"),
              body: text(
                "Under Permissions and features, add the profile, publishing and insights permissions listed in the next step. Check that each is ready for testing.",
                "En Permisos y funciones, añade los permisos de perfil, publicación y estadísticas que verás en el siguiente paso. Comprueba que los tres estén listos para pruebas.",
              ),
            },
            {
              title: text("Create a custom configuration", "Crea una configuración personalizada"),
              body: text(
                "Under Facebook Login for Business → Configurations, choose General, skip optional products and select a 60-day system user token. Require only Instagram accounts. Select the three permissions and check for the Instagram Login Compatible label.",
                "En Facebook Login for Business → Configuraciones, elige General, omite productos opcionales y selecciona usuario de sistema con 60 días. Marca solo Cuenta de Instagram como obligatoria. Elige los tres permisos y comprueba la etiqueta Compatible con Instagram Login.",
              ),
            },
            {
              title: text("Invite the test account", "Invita a la cuenta de prueba"),
              body: text(
                "In App roles, invite the exact @username as an Instagram Tester. Open the link below with that profile, even if you get no notification. Choose Tester invites, check the app name (it may end in -IG) and select Accept.",
                "En Roles de la aplicación, invita al @usuario exacto como probador de Instagram. Abre el enlace con ese perfil aunque no recibas ningún aviso. En Invitaciones para evaluadores, comprueba el nombre de la aplicación (puede terminar en «-IG») y pulsa Aceptar.",
              ),
              links: [testerInvites],
            },
          ],
          oauth: text(
            "In Unified login, select your configuration and register the Instagram redirect URL below. Keep any existing redirects.",
            "En Unified login, elige tu configuración y registra esta URL de retorno de Instagram. Conserva los demás retornos.",
          ),
          webhook: text(
            "Use this URL for deauthorization and data deletion in Facebook Login for Business settings. Both products can share one callback.",
            "Usa esta URL para desautorización y eliminación de datos en los ajustes de Facebook Login for Business. Ambos productos pueden compartirla.",
          ),
          scopeHelp: text(
            "Add only these three permissions. The default configuration can request advertising, messaging and moderation access.",
            "Añade solo estos tres permisos. La configuración predeterminada puede pedir acceso a publicidad, mensajes y moderación.",
          ),
          idName: "Meta App ID",
          secretName: "Meta App Secret",
          findKeys: text(
            "Get the Meta app ID and secret from App settings → Basic. Copy the configuration ID from Facebook Login for Business → Configurations. Legacy Instagram Login uses its own credentials and leaves INSTAGRAM_CONFIG_ID blank.",
            "Busca el ID y el secreto de Meta en Configuración de la aplicación → Básica. Copia el ID de configuración de Facebook Login for Business → Configuraciones. El antiguo Instagram Login usa credenciales propias y deja INSTAGRAM_CONFIG_ID vacío.",
          ),
          authorize: text(
            "Choose Connect and select your account type. For a test app, accept the invitation first. In Meta, choose Continue with Instagram. If asked, select the portfolio that owns the profile. Share only that account and check the @username and brand before confirming in LoroPost.",
            "Pulsa Conectar y elige el tipo de cuenta. Si la aplicación está en pruebas, acepta antes la invitación. En Meta, elige Continuar con Instagram. Si Meta lo pide, elige el portfolio del perfil. Comparte solo esa cuenta y comprueba el @usuario y la marca antes de confirmar en LoroPost.",
          ),
          trouble: text(
            "No notification? Sign in as the invited profile and check Tester invites under Apps and websites. If the invite is already accepted, check the portfolio and configuration ID. Reconnect before the 60-day authorization expires.",
            "¿No te llegó nada? Entra con el perfil invitado y abre Aplicaciones y sitios web → Invitaciones para evaluadores. Si ya pone «Autorizado por ti», revisa el portfolio y el ID de configuración. Vuelve a conectar antes de que venza el acceso de 60 días.",
          ),
          troubleLink: testerInvites,
        };
      return {
        label: text("Professional account", "Cuenta profesional"),
        intro: text(
          "Connect a Business or Creator profile through Instagram Login.",
          "Vincula un perfil de empresa o creador con Instagram Login.",
        ),
        account: text("An Instagram professional profile", "Un perfil profesional de Instagram"),
        accountHint: text(
          "Use a Business or Creator profile. You can switch in Instagram before connecting. A Facebook Page is optional.",
          "Usa una cuenta de empresa o creador. Puedes hacer el cambio en Instagram antes de conectar. La página de Facebook es opcional.",
        ),
        access: text(
          "Access to Meta for Developers and the Instagram account you’ll use for testing.",
          "Acceso a Meta for Developers y a la cuenta de Instagram que usarás para las pruebas.",
        ),
        console: meta,
        docs: "https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login/",
        tasks: [
          {
            title: text("Choose your Meta app", "Elige tu aplicación de Meta"),
            body: text(
              "Open My Apps. Select an existing app or click Create App. Choose the Instagram use case, name your app and add a contact email.",
              "Abre Mis aplicaciones. Selecciona una existente o pulsa Crear aplicación. Elige el caso de uso de Instagram, añade un nombre y un correo de contacto.",
            ),
          },
          {
            title: text("Set up Instagram Login", "Configura Instagram Login"),
            body: text(
              "In the Instagram product, open API setup with Instagram login. Choose Set up Instagram business login and open Business login settings.",
              "En el producto Instagram, entra en Configuración de la API con inicio de sesión de Instagram. Abre la configuración del inicio de sesión para empresas.",
            ),
          },
          {
            title: text("Add a test profile", "Añade un perfil de prueba"),
            body: text(
              "Add your professional account to the app. If Meta requests a tester invitation, open the link with that profile and check Tester invites even if you get no notification. Verify the app name before accepting. Other customers’ accounts may require Advanced Access.",
              "Añade tu cuenta profesional a la aplicación. Si Meta pide una invitación de prueba, abre el enlace con ese perfil y consulta Invitaciones para evaluadores aunque no te llegue ningún aviso. Comprueba el nombre de la aplicación antes de aceptar. Para cuentas de terceros, revisa el acceso avanzado.",
            ),
            links: [testerInvites],
          },
        ],
        oauth: text(
          "Paste this into Valid OAuth Redirect URIs in Instagram business login settings.",
          "Pega esta dirección en URI de redireccionamiento de OAuth válidos del inicio de sesión de Instagram para empresas.",
        ),
        webhook: text(
          "Use this same URL for both the deauthorization callback and the data deletion request callback.",
          "Usa esta misma URL en los campos de desautorización y de solicitudes de eliminación de datos.",
        ),
        scopeHelp: text(
          "Check these permissions for profile access, publishing and insights in your Instagram use case.",
          "Revisa estos permisos de perfil, publicación y estadísticas en el caso de uso de Instagram.",
        ),
        idName: "Instagram App ID",
        secretName: "Instagram App Secret",
        findKeys: text(
          "In Instagram → API setup with Instagram login, copy the Instagram product’s own ID and secret.",
          "En Instagram → Configuración de la API con inicio de sesión de Instagram, copia el ID y el secreto específicos del producto Instagram.",
        ),
        authorize: text(
          "Sign in to the professional profile, allow the requested permissions and confirm the @username when you return.",
          "Entra con el perfil profesional, revisa los permisos y confirma el @usuario al volver.",
        ),
        trouble: text(
          "Wrong profile? Check that you accepted the tester invitation and used the Instagram credentials. Sign in again with the correct account.",
          "¿Aparece otro perfil? Revisa la invitación de prueba y las credenciales de Instagram. Vuelve a entrar con la cuenta correcta.",
        ),
        troubleLink: testerInvites,
      };
    case "facebook":
      return {
        label: text("Facebook Page", "Página de Facebook"),
        intro: text(
          "Choose one or more Pages you manage and allow LoroPost to publish to them.",
          "Elige una o varias páginas que administras y concede a LoroPost permiso para publicar en ellas.",
        ),
        account: text("A Page you can publish to", "Una página en la que puedas publicar"),
        accountHint: text(
          "Sign in with the Facebook profile that manages the Page. Your Page is the destination. Personal timelines are unsupported.",
          "Entra con el perfil de Facebook que administra la página. El destino será la página. Los perfiles personales quedan fuera de esta integración.",
        ),
        access: text(
          "A Meta developer account and permission to create content on the Page.",
          "Una cuenta de desarrollador de Meta y permiso para crear contenido en la página.",
        ),
        console: meta,
        docs: "https://developers.facebook.com/docs/pages-api/posts/",
        tasks: [
          {
            title: text("Choose the Pages use case", "Elige el caso de uso de Páginas"),
            body: text(
              "In My Apps, open or create your Meta app. Under Use cases, customize Manage everything on your Page. If you also use Instagram, keep its existing configuration.",
              "En Mis aplicaciones, abre o crea tu aplicación de Meta. En Casos de uso, personaliza Gestionar todo en tu página. Si usas Instagram, conserva su configuración.",
            ),
          },
          {
            title: text("Check four permissions", "Comprueba los cuatro permisos"),
            body: text(
              "In Permissions and features, check pages_show_list, pages_read_engagement, pages_manage_posts and read_insights. Add any missing permissions and check that all four are ready for testing.",
              "En Permisos y funciones, revisa pages_show_list, pages_read_engagement, pages_manage_posts y read_insights. Añade los que falten y comprueba que los cuatro estén listos para pruebas.",
            ),
          },
          {
            title: text("Create a Page configuration", "Crea una configuración para páginas"),
            body: text(
              "In Facebook Login for Business → Configurations, create a General configuration. Skip optional products, choose User access token and select only the four Page permissions. Save its configuration ID separately from Instagram.",
              "En Facebook Login for Business → Configuraciones, crea una configuración General. Omite los productos opcionales, elige Token de acceso de usuario y marca solo los cuatro permisos de páginas. Guarda el ID de configuración por separado del de Instagram.",
            ),
          },
          {
            title: text("Check Page access", "Revisa el acceso a la página"),
            body: text(
              "In testing, sign in with a Facebook profile that has an app role and can create content and view insights on the Page. Other users may need Advanced Access and app review.",
              "En pruebas, entra con un perfil de Facebook que tenga un rol en la aplicación y pueda crear contenido y ver estadísticas en la página. Para otros usuarios, comprueba los requisitos de acceso avanzado y revisión.",
            ),
          },
        ],
        oauth: text(
          "In Facebook Login for Business → Settings, enable client and web OAuth login. Add this exact valid redirect URI and keep any Instagram redirect.",
          "En Facebook Login for Business → Configuración, activa el inicio de sesión OAuth de cliente y web. Añade esta URI de retorno exacta y conserva la de Instagram.",
        ),
        webhook: text(
          "Use this URL for deauthorization and data deletion. An app shared with Instagram Unified Login uses one callback for both.",
          "Usa esta URL para desautorización y eliminación de datos. Una aplicación compartida con Instagram Unified Login usa un único retorno para las dos redes.",
        ),
        scopeHelp: text(
          "Page post management covers creating, editing and deleting posts. Connecting does not publish or edit anything. You can leave messaging, ads and business management unchecked.",
          "Gestionar publicaciones permite crearlas, editarlas y borrarlas. Al conectar, LoroPost no publica ni modifica nada. Deja sin marcar mensajería, publicidad y gestión empresarial.",
        ),
        idName: "Meta App ID",
        secretName: "Meta App Secret",
        findKeys: text(
          "Find the app ID and secret in App settings → Basic. Copy the Page configuration ID from Facebook Login for Business → Configurations. Only existing standard Facebook Login setups can omit the configuration ID.",
          "Busca el ID de aplicación y el secreto en Configuración de la aplicación → Básica. Copia el ID de páginas de Facebook Login for Business → Configuraciones. Si ya usas el inicio de sesión clásico de Facebook, puedes omitir el ID de configuración.",
        ),
        authorize: text(
          "Sign in with the profile that manages the Pages. In Meta, keep access to the Pages you already use. Back in LoroPost, check the Pages you want to connect to this brand and confirm once.",
          "Entra con el perfil que administra las páginas. En Meta, mantén el acceso a las que ya usas. Al volver a LoroPost, marca las que quieras conectar a esta marca y confirma una sola vez.",
        ),
        trouble: text(
          "Page missing? Check your Page tasks, app role and business portfolio. Under Connections, choose “Missing a Facebook Page?” and use the ID from Page transparency. Keep existing Pages selected when editing access. If login fails, check the exact redirect URI and configuration ID.",
          "Revisa tus tareas, tu rol en la aplicación y el portfolio empresarial. En Conexiones, abre «¿Falta una página de Facebook?» y usa el ID de Transparencia de la página. Al editar el acceso, mantén marcadas las páginas que usas. Si falla el inicio, comprueba el retorno y el ID de configuración.",
        ),
      };
    case "youtube":
      return {
        label: text("YouTube channel", "Canal de YouTube"),
        intro: text(
          "Let your channel share upload access and analytics through Google OAuth.",
          "Autoriza la subida de vídeos y la consulta de estadísticas del canal con Google OAuth.",
        ),
        account: text(
          "A Google account with a YouTube channel",
          "Una cuenta de Google con canal de YouTube",
        ),
        accountHint: text(
          "Connect one channel at a time. For another channel, use Add account under YouTube. Keep the channels you already connected.",
          "Conecta un canal en cada autorización. Para vincular otro, usa Añadir cuenta en el bloque de YouTube. Puedes conservar los canales anteriores.",
        ),
        access: text(
          "Access to a Google Cloud project, plus public privacy and terms pages for your installation.",
          "Acceso a un proyecto de Google Cloud y páginas públicas de privacidad y condiciones de tu instalación.",
        ),
        console: {
          label: "Google Cloud",
          href: "https://console.cloud.google.com/projectselector2/home/dashboard",
        },
        docs: "https://developers.google.com/youtube/v3/guides/auth/server-side-web-apps",
        tasks: [
          {
            title: text("Enable both APIs in one project", "Activa las dos API en el mismo proyecto"),
            body: text(
              "Create or select a Google Cloud project. Open each API below, check the project name and click Enable.",
              "Crea o selecciona un proyecto de Google Cloud. Abre cada API, comprueba el nombre del proyecto y pulsa Habilitar.",
            ),
            links: [
              {
                label: "YouTube Data API v3",
                href: "https://console.cloud.google.com/apis/library/youtube.googleapis.com",
              },
              {
                label: "YouTube Analytics API",
                href: "https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com",
              },
            ],
          },
          {
            title: text("Configure consent", "Configura el consentimiento"),
            body: text(
              "In Google Auth Platform, complete Branding. For an external app in Testing, open Audience → Test users → Add users. Add the Google email that manages each channel. Several channels can share a Google account.",
              "En Google Auth Platform, completa la información de marca. Para una aplicación externa en pruebas, abre Público → Usuarios de prueba → Añadir usuarios. Añade el correo de Google que gestiona cada canal. Varios canales pueden compartir un correo.",
            ),
            links: [
              { label: "Google Auth Platform", href: "https://console.cloud.google.com/auth/branding" },
              {
                label: text("Test users", "Usuarios de prueba"),
                href: "https://console.cloud.google.com/auth/audience",
              },
            ],
          },
          {
            title: text("Create the web client", "Crea el cliente web"),
            body: text(
              "Go to Clients → Create client → Web application. Keep this window open for the redirect URI.",
              "Ve a Clientes → Crear cliente → Aplicación web. Deja la ventana abierta para añadir la URI de redirección.",
            ),
            links: [
              {
                label: text("OAuth clients", "Clientes de OAuth"),
                href: "https://console.cloud.google.com/auth/clients",
              },
            ],
          },
        ],
        oauth: text(
          "Paste under Authorized redirect URIs in your web client, then save. JavaScript origins are a separate field.",
          "Pega esta dirección en URI de redireccionamiento autorizados del cliente web y guarda. Los orígenes de JavaScript tienen un campo distinto.",
        ),
        scopeHelp: text(
          "Under Data Access in Google Auth Platform, add the scopes below. Native scheduling adds the video update scope.",
          "En Acceso a datos de Google Auth Platform, añade los permisos indicados. La programación nativa añade el permiso de actualización de vídeos.",
        ),
        idName: "Client ID",
        secretName: "Client Secret",
        findKeys: text(
          "Use the ID and secret from the web client in Google Auth Platform → Clients. Save the secret securely when Google displays it.",
          "Usa el ID y el secreto del cliente web de Google Auth Platform → Clientes. Guarda el secreto de forma segura cuando Google lo muestre.",
        ),
        authorize: text(
          "Review any updated policies in Connections, then choose the Google account and channel. Check the photo and @handle when you return. Repeat Add account for each channel.",
          "Si han cambiado las políticas, revísalas en Conexiones. Elige la cuenta de Google y el canal. Al volver, comprueba la foto y el @usuario. Repite Añadir cuenta por cada canal.",
        ),
        trouble: text(
          "For Google error 403, check the sign-in email under Audience → Test users. For redirect_uri_mismatch, check the exact redirect URI in the web client. YouTube access in external Testing expires after seven days. Reconnect the same channel when needed.",
          "Si Google muestra un 403, revisa el correo en Público → Usuarios de prueba. Si aparece redirect_uri_mismatch, comprueba la URI exacta del cliente web. En pruebas externas, el acceso a YouTube caduca a los siete días. Vuelve a conectar el mismo canal cuando haga falta.",
        ),
      };
    case "tiktok":
      return {
        label: directPost ? "Direct Post" : text("Creator inbox", "Bandeja del creador"),
        intro: directPost
          ? text(
              "Connect an eligible creator using TikTok Direct Post.",
              "Conecta una cuenta de creador apta para Direct Post.",
            )
          : text(
              "Transfer a video to your TikTok inbox, then open TikTok to edit and publish.",
              "Envía el vídeo a tu bandeja de TikTok y termina de editarlo y publicarlo en la aplicación.",
            ),
        account: text("A TikTok developer account", "Una cuenta de TikTok for Developers"),
        accountHint: text(
          "Use Sandbox to test with an authorized target user. Review which products and permissions are available for this app.",
          "Usa Sandbox para probar con un usuario autorizado. Revisa qué productos y permisos están disponibles para la aplicación.",
        ),
        access: directPost
          ? text(
              "Direct Post needs its own approval and explicit creator choices. Review TikTok’s eligibility rules first.",
              "Direct Post requiere permisos propios y decisiones explícitas del creador. Revisa primero los requisitos de TikTok.",
            )
          : text(
              "Start with Upload to TikTok. The creator receives a notification and completes the post on their phone.",
              "Empieza con Upload to TikTok. El creador recibirá una notificación para terminar en el móvil.",
            ),
        console: { label: "TikTok for Developers", href: "https://developers.tiktok.com/portal/apps" },
        docs: directPost
          ? "https://developers.tiktok.com/doc/content-posting-api-get-started"
          : "https://developers.tiktok.com/doc/content-posting-api-get-started-upload-content",
        tasks: [
          {
            title: text("Register a web app", "Registra una aplicación web"),
            body: text(
              "In Manage apps, select or create an app. Choose the owner, add the website and complete the privacy and terms fields.",
              "En Manage apps, elige o crea una aplicación. Selecciona el propietario, añade la web y completa los campos de privacidad y condiciones.",
            ),
          },
          {
            title: text("Add the products", "Añade los productos"),
            body: directPost
              ? text(
                  "Add Login Kit for Web and Content Posting API. Enable Direct Post only for an authorized use case.",
                  "Añade Login Kit para Web y Content Posting API. Activa Direct Post solo si tu caso está autorizado.",
                )
              : text(
                  "In Products, add Login Kit for Web and Content Posting API. Use Upload to TikTok for inbox delivery.",
                  "En Products, añade Login Kit para Web y Content Posting API. Usa Upload to TikTok para enviar a la bandeja.",
                ),
          },
          {
            title: text("Choose your test user", "Elige tu usuario de prueba"),
            body: text(
              "Open the app and select the Sandbox that matches your client key. Under Target users → Add account, sign in with the profile you want to test. Confirm the @username and complete TikTok’s prompts. Repeat for each profile, up to 10 per Sandbox.",
              "Abre la aplicación y elige el Sandbox correspondiente a tu Client key. En Target users → Add account, inicia sesión con la cuenta que vas a probar. Verifica el @usuario y sigue las indicaciones de TikTok. Repite por perfil, hasta 10 por Sandbox.",
            ),
            links: [
              {
                label: text("Sandbox guide", "Guía de Sandbox"),
                href: "https://developers.tiktok.com/docs/en/add-a-sandbox",
              },
            ],
          },
        ],
        oauth: text(
          "In Login Kit → Web, register this exact Redirect URI and save it.",
          "En Login Kit → Web, registra esta dirección exacta en Redirect URI y guarda.",
        ),
        webhook: text(
          "Set the webhook callback for authorization removal to this address.",
          "Configura esta dirección como URL del webhook para la retirada de autorización.",
        ),
        scopeHelp: text(
          "Request the scopes below in Scopes. Sandbox and production have separate approvals and credentials.",
          "Solicita los permisos indicados en Scopes. Sandbox y producción tienen credenciales y autorizaciones independientes.",
        ),
        idName: "Client key",
        secretName: "Client secret",
        findKeys: text(
          "In your app’s Credentials, use the client key as the ID and the client secret as the secret.",
          "En Credentials, usa Client key como identificador y Client secret como secreto.",
        ),
        authorize: text(
          "In Sandbox, confirm the new profile appears in Target users first. Return to LoroPost and sign in to TikTok with that profile. Check the photo and name before confirming. Connecting does not upload a video.",
          "En Sandbox, confirma primero que el nuevo perfil aparece en Target users. Vuelve a LoroPost y entra en TikTok con esa misma cuenta. Revisa la foto y el nombre antes de confirmar. La conexión no sube ningún vídeo.",
        ),
        trouble: text(
          "non_sandbox_target means the signed-in profile is outside this Sandbox. Check the active TikTok account, your Sandbox and its Target users list. Changes can take up to an hour. To connect accounts outside this list, use an approved production app and its credentials.",
          "non_sandbox_target indica que TikTok no reconoce el perfil en este Sandbox. Revisa la sesión de TikTok, el Sandbox y la lista Target users. Un alta puede tardar una hora en aparecer. Para conectar cuentas fuera de la lista, usa una aplicación aprobada en producción y sus credenciales.",
        ),
      };
    case "linkedin":
      return {
        label: text("Profile or company Page", "Perfil o página de empresa"),
        intro: text(
          "Publish to your personal profile, or to the company Pages you administer.",
          "Publica en tu perfil personal o en las páginas de empresa que administras.",
        ),
        account: text("A LinkedIn profile", "Un perfil de LinkedIn"),
        accountHint: text(
          "For company Pages, sign in with a member who is a super admin of the Page.",
          "Para páginas de empresa, entra con una persona que sea superadministradora de la página.",
        ),
        access: text(
          "An app in the LinkedIn developer portal, linked to a company Page that verifies it.",
          "Una aplicación en el portal de desarrollo de LinkedIn, vinculada a una página de empresa que la verifique.",
        ),
        console: { label: "LinkedIn Developers", href: "https://www.linkedin.com/developers/apps" },
        docs: "https://learn.microsoft.com/linkedin/consumer/integrations/self-serve/share-on-linkedin",
        tasks: [
          {
            title: text("Create the app", "Crea la aplicación"),
            body: text(
              "Click Create app, choose a name and link your company Page. A super admin of that Page must open the verification link shown under Settings.",
              "Pulsa Create app, elige un nombre y vincula tu página de empresa. Una persona superadministradora de la página debe abrir el enlace de verificación que aparece en Settings.",
            ),
          },
          {
            title: text("For your personal profile", "Para tu perfil personal"),
            body: text(
              "In Products, request Share on LinkedIn and Sign In with LinkedIn using OpenID Connect. Leave LINKEDIN_PAGES unset. Confirm that your agreement permits scheduled posts before enabling deliveries.",
              "En Products, solicita Share on LinkedIn y Sign In with LinkedIn using OpenID Connect. Deja LINKEDIN_PAGES sin definir. Antes de activar los envíos, confirma que tu acuerdo permite programar publicaciones.",
            ),
            links: [
              {
                label: text("LinkedIn API terms", "Condiciones de la API de LinkedIn"),
                href: "https://www.linkedin.com/legal/l/api-terms-of-use",
              },
            ],
          },
          {
            title: text("For company Pages", "Para páginas de empresa"),
            body: text(
              "Request the Community Management API in a separate app with no other products. LinkedIn reviews each request and only accepts registered organizations. Once approved, set LINKEDIN_PAGES=true on Web and Worker. This also covers your personal profile.",
              "Solicita Community Management API en una aplicación aparte y sin otros productos. LinkedIn revisa cada solicitud y solo acepta entidades registradas. Cuando la aprueben, define LINKEDIN_PAGES=true en Web y Worker. También sirve para tu perfil personal.",
            ),
            links: [
              {
                label: text("Access requirements", "Requisitos de acceso"),
                href: "https://learn.microsoft.com/linkedin/marketing/community-management-app-review",
              },
            ],
          },
        ],
        oauth: text(
          "Paste this address under Auth → OAuth 2.0 settings → Authorized redirect URLs and save.",
          "Pega esta dirección en Auth → OAuth 2.0 settings → Authorized redirect URLs y guarda.",
        ),
        scopeHelp: text(
          "LinkedIn adds these scopes with each product. Check that they appear under Auth.",
          "LinkedIn añade estos permisos con cada producto. Comprueba que aparecen en Auth.",
        ),
        idName: "Client ID",
        secretName: "Primary Client Secret",
        findKeys: text(
          "Copy the Client ID and Primary Client Secret from the Auth tab of your app.",
          "Copia Client ID y Primary Client Secret de la pestaña Auth de tu aplicación.",
        ),
        authorize: text(
          "Sign in to LinkedIn and choose the profile or Page when you return. Check the name before confirming. Connecting does not publish anything.",
          "Entra en LinkedIn y elige el perfil o la página al volver. Comprueba el nombre antes de confirmar. Al conectar no se publica nada.",
        ),
        trouble: text(
          "LinkedIn access lasts 60 days for most apps. Connections shows the renewal date, so reconnect the same account before then. If a Page is missing, check your role on it and LINKEDIN_PAGES. If sign-in fails, compare the exact redirect URL.",
          "El acceso a LinkedIn dura 60 días en la mayoría de aplicaciones. Conexiones muestra la fecha límite: vuelve a conectar la misma cuenta antes. Si falta una página, revisa tu rol en ella y LINKEDIN_PAGES. Si falla el inicio, compara la dirección de retorno exacta.",
        ),
      };
  }
}
