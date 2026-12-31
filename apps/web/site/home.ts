import type { PublicCloud } from "@loro/core/cloud/public";
import { cloudCopy, cloudSections, brandMark, destinations } from "./cloud-home";
import { cloudLinks } from "./cloud-pages";
import { policyLinks } from "./policies";
import { copy, type Locale } from "./copy";
import { icon, channel, channels } from "./icons";

const repo = "https://github.com/loropost/loropost";
const docs = repo + "/blob/main/docs/";
const screens = ["home", "calendar", "analytics"];
const views = ["grid", "calendar", "chart"] as const;
const features = ["layers", "calendar", "chart"] as const;

function preview(locale: Locale) {
  const t = copy[locale];
  return `<section class="showcase container" id="product" aria-label="${t.demo}">
   <div class="frame"><fieldset>
    <legend class="sr">${t.demo}</legend>
    ${screens.map((name, index) => `<input class="sr" type="radio" name="screen" id="screen-${name}" ${index === 0 ? "checked" : ""} aria-controls="image-${name}">`).join("")}
    <div class="toolbar">
      <span class="lights" aria-hidden="true"><i></i><i></i><i></i></span>
      <div class="choices">${screens.map((name, index) => `<label for="screen-${name}">${icon(views[index], 17)}${t.screens[index][0]}</label>`).join("")}</div>
      <small>${t.sample}</small>
    </div>
    ${screens
      .map(
        (name, index) => `<picture id="image-${name}">
      <source media="(max-width:620px)" srcset="/website/${name}-${locale}-narrow.png" width="408" height="804">
      <img src="/website/${name}-${locale}-wide.png" width="1440" height="960" alt="${t.screens[index][1]}" ${index === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">
    </picture>`,
      )
      .join("")}
   </fieldset></div>
   <div class="benefits">${t.details
     .map(
       ([title, text], i) => `<article>
    <span>${icon(features[i], 23)}</span><h2>${title}</h2><p>${text}</p>
   </article>`,
     )
     .join("")}</div>
 </section>`;
}
function assistants(locale: Locale) {
  const t = copy[locale];
  const schedule = [
    ["15:00", "Last light in the bay", ["Instagram", "Facebook"]],
    ["20:30", "A weekend in the mountains", ["Instagram", "YouTube", "TikTok"]],
  ] as const;
  return `<section class="assistant container" id="mcp">
  <div class="assistant-text">
    <strong>${icon("mcp", 22)} Model Context Protocol</strong>
    <h2>${t.assistantTitle}</h2>
    <p>${t.assistantCopy}</p>
    <a class="button" href="${docs}mcp.md">${t.assistantLink} ${icon("external", 17)}</a>
  </div>
  <div class="chat" role="group" aria-label="${t.example}">
    <p class="prompt">${t.prompt}</p>
    <div class="reply">
      <div class="tool"><img src="/website/logo.svg" width="24" height="24" alt=""> <b>LoroPost</b><span>${t.tool}</span>${icon("check", 16)}</div>
      <div class="reply-day">${t.today} · UTC</div>
      ${schedule
        .map(
          ([time, caption, nets]) => `<div class="post">
        <time>${time}</time><b lang="en">${caption}</b><div aria-hidden="true">${nets.map(channel).join("")}</div><span class="sr">${nets.join(", ")}</span></div>`,
        )
        .join("")}
    </div>
  </div>
 </section>`;
}
// The public site is built entirely from local translations and validated origins.
// It never reads cookies, owner data or social credentials.
export function renderHome(
  locale: Locale,
  site: string,
  app: string,
  policies = false,
  cloud?: PublicCloud,
) {
  const t = cloud ? cloudCopy(locale, cloud) : copy[locale],
    es = locale === "es";
  const path = es ? "/es" : "/";
  const install = repo + (es ? "/blob/main/README.es.md#arranque-rápido" : "#run-locally");
  const prefix = es ? "/es" : "";
  const guide = cloud
    ? prefix + "/help"
    : es
      ? repo + "/blob/main/README.es.md"
      : repo + "#operator-guides";
  const links = cloud
    ? ["#pricing", "#networks", prefix + "/terms", install]
    : [install, docs + "providers.md", docs + "railway.md"];
  const logo = `<a href="${path}" class="logo"><img src="/website/logo.svg" width="42" height="42" alt="">LoroPost</a>`;
  return `<!doctype html>
<html lang="${locale}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t.title}</title>
<meta name="description" content="${t.description}">
<link rel="canonical" href="${site}${path}">
<link rel="alternate" hreflang="en" href="${site}/">
<link rel="alternate" hreflang="es" href="${site}/es">
<link rel="alternate" hreflang="x-default" href="${site}/">
<meta name="theme-color" content="#fcfcf5">
<meta property="og:type" content="website"><meta property="og:site_name" content="LoroPost">
<meta property="og:locale" content="${es ? "es_ES" : "en_US"}">
<meta property="og:title" content="${t.title}"><meta property="og:description" content="${t.description}">
<meta property="og:url" content="${site}${path}">
<meta property="og:image" content="${site}/website/home-${locale}-wide.png">
<meta property="og:image:alt" content="${t.screens[0][1]}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/website/logo.svg" type="image/svg+xml">
<link rel="preload" href="/website/manrope.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/website/home.css">
${cloud ? '<link rel="stylesheet" href="/website/cloud.css">' : ""}
</head>
<body>
<a class="skip" href="#content">${t.skip}</a>
<div class="intro">
  <header class="container">
    ${logo}
    <nav><a href="#product">${t.product}</a><a href="#mcp">${t.agents}</a>${cloud ? `<a href="#pricing">${es ? "Precios" : "Pricing"}</a>` : ""}<a href="${guide}">${t.docs} ${icon("external", 14)}</a></nav>
    <div class="controls">
      <a class="language" aria-label="${t.changeLanguage}" title="${t.changeLanguage}" href="${es ? "/" : "/es"}" hreflang="${es ? "en" : "es"}">${icon("globe", 17)} ${es ? "EN" : "ES"}</a>
      <a class="app-link" href="${app}/">${t.app} ${icon("external", 16)}</a>
    </div>
  </header>
  <div id="content" class="hero container">
    <div class="story">
      <p class="eyebrow">${icon("code", 17)} ${t.label}</p>
      <h1>${t.headline[0]} <span>${t.headline[1]}</span></h1>
      <p class="summary">${t.summary}</p>
      <div class="actions">
        <a class="button primary" href="${cloud ? (cloud.open ? app + "/?cloud=billing" : "#pricing") : install}">${t.install} ${icon("arrow", 19)}</a>
        <a class="button source" href="${cloud ? install : repo}">${icon("github", 20)} ${t.github}</a>
      </div>
      <ul class="networks">${(cloud ? destinations : channels).map((network) => `<li>${brandMark(network)}${network}</li>`).join("")}</ul>
    </div>
    <div class="scene"><img class="parrot" src="/website/parrot.svg" width="4100" height="770" alt="" fetchpriority="high"></div>
  </div>
</div>
<main>
 ${preview(locale)}
 ${assistants(locale)}
 ${cloud ? cloudSections(locale, cloud, app) : ""}
 <section class="questions container" id="faq">
  <h2>${t.faq}</h2>
  <div>${t.questions.map(([title, text, link], i) => `<details><summary>${title} ${icon("plus", 21)}</summary><p>${text}</p><a href="${links[i]}">${link} ${icon("external", 14)}</a></details>`).join("")}</div>
 </section>
</main>
<footer><div class="container">
 ${logo}
 <nav><a href="${repo}">GitHub</a><a href="${repo}/blob/main/SECURITY.md">${t.security}</a><a href="${repo}/blob/main/LICENSE">${t.license}</a><a href="/licenses.txt">${t.notices}</a>${cloud ? cloudLinks(locale) : policies ? policyLinks(locale) : ""}</nav>
</div></footer>
</body></html>`;
}
