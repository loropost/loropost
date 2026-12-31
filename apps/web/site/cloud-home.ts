import {
  planLabel,
  planNames,
  plans,
  amount,
  trialDescription,
  type Locale,
} from "@loro/contracts/cloud";
import type { PublicCloud } from "@loro/core/cloud/public";
import { icon, channel, channels } from "./icons";
import { copy } from "./copy";

export const destinations = [...channels, "LinkedIn"] as const;
export const brandMark = (name: (typeof destinations)[number]) =>
  name === "LinkedIn" ? '<span class="mark linkedin" aria-hidden="true">in</span>' : channel(name);

export function cloudCopy(locale: Locale, config: PublicCloud) {
  const es = locale === "es";
  const t = copy[locale];
  return {
    ...t,
    title: es
      ? "LoroPost Cloud · Programa tus redes sociales"
      : "LoroPost Cloud · Social media scheduling for creators and agencies",
    description: es
      ? "Organiza el calendario por marca, adapta vídeos y textos a cada red y revisa resultados con tu equipo. LoroPost Cloud desde 16,90 € al mes o instalación propia gratuita."
      : "Manage a calendar for every brand, tailor posts for each social profile and track results together. LoroPost Cloud from €16.90 per month or self-host for free.",
    label: es ? "Para creadores y agencias" : "For creators and agencies",
    headline: es ? ["Tus marcas.", "Un calendario."] : ["Every brand.", "One calendar."],
    summary: es
      ? "Prepara un vídeo, adapta el texto para cada perfil y elige cuándo publicarlo. Tu equipo puede revisar el calendario y los resultados de cada marca."
      : "Start with one video. Tailor the caption for each profile and choose when to publish. Give your team a calendar and results for each brand.",
    install: config.open ? (es ? "Probar 3 días" : "Try 3 days") : es ? "Ver planes" : "See plans",
    app: es ? "Entrar" : "Sign in",
    github: es ? "Instalación propia" : "Self-host for free",
    docs: es ? "Ayuda" : "Help",
    questions: es
      ? [
          [
            "¿Qué incluye la suscripción?",
            "Se cobra por espacio de trabajo. Cada espacio incluye varias marcas, perfiles y personas. Al invitar a alguien puedes darle acceso a una sola marca. Consulta las cuotas antes de elegir.",
            "Ver planes",
          ],
          [
            "¿Qué cuenta como envío?",
            "Publicar un vídeo de 40 MB en tres perfiles cuenta como tres envíos, usa 40 MB de biblioteca y suma 160 MB entre subida y entregas. Un reintento de la misma entrega no consume otro envío. Las redes tienen límites propios.",
            "Disponibilidad por red",
          ],
          [
            "¿Cómo funciona la prueba?",
            "Con la primera suscripción puedes probar tres días con un método de pago. Si no cancelas antes del primer cobro, la suscripción se renueva de forma automática. Una oferta de primer mes con descuento sustituye a la prueba.",
            "Condiciones",
          ],
          [
            "¿Puedo alojarlo yo?",
            "Sí. La plataforma es de código disponible (source-available) bajo Elastic License 2.0. Ofrecer una parte sustancial de sus funciones como SaaS a terceros requiere autorización aparte. El SDK mantiene Apache-2.0. Puedes instalarlo gratis y gestionar tu servidor, copias, claves y permisos de las redes.",
            "Guía de instalación",
          ],
        ]
      : [
          [
            "What does a subscription cover?",
            "Each subscription covers a workspace with multiple brands, profiles and people. You can limit an invitation to one brand. Check the allowances before choosing.",
            "Compare plans",
          ],
          [
            "What counts as a delivery?",
            "A 40 MB video sent to three profiles uses three deliveries, 40 MB of library storage and 160 MB of total usage including the upload. A retry of that delivery does not use another slot. Network limits still apply.",
            "Network availability",
          ],
          [
            "How does the trial work?",
            "Your first subscription can start with a three-day trial and a payment method. Cancel before the first payment to avoid automatic renewal. A first-month discount replaces the trial when offered.",
            "Terms of use",
          ],
          [
            "Can I host it myself?",
            "Yes. The platform is source-available under Elastic License 2.0. Offering a substantial set of its features to third parties as a SaaS requires separate authorization. The SDK remains under Apache-2.0. Install it for free and manage your own server, backups, credentials and provider permissions.",
            "Installation guide",
          ],
        ],
  };
}
export function cloudSections(locale: Locale, config: PublicCloud, app: string) {
  const es = locale === "es",
    prefix = es ? "/es" : "";
  const copy = es
    ? [
        "Publicaciones y reels de cuentas profesionales.",
        "Publicaciones y vídeos de páginas.",
        "Vídeos y Shorts de canales autorizados.",
        config.direct
          ? "Vídeos con revisión y autorización del creador."
          : "Borrador para terminar en la aplicación de TikTok.",
        config.linkedinPages
          ? "Perfiles y páginas autorizadas."
          : "Perfiles personales. Las páginas requieren acceso adicional.",
      ]
    : [
        "Posts and reels for professional accounts.",
        "Posts and videos on Pages.",
        "Videos and Shorts for authorized channels.",
        config.direct
          ? "Video after the creator reviews and approves it."
          : "A draft you finish in the TikTok app.",
        config.linkedinPages
          ? "Authorized profiles and Pages."
          : "Personal profiles. Pages require additional access.",
      ];
  return `<section class="cloud-networks container" id="networks">
 <div><h2>${es ? "¿Qué redes están disponibles?" : "Which networks are available?"}</h2><p>${es ? "Abrimos el acceso red a red. Cada conexión necesita tu autorización." : "Access opens one network at a time. Every connection needs your permission."}</p><a href="${prefix}/help">${es ? "Cómo conectar un perfil" : "How to connect a profile"} ${icon("arrow", 17)}</a></div>
 <ul>${destinations
   .map((name, index) => {
     const ready = config.release.includes(name.toLowerCase());
     return `<li><div>${brandMark(name)}<strong>${name}</strong></div><p>${copy[index]}</p><small class="${ready ? "live" : "soon"}">${ready ? (es ? "Habilitada" : "Enabled") : es ? "En preparación" : "In preparation"}</small></li>`;
   })
   .join("")}</ul></section>
 <section class="container cloud-offers" id="pricing" itemscope itemtype="https://schema.org/SoftwareApplication">
 <meta itemprop="name" content="LoroPost Cloud"><meta itemprop="applicationCategory" content="BusinessApplication"><meta itemprop="operatingSystem" content="Web">
 <h2>${es ? "Un plan por espacio" : "One plan per workspace"}</h2>
 <p>${es ? "Prueba 3 días con un método de pago. Con el pago anual obtienes dos meses gratis." : "Start with a three-day trial and a payment method. Get two months free when you pay yearly."} ${trialDescription(locale)}</p>
 <div class="cloud-tiers">${planNames
   .map((key) => {
     const plan = plans[key];
     const features = es
       ? [
           `${plan.brands} marcas`,
           `${plan.accounts} perfiles sociales`,
           `${plan.members} personas`,
           `${plan.storage} GB de biblioteca`,
           `${plan.sends.toLocaleString("es-ES")} envíos al mes`,
           `${plan.transfer} GB de uso mensual`,
         ]
       : [
           `${plan.brands} brands`,
           `${plan.accounts} social profiles`,
           `${plan.members} people`,
           `${plan.storage} GB media library`,
           `${plan.sends.toLocaleString("en")} monthly deliveries`,
           `${plan.transfer} GB monthly usage`,
         ];
     return `<article itemprop="offers" itemscope itemtype="https://schema.org/Offer">
 <h3 itemprop="name">${planLabel(key, locale)}</h3><div><b itemprop="price" content="${(plan.month / 100).toFixed(2)}">${amount(plan.month, locale)}</b><meta itemprop="priceCurrency" content="EUR"> / ${es ? "mes" : "month"}</div>
 <p>${amount(plan.year, locale)} ${es ? "en un pago anual" : "billed once a year"}</p><ul>${features.map((line) => `<li>${icon("check", 16)}${line}</li>`).join("")}</ul>
 ${config.open ? `<a class="button primary" href="${app}/?cloud=billing">${es ? "Probar 3 días" : "Try 3 days"} ${icon("arrow", 16)}</a>` : ""}
 </article>`;
   })
   .join("")}</div>
 <p class="cloud-note">${config.open ? "" : es ? "El registro todavía está cerrado. " : "Registration is still closed. "}${es ? "La prueba se renueva al precio elegido salvo cancelación. Stripe muestra la moneda y el importe final antes de confirmar." : "Trials renew at the chosen price unless canceled. Stripe shows the final currency and amount before confirmation."} <a href="${prefix}/terms">${es ? "Ver condiciones" : "Read terms"}</a></p></section>`;
}
