"""Build the reader from the single Markdown source in docs/ (standard library only)."""
from pathlib import Path
import html
import json
import shutil

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / 'docs'
SITE = ROOT / '_site'

def language_options(languages, slugs, current, fallback):
    links = []
    for code, settings in languages.items():
        tag = settings.get('html_lang', code)
        selected = ' aria-current="true"' if code == current else ''
        links.append(
            f'<a href="../{code}/" hreflang="{tag}" data-language="{code}" '
            f'data-pages="{" ".join(slugs[code])}"{selected}>'
            f'<span lang="{tag}">{html.escape(settings["label"])}</span>'
            f'<small hidden>{html.escape(fallback)}</small></a>'
        )
    return '\n'.join(links)


def root_page(languages, default, slugs):
    links = ' · '.join(
        f'<a href="./{code}/" lang="{settings.get("html_lang", code)}">{html.escape(settings["label"])}</a>'
        for code, settings in languages.items()
    )
    return f"""<!doctype html>
<html lang="{languages[default].get('html_lang', default)}">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>How-Agentic</title>
<script>
const pages = {json.dumps(slugs)};
const primary = {json.dumps(default)};
let language = primary;
try {{
  const saved = localStorage.getItem('ha-lang');
  if (Object.hasOwn(pages, saved)) language = saved;
}} catch {{ /* Storage may be disabled. */ }}
const slug = location.hash.slice(1).split(':')[0];
if (!pages[language].includes(slug) && pages[primary].includes(slug)) language = primary;
location.replace('./' + language + '/' + location.search + location.hash);
</script>
<p>{links}</p></html>"""


def build():
    config = json.loads((ROOT / 'site.json').read_text(encoding='utf-8'))
    from check_site import check
    check()
    SITE.mkdir(exist_ok=True)
    shutil.copytree(DOCS/'assets', SITE/'assets', dirs_exist_ok=True)
    template = (ROOT/'tools/reader.html').read_text(encoding='utf-8')
    languages = {k: v for k, v in config['languages'].items() if v['published']}
    pages = {code: [p for p in config['pages'] if p['file'].startswith(code + '/')]
             for code in languages}
    slugs = {code: [p['slug'] for p in rows] for code, rows in pages.items()}
    # A chapter translation can ship before its reader controls are translated.
    defaults = json.loads((DOCS/'en/reader.json').read_text(encoding='utf-8'))
    for language, settings in languages.items():
        shutil.copytree(DOCS/language, SITE/language, dirs_exist_ok=True)
        rows = pages[language]
        locale = DOCS/language/'reader.json'
        strings = defaults.copy()
        if locale.is_file():
            strings.update(json.loads(locale.read_text(encoding='utf-8')))
        nav, mapping, previous_group = [], {}, None
        for page in rows:
            if page['group'] != previous_group:
                if page['group']:
                    nav.append(f'<h2 class="nav-section">{html.escape(page["group"])}</h2>')
                previous_group = page['group']
            slug, title = page['slug'], html.escape(page['title'])
            nav.append(f'<section class="chapter-group" data-slug="{slug}"><a class="chapter-link" href="#{slug}" data-slug="{slug}"><strong>{title}</strong></a><div class="chapter-outline" data-outline-for="{slug}"></div></section>')
            mapping[slug] = {'title':page['title'], 'file':'./'+page['file'].split('/',1)[1]}
            if page.get('source'):
                source = ROOT/page['source']
                destination = SITE/page['file']
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, destination)
                mapping[slug]['source'] = page['source']
        ui = {key: value for key, value in strings.items() if key[0].islower()}
        generated = (
            f'window.HOW_AGENTIC_LANGUAGE = {json.dumps(language)};\n'
            f'window.HOW_AGENTIC_UI = {json.dumps(ui, ensure_ascii=False)};\n'
            f'window.HOW_AGENTIC_CHAPTERS = {json.dumps(mapping, ensure_ascii=False, indent=2)};\n'
        )
        (SITE/language/'chapters.js').write_text(generated, encoding='utf-8')
        page = template.replace('<!-- CHAPTER_NAV -->', '\n'.join(nav))
        options = language_options(languages, slugs, language, strings['LANGUAGE_FALLBACK'])
        page = page.replace('<!-- LANGUAGE_OPTIONS -->', options)
        strings.update(HTML_LANG=settings.get('html_lang', language),
                       LANGUAGE_NAME=settings['label'], HOME_SLUG=rows[0]['slug'])
        for token, value in strings.items():
            page = page.replace(f'<!-- {token} -->', html.escape(value, quote=True))
        (SITE/language/'index.html').write_text(page, encoding='utf-8')
    (SITE/'.nojekyll').touch()
    root_html = root_page(languages, config['default_language'], slugs)
    (SITE/'index.html').write_text(root_html, encoding='utf-8')
    print(f'Built {sum(map(len, pages.values()))} pages ({", ".join(languages)}) into {SITE}')


if __name__ == '__main__':
    build()
