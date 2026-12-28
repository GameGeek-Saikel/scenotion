import { statSync } from "node:fs";

const repo = "GameGeek-Saikel/scenotion";

// npm renders the README outside the checkout. Use GitHub's heading IDs for section links.
export function packageReadme(markdown, ref) {
  function resolveLink(target) {
    const [file] = target.split(/[?#]/, 1);
    const suffix = target.slice(file.length);
    const name = file.replace(/^\.\//, "") || "README.md";
    const route = statSync(name).isDirectory() ? "tree" : "blob";
    const base = /\.(?:png|svg|jpe?g|webp|gif)$/i.test(name)
      ? `https://raw.githubusercontent.com/${repo}/${ref}`
      : `https://github.com/${repo}/${route}/${ref}`;
    return `${base}/${name}${suffix}`;
  }

  // Keep code samples and external URLs intact, including links around thumbnails.
  const links = /~~~[\s\S]*?~~~|```[\s\S]*?```|`[^`\n]*`|(\]\(|\b(?:src|href)=["'])((?:\.\/|#)[^\s"')]+)/g;
  return markdown.replace(links, (raw, prefix, target) => prefix ? prefix + resolveLink(target) : raw);
}
