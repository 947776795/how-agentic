const chapters = window.HOW_AGENTIC_CHAPTERS;
const currentLanguage = window.HOW_AGENTIC_LANGUAGE;
const homeSlug = Object.keys(chapters)[0];
const UI = window.HOW_AGENTIC_UI;
function formatMessage(message, values) {
  return message.replace(/{(\w+)}/g, (_, key) => values[key]);
}

const languageSwitch = document.querySelector("#language-switch");
const languageButton = languageSwitch.querySelector("summary");
const languageLinks = [...languageSwitch.querySelectorAll("a[data-language]")];

function updateLanguageLinks(slug) {
  for (const link of languageLinks) {
    const pages = link.dataset.pages.split(" ");
    const translated = pages.includes(slug);
    link.href = '../' + link.dataset.language + '/#' + (translated ? slug : pages[0]);
    link.querySelector("small").hidden = translated;
  }
}

languageSwitch.addEventListener("click", event => {
  const link = event.target.closest("a[data-language]");
  if (!link) return;
  languageSwitch.open = false;
  if (link.dataset.language === currentLanguage) {
    event.preventDefault();
    languageButton.focus();
  }
  try { localStorage.setItem("ha-lang", link.dataset.language); } catch {}
});
languageSwitch.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    languageSwitch.open = false;
    languageButton.focus();
  }
  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  languageSwitch.open = true;
  const index = languageLinks.indexOf(event.target);
  const last = languageLinks.length - 1;
  if (event.key === "Home") languageLinks[0].focus();
  if (event.key === "End") languageLinks[last].focus();
  if (event.key === "ArrowDown") languageLinks[index === last ? 0 : index + 1].focus();
  if (event.key === "ArrowUp") languageLinks[index <= 0 ? last : index - 1].focus();
});
function closeLanguageSwitch(event) {
  if (!languageSwitch.contains(event.target)) languageSwitch.open = false;
}
document.addEventListener("click", closeLanguageSwitch);
document.addEventListener("focusin", closeLanguageSwitch);

const article = document.querySelector("#article");
const tocList = document.querySelector("#toc-list");
const chapterNav = document.querySelector("#chapter-nav");
const searchInput = document.querySelector("#search-input");
const searchClear = document.querySelector("#search-clear");
const searchResults = document.querySelector("#search-results");
const progress = document.querySelector("#read-progress");
const sidebar = document.querySelector("#sidebar");
const overlay = document.querySelector("#overlay");
let currentSlug = "";
let currentMarkdown = "";
let renderedSlug = "";
let cancelAnchorTracking = () => {};
let pendingHeadingId = "";
let mathTypesetTimer = 0;
let mathTypesetAttempts = 0;
let loadSequence = 0;
let searchSequence = 0;
let searchTimer = 0;
let searchIndexPromise;
const markdownCache = new Map();
const searchSelector = "h1, h2, h3, p, li, blockquote, td, th";

function getMarkdown(slug) {
  if (!markdownCache.has(slug)) {
    const request = fetch(chapters[slug].file, { cache: "no-store" })
      .then(response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.text();
      }).catch(error => { markdownCache.delete(slug); throw error; });
    markdownCache.set(slug, request);
  }
  return markdownCache.get(slug);
}

const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
let savedTheme;
try { savedTheme = localStorage.getItem("ha-theme"); } catch {}
document.documentElement.classList.toggle("dark", savedTheme ? savedTheme === "dark" : prefersDark);

document.querySelector("#theme-toggle").addEventListener("click", () => {
  const isDark = document.documentElement.classList.toggle("dark");
  try { localStorage.setItem("ha-theme", isDark ? "dark" : "light"); } catch {}
});

document.querySelector("#menu-toggle").addEventListener("click", openMenu);
document.querySelector("#menu-close").addEventListener("click", closeMenu);
overlay.addEventListener("click", closeMenu);

window.addEventListener("hashchange", loadFromHash);
// Repeating the current link must still return to its target.
document.addEventListener("click", event => {
  const link = event.target.closest('a[href^="#"]');
  if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  if (link.getAttribute("href") === window.location.hash) {
    event.preventDefault();
    loadFromHash();
  }
});
for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) {
  window.addEventListener(type, () => cancelAnchorTracking(), { passive: true });
}
window.addEventListener("scroll", () => {
  updateProgress();
  updateActiveOutline();
});

searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchSequence += 1;
  const query = searchInput.value.trim();
  renderMarkdown(currentMarkdown, query);
  searchResults.innerHTML = query ? `<div class="search-empty">${escapeHtml(UI.searching)}</div>` : "";
  syncSearchState();
  if (query) searchTimer = setTimeout(() => buildSearchResults(query), 150);
});

searchInput.addEventListener("focus", () => {
  if (searchInput.value.trim()) buildSearchResults(searchInput.value.trim());
});
searchInput.addEventListener("keydown", event => {
  if (event.key === "ArrowDown") {
    event.preventDefault();
    searchResults.querySelector("summary, .search-result")?.focus();
  }
  if (event.key === "Enter") {
    event.preventDefault();
    searchResults.querySelector("details[open] .search-result")?.click();
  }
});
searchClear.addEventListener("click", () => {
  clearTimeout(searchTimer);
  searchSequence += 1;
  searchInput.value = "";
  searchResults.innerHTML = "";
  renderMarkdown(currentMarkdown);
  syncSearchState();
  searchInput.focus();
});
function closeSearch() {
  clearTimeout(searchTimer);
  searchSequence += 1;
  searchResults.classList.remove("open");
  searchInput.setAttribute("aria-expanded", "false");
}
document.addEventListener("click", event => {
  if (!event.target.closest(".search")) closeSearch();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && searchResults.classList.contains("open")) {
    searchInput.focus();
    closeSearch();
  }
});

function openMenu() {
  sidebar.classList.add("open");
  overlay.classList.add("open");
}

function closeMenu() {
  sidebar.classList.remove("open");
  overlay.classList.remove("open");
}

function syncSearchState() {
  const hasQuery = searchInput.value.trim().length > 0;
  searchInput.closest(".search").classList.toggle("has-query", hasQuery);
  searchResults.classList.toggle("open", hasQuery && searchResults.children.length > 0);
  searchInput.setAttribute("aria-expanded", String(searchResults.classList.contains("open")));
}

function getSlug() {
  const hash = decodeURIComponent(window.location.hash.replace("#", ""));
  const slug = hash.split(":")[0];
  return Object.hasOwn(chapters, slug) ? slug : homeSlug;
}

async function loadFromHash() {
  const hash = decodeURIComponent(window.location.hash.replace("#", ""));
  const [slugFromHash, headingFromHash = ""] = hash.split(":");
  if (hash && !Object.hasOwn(chapters, slugFromHash) && renderedSlug) {
    scrollToHeading(hash);
    closeMenu();
    return;
  }

  const slug = getSlug();
  const sequence = ++loadSequence;
  cancelAnchorTracking();
  if (slug === renderedSlug) {
    closeMenu();
    if (headingFromHash) scrollToHeading(headingFromHash);
    else window.scrollTo({ top: 0, behavior: "instant" });
    return;
  }
  pendingHeadingId = headingFromHash;
  currentSlug = slug;
  closeMenu();
  setActiveChapter(slug);
  updateLanguageLinks(slug);
  document.body.classList.toggle("show-hero", slug === "readme");
  renderedSlug = "";
  article.innerHTML = `<div class="loading">${escapeHtml(formatMessage(UI.loading, { title: chapters[slug].title }))}</div>`;

  try {
    const markdown = await getMarkdown(slug);
    if (sequence !== loadSequence) return;
    currentMarkdown = markdown;
    renderMarkdown(currentMarkdown, searchInput.value.trim());
    renderedSlug = slug;
    updatePagination(slug);
    document.title = `${chapters[slug].title} · How-Agentic`;
    if (pendingHeadingId) {
      scrollToHeading(pendingHeadingId);
      pendingHeadingId = "";
    } else {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    article.focus({ preventScroll: true });
  } catch (error) {
    if (sequence !== loadSequence) return;
    article.innerHTML = `<div class="empty-state"><p>${escapeHtml(UI.loadError)}</p><button type="button" id="retry-document">${escapeHtml(UI.retry)}</button><p class="load-detail">${location.protocol === "file:" ? escapeHtml(UI.localServerHint) : escapeHtml(UI.networkHint)}</p></div>`;
    document.querySelector("#retry-document").addEventListener("click", loadFromHash);
    if (tocList) tocList.innerHTML = "";
  }
}

function setActiveChapter(slug) {
  document.querySelectorAll(".chapter-link").forEach((link) => {
    link.classList.toggle("active", link.dataset.slug === slug);
  });
  document.querySelectorAll(".chapter-group").forEach((group) => {
    group.classList.toggle("active", group.dataset.slug === slug);
  });
}

function renderMarkdown(markdown, query = "") {
  cancelAnchorTracking();
  const normalized = markdown.replace(/\r\n/g, "\n");

  article.innerHTML = markdownToHtml(normalized);
  searchBlocks(article, currentSlug);
  normalizeEmbeddedAssets();
  enhanceFilmPosters();
  if (query) applyHighlight(article, query);
  enhanceCodeBlocks();
  buildToc();
  typesetMath();
  updateProgress();
  updateActiveOutline();
}

function markdownToHtml(markdown, slug = currentSlug, headingState = { index: 0 }) {
  const lines = markdown.split("\n");
  const out = [];
  let paragraph = [];
  let list = [];
  let listType = "ul";
  let listStart = 1;
  let inCode = false;
  let codeFence = "";
  let codeLang = "";
  let code = [];
  let inMath = false;
  let math = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    const text = paragraph.join(" ");
    const caption = /^<em>(?:图|表|Figure|Table)\s+\d/i.test(text);
    out.push(`<p${caption ? ' class="caption"' : ''}>${inline(text)}</p>`);
    paragraph = [];
  };

  const flushList = () => {
    if (!list.length) return;
    const start = listType === "ol" ? ` start="${listStart}"` : "";
    out.push(`<${listType}${start}>${list.map((item) => `<li>${inline(item)}</li>`).join("")}</${listType}>`);
    list = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (inCode) {
      if (new RegExp(`^${codeFence[0]}{${codeFence.length},}\\s*$`).test(trimmed)) {
        out.push(`<pre><code class="language-${escapeAttr(codeLang)}">${escapeHtml(code.join("\n"))}</code></pre>`);
        inCode = false;
        codeLang = "";
        code = [];
      } else {
        code.push(line);
      }
      continue;
    }

    if (inMath) {
      if (trimmed === "$$") {
        out.push(`<div class="math">\\[${escapeHtml(math.join("\n"))}\\]</div>`);
        inMath = false;
        math = [];
      } else {
        math.push(line);
      }
      continue;
    }

    const fence = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
    if (fence) {
      flushParagraph();
      flushList();
      inCode = true;
      codeFence = fence[1];
      codeLang = fence[2].trim().split(/\s+/)[0].toLowerCase();
      continue;
    }

    if (trimmed === "$$") {
      flushParagraph();
      flushList();
      inMath = true;
      continue;
    }

    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushParagraph();
      flushList();
      out.push("<hr />");
      continue;
    }

    const htmlHeading = trimmed.match(/^<h([1-3])(?:\s[^>]*)?>(.*?)<\/h\1>$/i);
    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/) || (htmlHeading ? [trimmed, "#".repeat(Number(htmlHeading[1])), htmlHeading[2]] : null);
    if (heading) {
      flushParagraph();
      flushList();
      headingState.index += 1;
      const level = heading[1].length;
      const text = stripInline(heading[2]);
      const id = headingId(slug, headingState.index);
      out.push(`<h${level} id="${id}">${inline(text)}</h${level}>`);
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      flushParagraph();
      if (listType !== "ul") flushList();
      listType = "ul";
      list.push(trimmed.replace(/^[-*]\s+/, ""));
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      flushParagraph();
      if (listType !== "ol") flushList();
      if (!list.length) listStart = Number(trimmed.match(/^\d+/)[0]);
      listType = "ol";
      list.push(trimmed.replace(/^\d+\.\s+/, ""));
      continue;
    }

    if (trimmed.startsWith(">")) {
      flushParagraph();
      flushList();
      const quote = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quote.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      i -= 1;
      out.push(`<blockquote>${markdownToHtml(quote.join("\n"), slug, headingState)}</blockquote>`);
      continue;
    }

    if (trimmed.startsWith("<") && !/^<(?:strong|em|sup|sub)>/i.test(trimmed)) {
      flushParagraph();
      flushList();
      out.push(line);
      continue;
    }

    if (trimmed.includes("|") && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
      flushParagraph();
      flushList();
      const table = [trimmed];
      i += 2;
      while (i < lines.length && lines[i].trim().includes("|")) {
        table.push(lines[i].trim());
        i += 1;
      }
      i -= 1;
      out.push(tableToHtml(table));
      continue;
    }

    paragraph.push(trimmed);
  }

  flushParagraph();
  flushList();
  return out.join("\n");
}

function inline(text) {
  const anchors = [];
  const images = [];
  const withAnchorTokens = text.replace(/<a\s+[^>]*href=(["'])(.*?)\1[^>]*>(.*?)<\/a>/gi, (_, _quote, href, label) => {
    const token = `@@HA_ANCHOR_${anchors.length}@@`;
    anchors.push({ href, label });
    return token;
  }).replace(/<img\s+([^>]*?)\/?\s*>/gi, (raw) => {
    const srcMatch = raw.match(/src=(["'])(.*?)\1/i);
    if (!srcMatch) return raw;
    const altMatch = raw.match(/alt=(["'])(.*?)\1/i);
    const token = `@@HA_IMG_${images.length}@@`;
    images.push({ src: srcMatch[2], alt: altMatch ? altMatch[2] : "" });
    return token;
  });

  let value = escapeHtml(withAnchorTokens);
  value = value
    .replace(/&amp;emsp;/g, "&emsp;")
    .replace(/&amp;nbsp;/g, "&nbsp;")
    .replace(/&amp;ensp;/g, "&ensp;");

  value = value.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, src) => {
    return `<img src="${rewritePath(src)}" alt="${escapeAttr(alt)}" />`;
  });
  value = value.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
    return `<a href="${rewritePath(href)}" target="${isExternal(href) ? "_blank" : "_self"}" rel="noreferrer">${label}</a>`;
  });
  value = value.replace(/&lt;(https?:\/\/[^&\s]+)&gt;/g, (_, href) => {
    return `<a href="${href}" target="_blank" rel="noreferrer">${href}</a>`;
  });
  value = value.replace(/`([^`]+)`/g, "<code>$1</code>");
  value = value.split(/(<code>[\s\S]*?<\/code>)/g).map((chunk, index) =>
    index % 2 ? chunk : chunk
      .replace(/&lt;(\/?(?:strong|em|sup|sub)|br\s*\/?)&gt;/gi, '<$1>')
      .replace(/\^\[(\d+(?:,\d+)*)\]\^/g, '<sup class="citation">[$1]</sup>')
      .replace(/\$([^$\n]+)\$/g, "\\($1\\)")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>")
  ).join("");

  images.forEach((img, index) => {
    value = value.replace(
      `@@HA_IMG_${index}@@`,
      `<img src="${rewritePath(img.src)}" alt="${escapeAttr(img.alt)}" />`,
    );
  });

  anchors.forEach((anchor, index) => {
    const href = rewritePath(anchor.href);
    const target = isExternal(anchor.href) ? "_blank" : "_self";
    value = value.replace(
      `@@HA_ANCHOR_${index}@@`,
      `<a href="${href}" target="${target}" rel="noreferrer">${inline(anchor.label)}</a>`,
    );
  });

  return value;
}

function tableToHtml(rows) {
  const cells = rows.map((row) =>
    row
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim()),
  );
  const head = cells[0];
  // The Markdown scanner has already removed the separator row.
  const body = cells.slice(1);
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="${escapeHtml(UI.tableAria)}"><table><thead><tr>${head.map((cell) => `<th scope="col">${inline(cell)}</th>`).join("")}</tr></thead><tbody>${body
    .map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join("")}</tr>`)
    .join("")}</tbody></table></div>`;
}

function buildToc() {
  if (!tocList) return;
  const headings = [...article.querySelectorAll("h2, h3")];
  tocList.innerHTML = headings
    .map((heading) => `<a class="${heading.tagName.toLowerCase()}" href="#${currentSlug}:${heading.id}">${escapeHtml(heading.textContent)}</a>`)
    .join("");
}

function enhanceCodeBlocks() {
  article.querySelectorAll("pre").forEach((pre) => {
    const code = pre.querySelector("code");
    if (!code || pre.querySelector(".copy-code")) return;
    const source = code.textContent;
    const language = [...code.classList]
      .find((name) => name.startsWith("language-"))?.slice(9);
    // Only highlight explicitly supported languages; prose and pseudocode stay plain.
    if (language && window.hljs?.getLanguage(language)) {
      try {
        code.innerHTML = window.hljs.highlight(source, { language, ignoreIllegals: true }).value;
        code.classList.add("hljs");
      } catch {
        code.textContent = source;
      }
    }
    const button = document.createElement("button");
    button.className = "icon-button copy-code";
    button.type = "button";
    button.textContent = UI.copy;
    button.addEventListener("click", async () => {
      await navigator.clipboard.writeText(source);
      button.textContent = UI.copied;
      setTimeout(() => {
        button.textContent = UI.copy;
      }, 1200);
    });
    pre.appendChild(button);
  });
}

function updateTocActiveFromId(id) {
  if (!tocList) return;
  tocList.querySelectorAll("a").forEach((link) => {
    link.classList.toggle("active", link.getAttribute("href") === `#${currentSlug}:${id}`);
  });
}

function updateOutlineActiveFromId(id) {
  document.querySelectorAll(".outline-link").forEach((link) => {
    const target = link.getAttribute("href") || "";
    link.classList.toggle("active", target.endsWith(`:${id}`) || target === `#${id}`);
  });
}

function updateActiveOutline() {
  const headings = [...article.querySelectorAll("h2, h3")];
  const active = headings
    .filter((heading) => heading.getBoundingClientRect().top < 140)
    .pop();
  if (active) updateOutlineActiveFromId(active.id);
}

function scrollToHeading(id) {
  cancelAnchorTracking();
  const target = document.getElementById(id);
  if (!target || !article.contains(target)) return;
  let stopped = false;
  let frame = 0;
  const align = () => {
    if (stopped || !target.isConnected) return;
    target.scrollIntoView({ behavior: "instant", block: "start" });
    updateOutlineActiveFromId(id);
    updateTocActiveFromId(id);
  };
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(align);
  };
  // Images, video metadata and math can change the layout after navigation.
  // Keep the target aligned until the reader interacts or the settling window ends.
  const observer = new ResizeObserver(schedule);
  observer.observe(article);
  const timer = window.setTimeout(() => cancelAnchorTracking(), 10000);
  cancelAnchorTracking = () => {
    stopped = true;
    cancelAnimationFrame(frame);
    observer.disconnect();
    window.clearTimeout(timer);
    cancelAnchorTracking = () => {};
  };
  schedule();
}

function updateProgress() {
  const scrollTop = window.scrollY;
  const max = document.documentElement.scrollHeight - window.innerHeight;
  const ratio = max > 0 ? Math.min(1, scrollTop / max) : 0;
  progress.style.width = `${ratio * 100}%`;
}

function applyHighlight(root, query) {
  const safe = escapeRegExp(query);
  if (!safe) return;
  const pattern = new RegExp(safe, "gi");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || parent.closest("script, style, code, pre, mjx-container")) {
        return NodeFilter.FILTER_REJECT;
      }
      pattern.lastIndex = 0;
      return pattern.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach((node) => {
    const frag = document.createDocumentFragment();
    let last = 0;
    pattern.lastIndex = 0;
    node.nodeValue.replace(pattern, (match, offset) => {
      frag.append(node.nodeValue.slice(last, offset));
      const mark = document.createElement("mark");
      mark.textContent = match;
      frag.append(mark);
      last = offset + match.length;
      return match;
    });
    frag.append(node.nodeValue.slice(last));
    node.replaceWith(frag);
  });
}

// The index and the visible article use the same renderer and stable block IDs.
function searchBlocks(root, slug) {
  let section = chapters[slug].title;
  return [...root.querySelectorAll(searchSelector)]
    .filter(block => !block.querySelector(searchSelector))
    .map((block, index) => {
      if (block.matches("h1, h2, h3")) section = block.textContent.trim();
      if (!block.id) block.id = `b-${slug}-${index}`;
      return { id: block.id, section, text: block.textContent.replace(/\s+/g, " ").trim() };
    });
}

function getSearchIndex() {
  if (!searchIndexPromise) {
    searchIndexPromise = Promise.all(Object.keys(chapters).map(async slug => {
      try {
        const markdown = await getMarkdown(slug);
        const template = document.createElement("template");
        template.innerHTML = markdownToHtml(markdown.replace(/\r\n/g, "\n"), slug);
        return { slug, blocks: searchBlocks(template.content, slug) };
      } catch {
        return { slug, failed: true, blocks: [] };
      }
    }));
  }
  return searchIndexPromise;
}

function searchSnippet(text, query) {
  const at = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  const start = Math.max(0, at - 32);
  const end = Math.min(text.length, Math.max(start + 128, at + query.length + 32));
  return (start ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
}

function highlightSearchText(text, query) {
  const pattern = new RegExp(escapeRegExp(query), "gi");
  let html = "", cursor = 0;
  for (const match of text.matchAll(pattern)) {
    html += escapeHtml(text.slice(cursor, match.index));
    html += `<mark>${escapeHtml(match[0])}</mark>`;
    cursor = match.index + match[0].length;
  }
  return html + escapeHtml(text.slice(cursor));
}

async function buildSearchResults(query) {
  const sequence = ++searchSequence;
  if (!query) { closeSearch(); return; }
  const index = await getSearchIndex();
  if (sequence !== searchSequence || query !== searchInput.value.trim()) return;
  const needle = query.toLocaleLowerCase();
  const groups = index.map(chapter => ({ ...chapter,
    hits: chapter.blocks.filter(block => block.text.toLocaleLowerCase().includes(needle))
  })).filter(chapter => chapter.hits.length);
  const total = groups.reduce((sum, chapter) => sum + chapter.hits.length, 0);
  const failed = index.filter(chapter => chapter.failed).length;
  searchResults.innerHTML = `<div class="search-overview" role="status">${total ?
    escapeHtml(formatMessage(UI.matchOverview, { pages: groups.length, hits: total })) : escapeHtml(UI.noMatches)}</div>`;
  if (failed) {
    const warning = document.createElement("div");
    warning.className = "search-empty";
    warning.textContent = formatMessage(UI.partialLoad, { count: failed });
    const retry = document.createElement("button");
    retry.className = "search-more";
    retry.type = "button";
    retry.textContent = UI.retryLoad;
    retry.addEventListener("click", () => { searchIndexPromise = undefined; buildSearchResults(searchInput.value.trim()); });
    warning.append(retry);
    searchResults.append(warning);
  }
  const openSlug = groups.some(group => group.slug === currentSlug) ? currentSlug : groups[0]?.slug;
  for (const group of groups) {
    const details = document.createElement("details");
    details.className = "search-group";
    details.name = "book-search";
    details.open = group.slug === openSlug;
    const chapterNumber = group.slug.match(/^chapter(\d+)$/)?.[1];
    const title = chapters[group.slug].title;
    details.innerHTML = `<summary><span>${escapeHtml(title)}</span><small>${escapeHtml(formatMessage(UI.hitCount, { count: group.hits.length }))}</small></summary>`;
    const results = document.createElement("div");
    const more = document.createElement("button");
    more.type = "button";
    more.className = "search-more";
    let shown = 0;
    const showMore = () => {
      const next = group.hits.slice(shown, shown + 8);
      for (const hit of next) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "search-result";
        button.dataset.slug = group.slug;
        button.dataset.target = hit.id;
        button.innerHTML = `<span>${highlightSearchText(hit.section, query)}</span><small>${highlightSearchText(searchSnippet(hit.text, query), query)}</small>`;
        button.addEventListener("click", () => {
          closeSearch();
          const hash = `#${group.slug}:${hit.id}`;
          if (window.location.hash === hash) scrollToHeading(hit.id);
          else window.location.hash = hash;
        });
        results.append(button);
      }
      shown += next.length;
      more.textContent = formatMessage(UI.showMore, { count: Math.min(8, group.hits.length - shown), remaining: group.hits.length - shown });
      more.hidden = shown >= group.hits.length;
    };
    more.addEventListener("click", showMore);
    showMore();
    details.append(results, more);
    searchResults.append(details);
  }
  searchResults.scrollTop = 0;
  syncSearchState();
}

function typesetMath() {
  window.clearTimeout(mathTypesetTimer);
  mathTypesetTimer = window.setTimeout(() => {
    if (!window.MathJax?.typesetPromise) {
      mathTypesetAttempts += 1;
      if (mathTypesetAttempts < 50) typesetMath();
      return;
    }
    mathTypesetAttempts = 0;
    window.MathJax.typesetClear?.([article]);
    window.MathJax.typesetPromise([article]).catch(() => {});
  }, 80);
}

function rewritePath(path) {
  if (/^(?:https?:|mailto:|data:|tel:)/i.test(path) || path.startsWith("#")) return path;
  const chapter = chapters[currentSlug] || chapters[homeSlug];
  // Resolve against the repository layout, then map docs/ onto the deployed site.
  const logicalRoot = `https://source.invalid/docs/${currentLanguage}/`;
  const source = chapter.source ? new URL(chapter.source, "https://source.invalid/") : new URL(chapter.file, logicalRoot);
  const target = new URL(path, source);
  for (const [slug, entry] of Object.entries(chapters)) {
    const candidate = entry.source ? new URL(entry.source, "https://source.invalid/") : new URL(entry.file, logicalRoot);
    if (candidate.pathname === target.pathname && candidate.origin === target.origin) {
      return "#" + slug + (target.hash ? ":" + decodeURIComponent(target.hash.slice(1)) : "");
    }
  }
  const siteRoot = new URL("../", window.location.href.split("#")[0]);
  if (target.pathname.startsWith("/docs/")) {
    return new URL(target.pathname.slice(6) + target.search + target.hash, siteRoot).href;
  }
  return "https://github.com/datawhalechina/how-agentic/blob/main/" + target.pathname.slice(1) + target.hash;
}

function isExternal(path) {
  return /^https?:\/\//.test(path);
}

function normalizeEmbeddedAssets() {
  article.querySelectorAll("video, audio, source").forEach((media) => {
    for (const attribute of ["src", "poster"]) {
      const path = media.getAttribute(attribute);
      if (path) media.setAttribute(attribute, rewritePath(path));
    }
  });
  article.querySelectorAll("a[href]").forEach((link) => {
    link.setAttribute("href", rewritePath(link.getAttribute("href")));
  });
  article.querySelectorAll("img").forEach((image) => {
    const src = image.getAttribute("src");
    if (src) image.setAttribute("src", rewritePath(src));
  });
}

// A poster paragraph followed by a local MP4 link also reads in plain Markdown.
function enhanceFilmPosters() {
  for (const link of article.querySelectorAll('p > a:only-child[href$=".mp4"]')) {
    const caption = link.parentElement;
    const poster = caption.previousElementSibling;
    if (caption.textContent.trim() !== link.textContent.trim() || !poster?.matches("p")) continue;
    const image = poster.querySelector(":scope > img:only-child");
    if (!image || poster.textContent.trim()) continue;

    const video = document.createElement("video");
    if (!video.canPlayType("video/mp4")) continue;
    video.controls = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.poster = image.src;
    video.setAttribute("aria-label", link.textContent);
    const film = document.createElement("div");
    film.className = "chapter-film film-preview";
    poster.replaceWith(film);
    film.append(image, video, link);
    caption.remove();

    function openFileInstead() {
      video.hidden = true;
      link.hidden = false;
      link.textContent = UI.openVideo;
    }
    video.addEventListener("error", openFileInstead);
    video.addEventListener("playing", () => { link.hidden = true; });
    link.addEventListener("click", (event) => {
      if (video.hidden || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      video.play().then(() => video.focus()).catch(openFileInstead);
    });
    video.src = link.href;
  }
}

function stripInline(value) {
  return value.replace(/[#*_`]/g, "").trim();
}

function headingId(slug, index) {
  return `s-${slug}-${index}`;
}

async function buildCourseOutline() {
  if (!chapterNav) return;
  await Promise.all(
    Object.entries(chapters).map(async ([slug, chapter]) => {
      const container = chapterNav.querySelector(`[data-outline-for="${slug}"]`);
      if (!container) return;

      try {
        const markdown = await getMarkdown(slug);
        const headings = collectOutline(slug, markdown);
        container.innerHTML = headings
          .map(
            (heading) =>
              `<a class="outline-link depth-${heading.depth}" href="#${slug}:${heading.id}">${escapeHtml(heading.text)}</a>`,
          )
          .join("");
      } catch {
        container.innerHTML = "";
      }
    }),
  );
}

function collectOutline(slug, markdown) {
  // Derive navigation from the same rendered headings as the article. This
  // excludes code comments and handles headings nested in blockquotes identically.
  const template = document.createElement("template");
  template.innerHTML = markdownToHtml(markdown.replace(/\r\n/g, "\n"), slug);
  return [...template.content.querySelectorAll("h2, h3")].map(heading => ({
    id: heading.id,
    depth: Number(heading.tagName.slice(1)),
    text: heading.textContent,
  }));
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll("'", "&#39;");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

if (!Object.hasOwn(chapters, window.location.hash.slice(1).split(":")[0])) {
  history.replaceState(null, "", "#" + homeSlug);
}
loadFromHash();

buildCourseOutline();

function updatePagination(slug) {
  const entries = Object.entries(chapters);
  const index = entries.findIndex(([id]) => id === slug);
  const nav = document.querySelector("#chapter-pagination");
  nav.innerHTML = [index > 0 ? entries[index - 1] : null, index < entries.length - 1 ? entries[index + 1] : null]
    .map((item, side) => item ? `<a class="${side ? "next-page" : "previous-page"}" href="#${item[0]}"><small>${side ? escapeHtml(UI.nextPage) : escapeHtml(UI.prevPage)}</small><span>${escapeHtml(item[1].title)}</span></a>` : '<span></span>').join("");
}
