// Reads a Google News feed. Used by the Analyst, the research bot and the story behind a coin.
export const decode = s => String(s || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;|&apos;/gi, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
export const newsItems = (xml, limit = 20) => String(xml || '').split('<item>').slice(1, limit + 1).map(it => {
  const tag = k => decode((it.match(new RegExp(`<${k}>([\\s\\S]*?)</${k}>`)) || [])[1]);
  return { title: tag('title'), url: tag('link'), at: Date.parse(tag('pubDate')) || null };
});
