import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import hljs from "highlight.js/lib/common";
import MarkdownIt from "markdown-it";
import { parse as parseYaml } from "yaml";

const postsDir = "content/posts";
const outputDir = "docs/blog";
const stagingDir = "docs/.blog-build";
const fields = ["title", "slug", "date", "summary", "tags", "draft"] as const;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const entities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const markdown = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: false,
  highlight(code, language) {
    if (language && hljs.getLanguage(language)) {
      return `<pre><code class="hljs language-${escapeHtml(language)}">${hljs.highlight(code, { language }).value}</code></pre>`;
    }
    return "";
  },
});
const pageTemplate = await Bun.file("scripts/blog-page.html").text();
const postDateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

type Post = {
  title: string;
  slug: string;
  date: string;
  summary: string;
  tags: string[];
  draft: boolean;
  body: string;
};

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => entities[character]);
const fail = (file: string, message: string): never => {
  throw new Error(`${file}: ${message}`);
};

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function validTags(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0
    && value.every((tag) => typeof tag === "string" && slugPattern.test(tag))
    && new Set(value).size === value.length;
}

async function readPost(file: string): Promise<Post> {
  const source = await Bun.file(join(postsDir, file)).text();
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/);
  if (!match) fail(file, "missing or malformed YAML front matter");

  let parsed: unknown;
  try {
    parsed = parseYaml(match[1], { schema: "core" });
  } catch (error) {
    fail(file, `invalid YAML: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) fail(file, "front matter must be a YAML object");

  const data = parsed as Record<string, unknown>;
  const missing = fields.find((field) => !(field in data));
  const unknown = Object.keys(data).find((field) => !fields.includes(field as typeof fields[number]));
  if (missing) fail(file, `missing metadata field '${missing}'`);
  if (unknown) fail(file, `unknown metadata field '${unknown}'`);

  const { title, slug, date, summary, tags, draft } = data;
  if (typeof title !== "string" || !title.trim()) fail(file, "title must be a non-empty string");
  if (typeof slug !== "string" || !slugPattern.test(slug)) fail(file, "slug must be lowercase kebab-case");
  if (file !== `${slug}.md`) fail(file, `filename must match slug '${slug}'`);
  if (!validDate(date)) fail(file, "date must be a real date using YYYY-MM-DD");
  if (typeof summary !== "string" || !summary.trim()) fail(file, "summary must be a non-empty string");
  if (!validTags(tags)) fail(file, "tags must be unique lowercase kebab-case labels");
  if (typeof draft !== "boolean") fail(file, "draft must be true or false");
  if (!match[2].trim()) fail(file, "post body must not be empty");

  return { title: title.trim(), slug, date, summary: summary.trim(), tags, draft, body: match[2] };
}

function page(title: string, description: string, content: string, url: string, post?: Post): string {
  const values = {
    title: escapeHtml(title),
    description: escapeHtml(description),
    url,
    type: post ? "article" : "website",
    content,
    articleMeta: post ? `<meta property="article:published_time" content="${post.date}T00:00:00Z">\n  ${post.tags.map((tag) => `<meta property="article:tag" content="${escapeHtml(tag)}">`).join("\n  ")}` : "",
    blogCurrent: post ? "" : ' aria-current="page"',
  };
  return pageTemplate.replace(
    /{{(title|description|url|type|content|articleMeta|blogCurrent)}}/g,
    (_, key: keyof typeof values) => values[key],
  );
}

function postDate(date: string): string {
  return `<time class="post-date" datetime="${date}">${postDateFormat.format(new Date(date))}</time>`;
}

function article(post: Post): string {
  const content = `<article><header>
      <h1>${escapeHtml(post.title)}</h1>
      <p>${postDate(post.date)}</p>
      <p>${escapeHtml(post.summary)}</p>
      <p class="post-tags">Tags: ${post.tags.map(escapeHtml).join(", ")}</p>
    </header>${markdown.render(post.body)}
    <footer class="blog-back"><a href="/blog/">Back to the blog</a></footer></article>`;
  return page(post.title, post.summary, content, `https://taichikuji.org/blog/${post.slug}.html`, post);
}

function blogIndex(posts: Post[]): string {
  const description = "Guides and notes on Git, Linux, networking and the devices I tinker with.";
  const items = posts.map((post) =>
    `<li>
      <h2><a href="${post.slug}.html">${escapeHtml(post.title)}</a></h2>
      ${postDate(post.date)}
      <p class="post-summary">${escapeHtml(post.summary)}</p>
    </li>`
  ).join("\n");
  const listing = items ? `<ul class="post-list" role="list">${items}</ul>` : "<p>No posts yet.</p>";
  return page("Blog", description, `<h1>Blog</h1><p>${escapeHtml(description)}</p>${listing}`, "https://taichikuji.org/blog/");
}

await mkdir(postsDir, { recursive: true });
const files = (await readdir(postsDir, { withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
  .map((entry) => entry.name)
  .sort();
const posts = await Promise.all(files.map(readPost));
const published = posts.filter((post) => !post.draft).sort((a, b) => b.date.localeCompare(a.date));
const pages = published.map((post) => [`${post.slug}.html`, article(post)] as const);
pages.push(["index.html", blogIndex(published)]);

await rm(stagingDir, { recursive: true, force: true });
await mkdir(stagingDir, { recursive: true });
await Promise.all(pages.map(([file, html]) => Bun.write(join(stagingDir, file), html)));
await rm(outputDir, { recursive: true, force: true });
await rename(stagingDir, outputDir);

const sitemapUrls = [
  "https://taichikuji.org/",
  "https://taichikuji.org/blog/",
  ...published.map((post) => `https://taichikuji.org/blog/${post.slug}.html`),
];
await Bun.write("docs/sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapUrls.map((url) => `  <url><loc>${escapeHtml(url)}</loc></url>`).join("\n")}
</urlset>
`);

console.log(`Built ${published.length} published post${published.length === 1 ? "" : "s"} from ${posts.length} source file${posts.length === 1 ? "" : "s"}.`);
