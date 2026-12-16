import {
  buildStyleAndGlossaryHint,
  type InterpreterGlossaryEntry,
  type InterpreterTone,
} from './translationEngine.ts';

export function buildLiveTranslationInstruction(opts: {
  sourceLanguage: string;
  tone?: InterpreterTone;
  glossary?: InterpreterGlossaryEntry[];
}): string | undefined {
  const sourceLanguage = String(opts.sourceLanguage || '').trim().toLowerCase().split(/[-_]/)[0];
  const guidance: string[] = [];

  if (sourceLanguage === 'ar') {
    guidance.push(
      'The source speech may include Jordanian and Levantine colloquial Arabic, regional idioms, and natural Arabic-English code-switching. Preserve the speaker’s intended meaning and conversational register rather than translating dialect expressions word-for-word.',
    );
  }

  const styleAndGlossary = buildStyleAndGlossaryHint(opts.tone, opts.glossary);
  if (styleAndGlossary) guidance.push(styleAndGlossary);

  return guidance.length > 0 ? guidance.join('\n') : undefined;
}
