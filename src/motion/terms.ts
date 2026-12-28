/** Parse scene formula groups without consuming braces in fractions or exponents. */
export function formulaTerms(line: string) {
  const terms: string[] = [];
  let depth = 0, start = 0, grouped = false;
  const push = (end: number) => {
    const term = line.slice(start, end).trim();
    if (term) terms.push(term);
  };
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") { i++; continue; }
    if (!depth && !grouped && line.startsWith("{{", i)) {
      push(i);
      start = i + 2;
      grouped = true;
      i++;
    } else if (!depth && grouped && line.startsWith("}}", i)) {
      push(i);
      start = i + 2;
      grouped = false;
      i++;
    } else if (line[i] === "{") depth++;
    else if (line[i] === "}") depth--;
  }
  if (grouped) return [line];
  push(line.length);
  return terms;
}
