/**
 * ONE-ULI Speech Generation Orchestrator & Direct Speech-to-Speech Experimental Branch
 *
 * 1. Pre-conditions Arabic text with diacritics hints & dialect-aware G2P before TTS synthesis
 *    to reduce pronunciation errors in open-source engines (Piper/VITS/CosyVoice/Kokoro).
 * 2. Hard-blocks unauthorized voice cloning unless explicitly consented.
 * 3. Maintains an isolated `DirectS2SExperimentBranch` so end-to-end S2S adapters can be
 *    evaluated head-to-head against the modular pipeline on the exact same benchmark set.
 */
import type {
  SpeechSynthesisAdapter,
  SpeechSynthesisRequest,
  SpeechSynthesisResponse,
  StreamingAdapter,
  StreamingEvent,
  StreamingSessionConfig,
} from '../adapters/contracts.ts';
import { analyzeArabicSentenceMorphology, arabicToG2P } from '../arabic-lab/morphologyEngine.ts';
import { UliError, type ArabicDialectVariant, type UliLanguageCode } from '../types.ts';

export interface PreparedSpeechPayload {
  originalText: string;
  diacritizedText: string;
  phoneticG2P: string;
  speakingRate: number;
}

export function prepareTextForSpeechSynthesis(
  text: string,
  language: UliLanguageCode,
  dialect: ArabicDialectVariant = 'ar-MSA',
  speakingRate = 1.0,
): PreparedSpeechPayload {
  const clean = String(text || '').trim();
  const clampedRate = Math.max(0.7, Math.min(1.4, speakingRate));

  if (!language.toLowerCase().startsWith('ar') && !/[\u0600-\u06FF]/.test(clean)) {
    return {
      originalText: clean,
      diacritizedText: clean,
      phoneticG2P: '',
      speakingRate: clampedRate,
    };
  }

  const morph = analyzeArabicSentenceMorphology(clean, dialect);
  let diacritized = clean;
  for (const m of morph) {
    if (m.diacritizedHint && m.surface !== m.diacritizedHint) {
      diacritized = diacritized.replace(m.surface, m.diacritizedHint);
    }
  }
  const phoneticG2P = morph.map((m) => arabicToG2P(m.diacritizedHint || m.surface, dialect)).join(' ');

  return {
    originalText: clean,
    diacritizedText: diacritized,
    phoneticG2P,
    speakingRate: clampedRate,
  };
}

export class SpeechGenerationOrchestrator {
  private readonly ttsAdapters = new Map<string, SpeechSynthesisAdapter>();

  registerTtsAdapter(adapter: SpeechSynthesisAdapter): void {
    this.ttsAdapters.set(adapter.descriptor.id, adapter);
  }

  async synthesize(
    adapterId: string,
    req: SpeechSynthesisRequest,
  ): Promise<{ prepared: PreparedSpeechPayload; audio: SpeechSynthesisResponse }> {
    if (req.allowVoiceCloning) {
      throw new UliError(
        'CONSENT_REQUIRED',
        'Voice cloning is disabled by default in ONE-ULI and requires dedicated biometric authorization.',
        { retryable: false },
      );
    }
    const adapter = this.ttsAdapters.get(adapterId);
    if (!adapter) {
      throw new UliError('ADAPTER_UNAVAILABLE', `TTS adapter ${adapterId} is not registered.`, {
        retryable: false,
      });
    }

    const prepared = prepareTextForSpeechSynthesis(
      req.text,
      req.language,
      req.dialect || 'ar-MSA',
      req.speakingRate ?? 1.0,
    );

    const audio = await adapter.synthesize({
      ...req,
      diacritizedText: req.diacritizedText || prepared.diacritizedText,
      phoneticG2P: req.phoneticG2P || prepared.phoneticG2P,
      speakingRate: prepared.speakingRate,
      allowVoiceCloning: false,
    });

    return { prepared, audio };
  }
}

/**
 * Isolated Direct Speech-to-Speech Experimental Branch (Phase 9).
 * Runs independently from the production modular pipeline so both architectures
 * can be compared objectively on identical benchmark sets.
 */
export class DirectS2SExperimentBranch {
  private readonly adapters = new Map<string, StreamingAdapter>();

  registerExperimentAdapter(adapter: StreamingAdapter): void {
    this.adapters.set(adapter.descriptor.id, adapter);
  }

  listRegisteredExperiments(): Array<{ id: string; name: string; license: string; commercialAllowed: boolean }> {
    return Array.from(this.adapters.values()).map((a) => ({
      id: a.descriptor.id,
      name: a.descriptor.name,
      license: a.descriptor.license.spdxId,
      commercialAllowed: a.descriptor.license.commercialAllowed,
    }));
  }

  async openExperimentalSession(
    adapterId: string,
    config: Omit<StreamingSessionConfig, 'mode'>,
    onEvent: (ev: StreamingEvent) => void,
  ) {
    const adapter = this.adapters.get(adapterId);
    if (!adapter) {
      throw new UliError('ADAPTER_UNAVAILABLE', `Direct S2S experiment adapter ${adapterId} not found.`);
    }
    if (!adapter.descriptor.license.commercialAllowed && !config.context.allowNonCommercialResearch) {
      throw new UliError(
        'LICENSE_BLOCKED',
        `Direct S2S adapter ${adapterId} (${adapter.descriptor.license.spdxId}) is non-commercial research only.`,
      );
    }
    return await adapter.openStream(
      { ...config, mode: 'direct_s2s_experiment' },
      onEvent,
    );
  }
}
