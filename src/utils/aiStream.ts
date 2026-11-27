export interface AIRecalledMemorySummary {
  id: string;
  category: string;
  summary: string;
}

export interface AIResearchSource {
  title: string;
  url: string;
}

export interface AIWorkspaceAction {
  openUrl?: string;
  openLabel?: string;
  searchQuery?: string;
  createdFile?: {
    name: string;
    downloadUrl: string;
    size: number;
  };
}

export interface AIStreamResult {
  reply?: string;
  tokens?: number;
  model?: string;
  sessionId?: string;
  intent?: string;
  recalledMemories?: AIRecalledMemorySummary[];
  researchSources?: AIResearchSource[];
  workspaceAction?: AIWorkspaceAction;
  savedMemories?: Array<{ action: string; summary: string }>;
  movieResults?: import('../types/index.ts').MovieCardItem[];
}

export interface AIResearchProgress {
  stage: 'search' | 'results' | 'open' | 'read' | 'done';
  query?: string;
  url?: string;
  title?: string;
  results?: Array<{ title: string; url: string; snippet?: string }>;
}

export async function readAIStream(
  response: Response,
  onDelta: (delta: string) => void,
  onProgress?: (progress: AIResearchProgress) => void
): Promise<AIStreamResult> {
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || `AI request failed (${response.status}).`);
  }

  if (response.headers.get('content-type')?.includes('application/json')) {
    const data = await response.json();
    if (!data.success || typeof data.reply !== 'string') {
      throw new Error(data.error || 'AI returned an invalid response.');
    }
    onDelta(data.reply);
    return {
      reply: data.reply,
      tokens: data.tokens,
      model: data.model,
      sessionId: typeof data.sessionId === 'string' ? data.sessionId : undefined,
      intent: typeof data.intent === 'string' ? data.intent : undefined,
      recalledMemories: Array.isArray(data.recalledMemories) ? data.recalledMemories : undefined,
      researchSources: Array.isArray(data.researchSources) ? data.researchSources : undefined,
      workspaceAction: data.workspaceAction && typeof data.workspaceAction === 'object' ? data.workspaceAction : undefined,
      savedMemories: Array.isArray(data.savedMemories) ? data.savedMemories : undefined,
      movieResults: Array.isArray(data.movieResults) ? data.movieResults : undefined,
    };
  }

  if (!response.body) throw new Error('AI stream response body is unavailable.');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let completed = false;
  let result: AIStreamResult = {};

  const processLine = (line: string) => {
    if (!line.trim()) return;
    const chunk = JSON.parse(line);
    if (chunk.error) throw new Error(String(chunk.error));
    if (chunk.progress && typeof chunk.progress === 'object' && typeof chunk.progress.stage === 'string') {
      onProgress?.(chunk.progress as AIResearchProgress);
    }
    if (typeof chunk.delta === 'string') onDelta(chunk.delta);
    if (chunk.done) {
      completed = true;
      result = {
        reply: typeof chunk.reply === 'string' ? chunk.reply : undefined,
        tokens: chunk.tokens,
        model: chunk.model,
        sessionId: typeof chunk.sessionId === 'string' ? chunk.sessionId : undefined,
        intent: typeof chunk.intent === 'string' ? chunk.intent : undefined,
        recalledMemories: Array.isArray(chunk.recalledMemories) ? chunk.recalledMemories : undefined,
        researchSources: Array.isArray(chunk.researchSources) ? chunk.researchSources : undefined,
        workspaceAction: chunk.workspaceAction && typeof chunk.workspaceAction === 'object' ? chunk.workspaceAction : undefined,
        savedMemories: Array.isArray(chunk.savedMemories) ? chunk.savedMemories : undefined,
        movieResults: Array.isArray(chunk.movieResults) ? chunk.movieResults : undefined,
      };
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) processLine(line);
    if (done) break;
  }
  if (buffer.trim()) processLine(buffer);
  if (!completed) throw new Error('AI stream ended before completion.');
  return result;
}
