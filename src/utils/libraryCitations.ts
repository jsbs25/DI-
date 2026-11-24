import type { Book } from '../types/index.ts';

export type CitationStyle = 'gbt7714' | 'apa' | 'mla' | 'chicago' | 'bibtex';

const LOC_CLASS_MAP: Record<string, string> = {
  literature: 'PN-PZ · 文学与艺术',
  history: 'D-F · 世界历史',
  philosophy: 'B-BD · 哲学典籍',
  science: 'Q · 自然科学',
  religion: 'B-BL · 古代典籍与人文',
  islamic_studies: 'PJ · 阿拉伯语古典文献',
  education: 'L · 教育与语言',
  computer_science: 'QA76 · 计算与人工智能',
};

function shortStableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).toUpperCase().padStart(5, '0').slice(0, 5);
}

/**
 * Generates an authoritative Library of Congress–inspired accession call number
 * for any catalog book or instantly imported local work.
 */
export function generateAccessionCode(book: Book): { callNumber: string; classLabel: string } {
  const rawClass = LOC_CLASS_MAP[book.category] || 'Z1001 · 综合典藏';
  const [prefix, classLabel] = rawClass.split(' · ');
  const langTag = (book.language || 'GEN').toUpperCase();
  const code = shortStableHash(`${book.id}:${book.title}`);
  return {
    callNumber: `ONE-${prefix.split('-')[0]}-${langTag}-${code}`,
    classLabel: classLabel || '综合典藏',
  };
}

function cleanField(value?: string | null, fallback = ''): string {
  return String(value || fallback).replace(/\s+/g, ' ').trim();
}

export function formatBookCitation(book: Book, style: CitationStyle): string {
  const author = cleanField(book.author, 'Anonymous');
  const title = cleanField(book.title, 'Untitled Work');
  const publisher = cleanField(book.publisher || book.source, 'EARTH ONE World Library');
  const year = cleanField(book.year, 'n.d.');
  const url = cleanField(book.sourceUrl || book.externalReadUrl, '');

  switch (style) {
    case 'gbt7714': {
      const medium = book.formatType === 'pdf' ? '[EB/OL]' : '[M/OL]';
      return `${author}. ${title}${medium}. ${publisher}, ${year}${url ? `. ${url}` : ''}.`;
    }
    case 'apa': {
      return `${author} (${year}). *${title}*. ${publisher}.${url ? ` ${url}` : ''}`.replace(/\*/g, '');
    }
    case 'mla': {
      return `${author}. ${title}. ${publisher}, ${year}.${url ? ` ${url}.` : ''}`;
    }
    case 'chicago': {
      return `${author}. ${title}. ${publisher}, ${year}.${url ? ` ${url}.` : ''}`;
    }
    case 'bibtex': {
      const citeKey = `one_${shortStableHash(book.id || title).toLowerCase()}_${year.replace(/\D/g, '') || 'nd'}`;
      const lines = [
        `@book{${citeKey},`,
        `  author    = {${author}},`,
        `  title     = {${title}},`,
        `  publisher = {${publisher}},`,
        `  year      = {${year}},`,
      ];
      if (book.isbn) lines.push(`  isbn      = {${cleanField(book.isbn)}},`);
      if (url) lines.push(`  url       = {${url}},`);
      lines.push(`  note      = {Cataloged in EARTH ONE World Library}`);
      lines.push('}');
      return lines.join('\n');
    }
  }
}

export function buildRisRecord(book: Book): string {
  const { callNumber } = generateAccessionCode(book);
  const lines = [
    'TY  - BOOK',
    `TI  - ${cleanField(book.title)}`,
    `AU  - ${cleanField(book.author, 'Unknown')}`,
    `PB  - ${cleanField(book.publisher || book.source, 'EARTH ONE World Library')}`,
    `PY  - ${cleanField(book.year, '')}`,
    `LA  - ${cleanField(book.language, 'en')}`,
    `CN  - ${callNumber}`,
  ];
  if (book.isbn) lines.push(`SN  - ${cleanField(book.isbn)}`);
  if (book.sourceUrl) lines.push(`UR  - ${cleanField(book.sourceUrl)}`);
  if (book.description) lines.push(`AB  - ${cleanField(book.description).slice(0, 500)}`);
  lines.push('ER  -');
  return lines.join('\n');
}

export function triggerTextDownload(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
