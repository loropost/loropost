// Never leave half of a character that needs two units. PostgreSQL rejects it inside JSON.
export const cut = (text: string, length: number) =>
  text.slice(0, length).replace(/[\ud800-\udbff]$/, "");
// Text written by a network. A NUL or a broken character would make the whole save fail.
export const excerpt = (text: string, length: number) =>
  cut(text.replaceAll("\0", ""), length).toWellFormed();
