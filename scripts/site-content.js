/* global hexo */
'use strict';

const { full_url_for: fullUrl, stripHTML } = require('hexo-util');

hexo.locals.set('essays', () => {
  const welcome = hexo.theme.config.home_welcome_post;
  return hexo.locals.get('posts').sort('-date').toArray()
    .filter(post => !post.novel && !post.password && (!welcome || post.abbrlink !== welcome));
});

// The sitemap plugin only sees source pages. Supply the generated book
// directories without inserting synthetic pages into the Hexo database.
const sitemap = hexo.extend.generator.get('sitemap');
hexo.extend.generator.register('sitemap', function(locals) {
  const pages = locals.pages.toArray()
    .filter(page => page.path.endsWith('.html') && page.sitemap !== false)
    .map(page => ({
      source: page.source, updated: page.updated, date: page.date,
      permalink: fullUrl.call(this, page.path.replace(/(^|\/)index\.html$/, '$1'))
    }));
  for (const path of ['novels/', ...locals.library.books.map(book => book.path)]) {
    pages.push({ source: path + 'index.html', permalink: fullUrl.call(this, path) });
  }
  return sitemap.call(this, { ...locals, pages: { toArray: () => pages } });
});

function xml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function feed(path, title, posts) {
  const items = posts.slice(0, 60).map(post => {
    const link = xml(post.permalink);
    const text = stripHTML(post.description || post.excerpt || post.content || '').trim().replace(/\s+/g, ' ');
    const excerpt = Array.from(text.slice(0, 240)).slice(0, 120).join('');
    return `<item>
  <title>${xml(post.title || '无题')}</title>
  <link>${link}</link>
  <guid isPermaLink="true">${link}</guid>
  <pubDate>${post.date.toDate().toUTCString()}</pubDate>
  <description>${xml(excerpt + (text.length > excerpt.length ? '…' : ''))}</description>
</item>`;
  });
  return {
    path: path + 'rss.xml',
    data: `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>${xml(title)}</title>
<link>${xml(fullUrl.call(hexo, path))}</link>
<language>${xml(hexo.config.language)}</language>
<description>${xml(hexo.config.description)}</description>
${items.join('\n')}
</channel></rss>\n`
  };
}

hexo.extend.generator.register('site-feeds', function({ posts, library, essays }) {
  const novels = posts.sort('-date').toArray().filter(post => library.chaptersByPath.has(post.path));
  const all = [...essays, ...novels].sort((a, b) => b.date - a.date);
  const { title } = this.config;
  return [
    feed('', title, all),
    feed('novels/', title + ' · 小说', novels),
    feed('essays/', title + ' · 随笔', essays)
  ];
});
