import assert from 'node:assert/strict';
import { AsrRouter } from '../asr/router.ts';
import type {
  AsrProvider,
  AsrProviderInfo,
  AsrSessionConfig,
  RecognitionEvent,
} from '../asr/types.ts';

class FakeProvider implements AsrProvider {
  readonly info: AsrProviderInfo;
  private readonly eventHandlers = new Set<(event: RecognitionEvent) => void>();
  private readonly errorHandlers = new Set<(error: Error) => void>();
  started = 0;
  ended = 0;

  constructor(name: string, languages: string[]) {
    this.info = {
      name,
      kind: 'streaming',
      locality: 'local',
      languages,
      requiresApiKey: false,
      notes: 'test provider',
    };
  }

  async available(): Promise<boolean> { return true; }
  async startSession(_config: AsrSessionConfig): Promise<void> { this.started += 1; }
  async pushAudio(_sessionId: string, _pcm: Int16Array): Promise<void> {}
  async endSegment(_sessionId: string): Promise<void> {}
  async endSession(_sessionId: string): Promise<void> { this.ended += 1; }
  onEvent(handler: (event: RecognitionEvent) => void): () => void {
    this.eventHandlers.add(handler);
    return () => this.eventHandlers.delete(handler);
  }
  onError(handler: (error: Error) => void): () => void {
    this.errorHandlers.add(handler);
    return () => this.errorHandlers.delete(handler);
  }
  emit(event: Partial<RecognitionEvent> & Pick<RecognitionEvent, 'text' | 'status'>): void {
    const full: RecognitionEvent = {
      sessionId: 'session-1',
      segmentId: 'seg-0',
      sequenceNumber: 0,
      sourceLanguage: 'auto',
      timestamp: Date.now(),
      provider: this.info.name,
      ...event,
    };
    for (const handler of this.eventHandlers) handler(full);
  }
  async close(): Promise<void> {}
}

async function main(): Promise<void> {
  const streaming = new FakeProvider('sherpa-stream', ['zh', 'en']);
  const arabic = new FakeProvider('faster-whisper-ar', ['ar']);
  const router = new AsrRouter({ streaming, segment: arabic });
  const seen: RecognitionEvent[] = [];
  router.onEvent((event) => seen.push(event));

  await router.startSession({ sessionId: 'session-1', sourceLanguage: 'zh' });
  streaming.emit({ text: 'first segment', status: 'FINAL' });
  await router.setSourceLanguage('session-1', 'ar-JO');
  assert.equal(streaming.ended, 1, 'previous provider must be ended before switching');
  assert.equal(arabic.started, 1, 'ar-JO must route to Arabic provider');

  arabic.emit({ text: 'مرحبا', status: 'FINAL', sourceLanguage: 'ar-JO' });
  streaming.emit({ text: 'late stale result', status: 'FINAL' });
  await router.setSourceLanguage('session-1', 'zh');
  streaming.emit({ text: 'third segment', status: 'FINAL', sourceLanguage: 'zh' });

  assert.deepEqual(
    seen.map((event) => event.segmentId),
    ['route-0-seg-0', 'route-1-seg-0', 'route-2-seg-0'],
    'provider-local seg-0 IDs must never collide across route changes',
  );
  assert.deepEqual(
    seen.map((event) => event.sequenceNumber),
    [0, 1, 2],
    'sequence numbers must remain monotonic for the whole session',
  );
  assert.equal(
    router.getStats().rejectedByReason['stale-provider-event'],
    1,
    'late events from the previous provider must be rejected',
  );

  await router.endSession('session-1');
  assert.equal(router.getStats().eventsAccepted, 3);
  await router.close();
  console.log('asrRouter.test: 8 assertions passed');
}

main().catch((error: unknown) => {
  console.error('asrRouter.test FAILED:', error);
  process.exit(1);
});
