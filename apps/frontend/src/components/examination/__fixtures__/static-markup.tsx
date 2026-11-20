import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import createCache from '@emotion/cache';
import { CacheProvider } from '@emotion/react';

// Test helpers: render the actual components to static HTML (no DOM library needed).

/**
 * Static markup of `element`. A fresh Emotion cache per call makes the inline style tags
 * identical between two renders of the same component tree.
 */
export function renderMarkup(element: ReactElement): string {
  const cache = createCache({ key: 'test' });
  return renderToStaticMarkup(<CacheProvider value={cache}>{element}</CacheProvider>);
}

/** Oracle: how HTML text content must encode a string (the five HTML-special characters). */
export function escapeHtmlText(text: string): string {
  let out = '';
  for (const char of text) {
    switch (char) {
      case '&':
        out += '&amp;';
        break;
      case '<':
        out += '&lt;';
        break;
      case '>':
        out += '&gt;';
        break;
      case '"':
        out += '&quot;';
        break;
      case "'":
        out += '&#x27;';
        break;
      default:
        out += char;
    }
  }
  return out;
}

/** Inverse of `escapeHtmlText`. */
export function unescapeHtmlText(html: string): string {
  return html.replace(/&(amp|lt|gt|quot|#x27);/g, (_, name: string) => {
    switch (name) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      default:
        return "'";
    }
  });
}
