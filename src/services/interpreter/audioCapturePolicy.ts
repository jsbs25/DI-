/** Shared browser microphone constraints and playback-muting policy for live interpreting. */
export function isMicrophonePermissionError(errorName: unknown): boolean {
  return errorName === 'NotAllowedError' || errorName === 'SecurityError';
}

export function buildInterpreterMicrophoneConstraints(deviceId = ''): MediaStreamConstraints {
  const audio: MediaTrackConstraints = {
    echoCancellation: { ideal: true },
    // Keep raw voice energy; a second browser denoiser can erase quiet syllables.
    noiseSuppression: { ideal: false },
    autoGainControl: { ideal: true },
    channelCount: { ideal: 1 },
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
  };
  return { audio, video: false };
}

export function shouldMuteMicrophoneDuringPlayback(
  outputMode: 'speaker' | 'headphones',
  isPlayingOrInCooldown: boolean,
  bargeInEnabled: boolean,
): boolean {
  return outputMode === 'speaker' && isPlayingOrInCooldown && !bargeInEnabled;
}
