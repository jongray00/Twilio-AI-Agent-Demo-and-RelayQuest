import type { ReactNode } from "react";

const KEYWORDS = new Set([
  "def", "class", "return", "if", "elif", "else", "for", "while", "in", "not", "and", "or", "is", "None", "True", "False",
  "import", "from", "as", "with", "try", "except", "finally", "raise", "async", "await", "yield", "lambda", "pass", "break", "continue",
]);

// Order matters: triple strings, comments, strings, decorators, then words and numbers.
const TOKEN = /("""[\s\S]*?"""|'''[\s\S]*?''')|(#[^\n]*)|((?:f|r|b)?"(?:\\.|[^"\\\n])*"|(?:f|r|b)?'(?:\\.|[^'\\\n])*')|(@[A-Za-z_][\w.]*)|([A-Za-z_]\w*)|(\b\d+(?:\.\d+)?\b)/g;

/** Small Python tokenizer: wraps keywords, strings, comments, decorators, numbers and function names in spans. */
export function highlightPython(src: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let k = 0;
  let prevWord = "";
  for (const m of src.matchAll(TOKEN)) {
    const at = m.index ?? 0;
    if (at > last) out.push(src.slice(last, at));
    const [text, triple, comment, str, deco, word, num] = m;
    let cls = "";
    if (triple || str) cls = "tk-s";
    else if (comment) cls = "tk-c";
    else if (deco) cls = "tk-d";
    else if (num) cls = "tk-n";
    else if (word) {
      if (KEYWORDS.has(word)) cls = "tk-k";
      else if (prevWord === "def" || prevWord === "class") cls = "tk-f";
      prevWord = word;
    }
    if (!word) prevWord = "";
    out.push(cls ? <span key={k++} className={cls}>{text}</span> : text);
    last = at + text.length;
  }
  if (last < src.length) out.push(src.slice(last));
  return out;
}
