// Original travel posters for the optional sample workspace. Only constant SVG paths
// enter the rasterizer. User-provided media is always handled by the worker.
const palettes = [
  ["#f86a5a", "#ffcd7d", "#ffedb3", "#bc443c", "#72384a", "#522c4c", "#27334b", "#152c3b"],
  ["#34b6c3", "#ffe2a2", "#fff8d5", "#67b0a7", "#218989", "#176a70", "#15525b", "#123440"],
  ["#7d7ad5", "#fcafa7", "#ffe3ca", "#ad6291", "#774980", "#543671", "#302759", "#151c43"],
  ["#fcb746", "#ffec92", "#fff4c2", "#e8844a", "#cc4e3b", "#853a3d", "#49304a", "#1f273e"],
  ["#3884bc", "#d5ecd5", "#ffffe9", "#4680a2", "#155679", "#14737b", "#0e5958", "#123837"],
  ["#17436e", "#c57795", "#ffe6b4", "#575887", "#413969", "#302857", "#201e42", "#151730"],
];
const palm = `<path d="M75 800Q180 549 148 285Q188 430 177 571Q172 685 143 800Z"/>
 <path d="M149 300Q262 178 408 315Q329 274 291 285L300 266L278 285L221 292L223 277L209 292Z
 M155 287Q318 272 319 462L272 393L272 368L263 384L225 343L226 328L217 338Z
 M156 286Q235 123 337 150Q277 176 242 215L237 199L229 233Z
 M156 282Q103 92 -22 161L39 183L53 177L51 190L86 212L97 201L94 219Z
 M152 282Q21 194 -65 339L32 306L46 290L44 302L97 293Z
 M152 284Q25 267 21 493L67 407L68 367L79 385L119 316Z
 M154 292Q108 142 201 83L186 145L161 159L182 157Z"/>`;
const ships = `<path fill="#fff6d5" d="M424 458L479 350V458ZM488 389L528 458H488Z"/><path d="M418 467H536L517 479H440Z"/>`;
const peak = `<path d="M0 437L106 308L157 343L326 138L491 340L544 286L720 442V720H0Z"/><path fill="#fff4e3" d="M228 257L326 138L409 240L340 214L304 244L306 219Z"/><path opacity=".2" d="M326 138L491 340L560 387L400 372L321 298L358 280L317 233L336 238Z"/>`;
const birds = `<path d="M440 161q25 -9 36 11q13 -28 40 -23q-28 1 -40 37q-11 -22 -36 -25 M505 204q20 -10 32 7q12 -23 34 -20q-23 4 -33 32q-10 -19 -33 -19 M570 128q16 -5 26 6q6 -18 28 -19q-22 8 -27 29q-14 -14 -27 -16"/>`;
const trees = Array.from(
  { length: 15 },
  (_, i) =>
    `<path transform="translate(${i * 57 - 19},${566 + Math.round(34 * Math.sin(i))}) scale(${((i % 4) + 3) * 0.25})" d="M0 -188L-23 -111H-10L-35 -60H-18L-50 0H-7V68H7V0H50L18 -60H35L10 -111H23Z"/>`,
).join("");
export async function postcards() {
  const { default: sharp } = await import("sharp");
  const images: Buffer[] = [];
  for (const [index, [top, bottom, sun, far, middle, water, shore, front]] of palettes.entries()) {
    const mountains = index === 1 || index === 4;
    const rays = Array.from(
      { length: 15 },
      (_, i) =>
        `<rect y="${401 + i * 12}" x="${300 + Math.round(Math.cos(i * 4.3) * 43)}" width="${100 + (i % 3) * 27}" height="${(i % 4) + 2}" rx="3"/>`,
    ).join("");
    const design = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="720" viewBox="0 0 720 720">
    <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs>
    <rect fill="url(#sky)" width="720" height="460"/>
    <circle cx="${mountains ? 240 : 383}" cy="${mountains ? 192 : 270}" r="${index === 5 ? 61 : 118}" fill="${sun}"/>
    <g fill="${far}">${mountains ? peak : '<path d="M0 247Q73 263 120 305T250 326L323 362L389 394H0ZM720 270L640 299L618 332L523 348L475 391H720Z"/>'}</g>
    <path d="M0 310Q65 303 154 362L273 391H0ZM720 293Q656 322 606 367L498 391H720Z" fill="${middle}"/>
    <rect fill="${water}" y="390" width="720" height="330"/>
    <g fill="${sun}" opacity=".72">${rays}</g>
    <g fill="${front}">${birds}${[0, 2, 3, 5].includes(index) ? ships : ""}</g>
    <path fill="${shore}" d="M0 496Q118 491 304 569T720 548V720H0Z"/>
    <g fill="${front}"><path d="M0 575Q142 541 347 617T720 508V720H0Z"/>${mountains ? trees : `<g transform="${index % 2 ? "translate(720 0) scale(-1 1)" : ""} translate(7 -32)">${palm}</g>`}</g>
    </svg>`;
    images.push(await sharp(Buffer.from(design)).jpeg({ quality: 86, mozjpeg: true }).toBuffer());
  }
  return images;
}
