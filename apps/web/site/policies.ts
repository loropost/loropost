import type { publicYouTubeOperator } from "@loro/core/public-site";
import { copy, type Locale } from "./copy";
import { icon } from "./icons";
import {
  facebookCopy,
  instagramCopy,
  policyCopy,
  tiktokInboxCopy,
  type PolicyPage,
} from "./policy-copy";

type Operator = NonNullable<ReturnType<typeof publicYouTubeOperator>>;
const titles = {
  es: { privacy: "Política de privacidad", terms: "Condiciones de uso" },
  en: { privacy: "Privacy policy", terms: "Terms of use" },
};
export const policyPaths = ["/privacy", "/terms", "/es/privacy", "/es/terms"] as const;
export type PolicyPath = (typeof policyPaths)[number];
export function isPolicyPath(path: string): path is PolicyPath {
  return policyPaths.some((candidate) => candidate === path);
}
export function policyLinks(locale: Locale) {
  const prefix = locale === "es" ? "/es" : "";
  return `<a href="${prefix}/privacy">${titles[locale].privacy}</a><a href="${prefix}/terms">${titles[locale].terms}</a>`;
}

function escapeText(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderPolicy(path: PolicyPath, site: URL, app: URL, identity: Operator) {
  const es = path.startsWith("/es/");
  const locale = es ? "es" : "en",
    alternate = es ? "en" : "es";
  const page: PolicyPage = path.endsWith("/terms") ? "terms" : "privacy";
  const t = copy[locale],
    title = titles[locale][page],
    home = es ? "/es" : "/";
  const operator = escapeText(identity.name),
    email = escapeText(identity.email);
  const contact = `<a href="mailto:${email}">${email}</a>`;
  const dashboard = `<a href="${escapeText(app.origin)}">${escapeText(app.host)}</a>`;
  const comments = (network: string) => identity.comments.includes(network);
  const sections = policyCopy(
    locale,
    operator,
    contact,
    dashboard,
    identity.tiktokInbox,
    comments("youtube"),
  )[page].map((copy, index) => ({
    copy,
    anchor: page === "privacy" && index === 5 ? "deletion" : "section-" + (index + 1),
  }));
  // Keep the existing links stable, particularly the public data deletion URL.
  if (identity.tiktokInbox)
    sections.splice(page === "privacy" ? 2 : 3, 0, {
      copy: tiktokInboxCopy(locale, contact)[page],
      anchor: "tiktok",
    });
  if (identity.instagram) {
    const instagram = instagramCopy(locale, contact, comments("instagram"));
    sections.splice((page === "privacy" ? 2 : 3) + Number(identity.tiktokInbox), 0, {
      copy: instagram[page],
      anchor: "instagram",
    });
    sections.find((section) => section.anchor === "deletion")?.copy.splice(1, 0, instagram.deletion);
  }
  if (identity.facebook) {
    const facebook = facebookCopy(locale, contact, comments("facebook"));
    sections.splice(
      (page === "privacy" ? 2 : 3) + Number(identity.tiktokInbox) + Number(identity.instagram),
      0,
      {
        copy: facebook[page],
        anchor: "facebook",
      },
    );
    sections.find((section) => section.anchor === "deletion")?.copy.splice(1, 0, facebook.deletion);
  }
  const counterpart = page === "privacy" ? "terms" : "privacy";
  return `<!doctype html>
<html lang="${locale}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · LoroPost</title>
<link rel="canonical" href="${site.origin}${path}">
<link rel="alternate" hreflang="en" href="${site.origin}/${page}">
<link rel="alternate" hreflang="es" href="${site.origin}/es/${page}">
<link rel="alternate" hreflang="x-default" href="${site.origin}/${page}">
<link rel="icon" href="/website/logo.svg" type="image/svg+xml">
<link rel="stylesheet" href="/website/home.css">
<link rel="stylesheet" href="/website/policies.css">
</head>
<body>
<a class="skip" href="#content">${t.skip}</a>
<header class="container">
  <a href="${home}" class="logo"><img src="/website/logo.svg" width="42" height="42" alt="">LoroPost</a>
  <a class="language" aria-label="${t.changeLanguage}" title="${t.changeLanguage}" href="${es ? "" : "/es"}/${page}" hreflang="${alternate}">${icon("globe", 17)} ${alternate.toUpperCase()}</a>
</header>
<main id="content">
  <div class="mast"><div class="container">
    <p>${es ? "Instalación privada" : "Private installation"} · YouTube${identity.tiktokInbox ? " · TikTok" : ""}${identity.instagram ? " · Instagram" : ""}${identity.facebook ? " · Facebook" : ""}</p>
    <h1>${title}</h1>
    <div>${operator} <span aria-hidden="true">·</span> <time datetime="2026-12-21">${es ? "21 de diciembre de 2026" : "December 21, 2026"}</time></div>
  </div></div>
  <div class="reading container">
    <nav aria-label="${es ? "En esta página" : "On this page"}">
      <strong>${es ? "En esta página" : "On this page"}</strong>
      ${sections.map(({ copy: [heading], anchor }) => `<a href="#${anchor}">${heading}</a>`).join("")}
      <a class="related" href="${es ? "/es" : ""}/${counterpart}">${titles[locale][counterpart]}${icon("external", 14)}</a>
    </nav>
    <article>${sections.map(({ copy: [heading, ...paragraphs], anchor }) => `<section id="${anchor}"><h2>${heading}</h2>${paragraphs.map((p) => `<p>${p}</p>`).join("")}</section>`).join("")}</article>
  </div>
</main>
<footer><div class="container"><a class="logo" href="${home}"><img width="36" height="36" src="/website/logo.svg" alt="">LoroPost</a><nav>${policyLinks(locale)}</nav></div></footer>
</body></html>`;
}
