import '../gallery/core.js';
import '../gallery/format.js';
import '../gallery/styles.js';
import '../gallery/packs/blank.js';
import '../gallery/kit.js';
import '../gallery/delivery.js';

import '../gallery/platform-content.js';

const { checkLiteral, imageURL, localImages, providerContent } = EmailPlatformContent;
export { localImages, providerContent };

// Replace only actual references in the compiled MJML, including Outlook VML.
// Keep visible text, alt text and URLs that merely contain a local path intact.
export function applyImageURLs(html, urls) {
  function resolve(path, attr) {
    if (!/^images\/[\w.-]+$/.test(path)) return path;
    const url = imageURL(urls.get(path));
    return attr ? EmailCore.escape(url) : url;
  }
  const css = (value, attr) => value.replace(/url\(\s*(["']?)(images\/[\w.-]+)\1\s*\)/gi,
    (_, quote, path) => 'url(' + quote + resolve(path, attr) + quote + ')');
  return html.replace(/<style\b[^>]*>[\s\S]*?<\/style>|<[a-z][\w:-]*\b[^>]*>/gi, tag => {
    if (/^<style\b/i.test(tag)) return css(tag, false);
    return tag.replace(/(\s+)([\w:-]+)(\s*=\s*)(["'])(.*?)\4/gs, (match, ws, attr, eq, quote, value) => {
      const key = attr.toLowerCase();
      if (!['src', 'background', 'style'].includes(key)) return match;
      const next = key === 'style' ? css(value, true) : resolve(value, true);
      return ws + attr + eq + quote + next + quote;
    });
  });
}

// Go's html/template strips HTML comments. Retain the MJML-generated Outlook
// conditionals, including VML backgrounds, after resolving their image URLs.
// User-authored copy is escaped by the renderer and never becomes a comment.
export function listmonkHTML(html) {
  return html.replace(/<!--(?:\[if (?:mso(?: \| IE)?|!mso|lte mso 11)\]>|<!\[endif\])[\s\S]*?-->/g, comment => {
    checkLiteral(comment);
    return '{{ Safe ' + JSON.stringify(comment) + ' }}';
  });
}
