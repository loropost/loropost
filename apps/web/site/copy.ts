export const copy = {
  en: {
    title: "LoroPost — Source-available social media scheduler",
    description:
      "Plan, schedule and track posts for Instagram, Facebook, YouTube and TikTok. Self-host LoroPost and connect your AI assistant through MCP.",
    product: "Product",
    agents: "AI & MCP",
    docs: "Docs",
    app: "Open app",
    changeLanguage: "Leer en español",
    skip: "Skip to content",
    label: "Source-available social scheduler",
    headline: ["Four channels.", "One calendar."],
    summary:
      "Write once, tailor each post to its audience and track how it performs. Keep every brand in a workspace you host yourself.",
    install: "Get started",
    github: "View on GitHub",
    demo: "Product tour",
    sample: "Demo data",
    screens: [
      ["Overview", "The Palm Atlas demo with upcoming posts and delivery status for four channels"],
      ["Calendar", "A calendar of scheduled and published posts for a fictional travel brand"],
      ["Analytics", "Platform and channel filters with 30 days of sample follower data"],
    ],
    details: [
      [
        "A version for each account",
        "Start with one draft. Change the caption, media or cover for each destination before you approve it.",
      ],
      [
        "A schedule you can check",
        "Choose a time zone, review upcoming posts or import up to 50 drafts from a CSV. Retry just the account that failed.",
      ],
      [
        "Numbers with context",
        "Check views, followers and interactions by account. See where a number came from and when it was updated.",
      ],
    ],
    assistantTitle: "Bring your AI assistant.",
    assistantCopy:
      "Connect Codex or another MCP client. Let it read a calendar, prepare drafts or schedule approved posts. Choose the brands, accounts and actions it can access.",
    assistantLink: "Read the MCP guide",
    example: "Example with demo data",
    prompt: "What's scheduled for Palm Atlas today?",
    tool: "Calendar · Read only",
    today: "Today",
    faq: "Common questions",
    questions: [
      [
        "How can I try LoroPost?",
        "Install it locally with Docker Compose and select the four simulated accounts when creating a brand. You’ll get sample posts and 90 days of fictional analytics. No social credentials are needed.",
        "Installation guide",
      ],
      [
        "Can I use it with real accounts?",
        "LoroPost is in development. Real publishing is off by default. Each installation needs provider credentials, permissions and verification. TikTok starts with inbox delivery, so the creator finishes the post in TikTok. Direct Post requires separate access.",
        "Provider requirements",
      ],
      [
        "What does it cost?",
        "LoroPost is source-available under Elastic License 2.0 (ELv2). Self-hosting is free for you or your organization. Hosting costs may apply. Offering a substantial set of its features to third parties as a hosted or managed service, including SaaS, requires separate authorization. The SDK remains under Apache-2.0.",
        "Hosting guide",
      ],
    ],
    license: "License",
    notices: "Third-party notices",
    security: "Security",
  },
  es: {
    title: "LoroPost — Programa tus redes sociales con código disponible",
    description:
      "Planifica, programa y mide tus publicaciones en Instagram, Facebook, YouTube y TikTok. Instala LoroPost en tu servidor y conecta tu asistente de IA por MCP.",
    product: "Producto",
    agents: "IA y MCP",
    docs: "Guías",
    app: "Abrir panel",
    changeLanguage: "Read in English",
    skip: "Saltar al contenido",
    label: "Programador de código disponible",
    headline: ["Cuatro redes.", "Un calendario."],
    summary:
      "Escribe una vez, adapta cada publicación a su público y consulta los resultados. Gestiona todas tus marcas desde tu propio servidor.",
    install: "Cómo empezar",
    github: "Ver en GitHub",
    demo: "Vista previa del producto",
    sample: "Datos de ejemplo",
    screens: [
      [
        "Resumen",
        "Próximas publicaciones de Palm Atlas y estado de las entregas en cuatro redes simuladas",
      ],
      ["Calendario", "Publicaciones programadas y publicadas de una marca de viajes ficticia"],
      ["Analíticas", "Filtros de plataforma y canal con 30 días de datos de ejemplo sobre seguidores"],
    ],
    details: [
      [
        "Una versión para cada cuenta",
        "Empieza con un borrador común. Ajusta el texto, los archivos y la portada para cada destino antes de aprobarlo.",
      ],
      [
        "El calendario bajo control",
        "Elige la zona horaria, revisa los próximos envíos o importa hasta 50 borradores desde un CSV. Si algo falla, reintenta solo esa cuenta.",
      ],
      [
        "Cifras con contexto",
        "Consulta las visualizaciones, los seguidores y las interacciones por cuenta. Cada cifra indica de dónde viene y cuándo se actualizó.",
      ],
    ],
    assistantTitle: "Conecta tu asistente de IA.",
    assistantCopy:
      "Conecta Codex u otro cliente MCP para consultar el calendario, preparar borradores o programar publicaciones aprobadas. Tú eliges las marcas, las cuentas y las acciones que le permites.",
    assistantLink: "Leer la guía de MCP",
    example: "Ejemplo con datos de demostración",
    prompt: "¿Qué tenemos programado hoy para Palm Atlas?",
    tool: "Calendario · Solo lectura",
    today: "Hoy",
    faq: "Preguntas frecuentes",
    questions: [
      [
        "¿Cómo puedo probar LoroPost?",
        "Instálalo en tu equipo con Docker Compose y elige las cuatro cuentas simuladas al crear la marca. Tendrás publicaciones de ejemplo y 90 días de estadísticas ficticias. Puedes probarlo sin conectar tus redes.",
        "Guía de instalación",
      ],
      [
        "¿Puedo usar mis cuentas reales?",
        "LoroPost está en desarrollo. Los envíos reales vienen desactivados. Cada instalación necesita credenciales, permisos y pruebas por red. El modo inicial de TikTok envía el vídeo a tu bandeja para que termines en la aplicación. La publicación directa requiere acceso específico.",
        "Requisitos por red",
      ],
      [
        "¿Cuánto cuesta?",
        "LoroPost es de código disponible (source-available) bajo Elastic License 2.0 (ELv2). El autoalojamiento para ti o tu organización es gratuito. La infraestructura puede tener coste. Ofrecer a terceros una parte sustancial de sus funciones como servicio alojado o gestionado, incluido SaaS, requiere autorización independiente. El SDK conserva Apache-2.0.",
        "Guía de alojamiento",
      ],
    ],
    license: "Licencia",
    notices: "Licencias de terceros",
    security: "Seguridad",
  },
} as const;
export type Locale = keyof typeof copy;
