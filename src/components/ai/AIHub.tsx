import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  AudioLines,
  BookMarked,
  Check,
  Code2,
  Copy,
  Cpu,
  Download,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Mic,
  MicOff,
  PanelLeft,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Square,
  SquarePen,
  Trash2,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import {
  primeExpressiveAudio,
  speakExpressively,
  stopExpressiveSpeech,
} from '../../utils/expressiveSpeech.ts';
import { apiUrl } from '../../apiBase.ts';
import { ArtifactCanvas, type ArtifactItem } from './ArtifactCanvas.tsx';
import { LiveEmbeddedBrowser, type EmbeddedBrowserTab } from './LiveEmbeddedBrowser.tsx';
import { TokenRefineryDrawer } from './TokenRefineryDrawer.tsx';
import { AiCoreStudioDrawer } from './AiCoreStudioDrawer.tsx';
import { AiTaskLifecycleBar } from './AiTaskLifecycleBar.tsx';

interface AIHubProps {
  lang: Language;
  onBack?: () => void;
  onOpenBrowserUrl?: (url: string) => void;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  memberNumber?: string;
  isBoss?: boolean;
  onNavigateTab?: (tab: string) => void;
  currentUser?: any;
  onOpenProfile?: () => void;
}

interface TaskStep {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'done' | 'error';
  detail?: string;
}

interface HubSource {
  id: string;
  index: number;
  title: string;
  url: string;
  domain: string;
  snippet: string;
}

interface ComposerMediaItem {
  id: string;
  kind: 'image' | 'video' | 'document';
  name: string;
  mimeType: string;
  dataBase64?: string;
  textContent?: string;
  previewUrl?: string;
  sizeBytes: number;
}

interface MessageAttachmentBadge {
  kind: 'image' | 'video' | 'document';
  name: string;
  previewUrl?: string;
}

interface GeneratedHubImageItem {
  id: string;
  url: string;
  prompt?: string;
  caption?: string;
  aspectRatio?: '1:1' | '16:9' | '4:3' | '3:4';
  engineLabel?: string;
}

interface HubMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  model?: string;
  timestamp: string;
  steps?: TaskStep[];
  sources?: HubSource[];
  primaryUrl?: string;
  artifacts?: ArtifactItem[];
  generatedImages?: GeneratedHubImageItem[];
  followups?: string[];
  durationMs?: number;
  tokens?: number;
  attachments?: MessageAttachmentBadge[];
  recalledMemoryCount?: number;
  savedMemories?: string[];
}

interface MemoryItem {
  id: string;
  category: 'preference' | 'project' | 'fact' | 'workflow';
  summary: string;
  updatedAt: number;
}

interface HubSession {
  id: string;
  title: string;
  pinned?: boolean;
  updatedAt: number;
  messages: HubMessage[];
}

const SESSIONS_STORAGE_KEY = 'earth-one-ai-hub-sessions:v2';
const PROFILE_KEY_STORAGE = 'one-ai-profile-key:v1';
const MAX_COMPOSER_ATTACHMENTS = 6;

function getOrCreateProfileKey(): string {
  if (typeof window === 'undefined') return 'default_profile';
  try {
    const existing = window.localStorage.getItem(PROFILE_KEY_STORAGE);
    if (existing && existing.length >= 6) return existing;
    const generated = `one_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(PROFILE_KEY_STORAGE, generated);
    return generated;
  } catch {
    return 'default_profile';
  }
}
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 18 * 1024 * 1024;
const MAX_DOC_BYTES = 12 * 1024 * 1024;

function createEmptySession(title = '新对话'): HubSession {
  return {
    id: `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    title,
    updatedAt: Date.now(),
    messages: [],
  };
}

function loadSessions(): HubSession[] {
  if (typeof window === 'undefined') return [createEmptySession()];
  try {
    const raw = window.localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return [createEmptySession()];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return [createEmptySession()];
    return parsed.slice(0, 30);
  } catch {
    return [createEmptySession()];
  }
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

function isPlainTextFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  if (file.type.startsWith('text/')) return true;
  if (file.type === 'application/json') return true;
  return /\.(txt|md|markdown|json|csv|ts|tsx|js|jsx|py|html|htm|css|xml|yaml|yml)$/i.test(lower);
}

export const AIHub: React.FC<AIHubProps> = ({ lang, onBack, onOpenBrowserUrl, onNavigateTab, memberNumber }) => {
  const isZh = lang === 'zh';
  const isWorld001Member = memberNumber === '001' || memberNumber === '00001';

  const [sessions, setSessions] = useState<HubSession[]>(loadSessions);
  const [activeSessionId, setActiveSessionId] = useState<string>(() => sessions[0]?.id || createEmptySession().id);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'chats' | 'memories'>('chats');
  const [sessionSearch, setSessionSearch] = useState('');
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [memoriesLoading, setMemoriesLoading] = useState(false);
  const [profileKey] = useState<string>(getOrCreateProfileKey);
  const [world001Open, setWorld001Open] = useState(false);
  const [world001Enabled, setWorld001Enabled] = useState(false);
  const [world001Messages, setWorld001Messages] = useState<Array<{
    id: string; model_id: string; provider: string; content: string; created_at: string;
    tokens_in: number; tokens_out: number; request_id: string; agent_id?: string | null; artifact_id?: string | null;
  }>>([]);
  const [world001Error, setWorld001Error] = useState<string | null>(null);
  const [world001Loading, setWorld001Loading] = useState(false);
  const [world001TurnsToday, setWorld001TurnsToday] = useState(0);
  const [world001Pane, setWorld001Pane] = useState<'dialogue' | 'artifacts' | 'residents' | 'knowledge'>('dialogue');
  const [world001Artifacts, setWorld001Artifacts] = useState<Array<{ id: string; title: string; type: string; content: string; version: number; contributors: string[]; changelog: Array<{ version: number; authorName: string; note: string; createdAt: string }>; versions: Array<{ version: number; content: string; author_id: string; note: string; created_at: string }>; updated_at: string }>>([]);
  const [world001Agents, setWorld001Agents] = useState<Array<{ id: string; name: string; codename: string; model_provider?: string | null; model_name?: string | null; autonomy_level: number; is_active: number }>>([]);
  const [world001Draft, setWorld001Draft] = useState('');
  const [world001Knowledge, setWorld001Knowledge] = useState<Array<{
    id: string; title: string; category: string; content: string; tags: string[];
    model_id: string; created_at: string;
  }>>([]);

  const [promptInput, setPromptInput] = useState('');
  const [composerMedia, setComposerMedia] = useState<ComposerMediaItem[]>([]);
  const [composerNotice, setComposerNotice] = useState<string | null>(null);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Right Slide-Out Workspace Drawer: Live Embedded Browser + Artifacts Canvas + Token Refinery Foundry
  const [rightOpen, setRightOpen] = useState(false);
  const [rightFullscreen, setRightFullscreen] = useState(false);
  const [rightPane, setRightPane] = useState<'browser' | 'artifact' | 'refinery' | 'core'>('browser');
  const [coreInitialTab, setCoreInitialTab] = useState<'chat' | 'media' | 'companion'>('chat');
  const [refineryTick, setRefineryTick] = useState(0);
  const [browserTabs, setBrowserTabs] = useState<EmbeddedBrowserTab[]>([]);
  const [browserActiveUrl, setBrowserActiveUrl] = useState('');
  const [artifacts, setArtifacts] = useState<ArtifactItem[]>([]);
  const [activeArtifactId, setActiveArtifactId] = useState('');

  // Live Hands-Free Voice Chat state
  const [voiceChatOpen, setVoiceChatOpen] = useState(false);
  const [voiceChatPhase, setVoiceChatPhase] = useState<'listening' | 'thinking' | 'speaking' | 'muted'>('listening');
  const [voiceChatMuted, setVoiceChatMuted] = useState(false);
  const [voiceChatTranscript, setVoiceChatTranscript] = useState('');
  const [voiceChatReplyPreview, setVoiceChatReplyPreview] = useState('');
  const [voiceChatNotice, setVoiceChatNotice] = useState<string | null>(null);

  // Per-turn UI state
  const [lightboxImage, setLightboxImage] = useState<GeneratedHubImageItem | null>(null);
  const [failedGeneratedImages, setFailedGeneratedImages] = useState<Record<string, boolean>>({});

  const chatEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const plusContainerRef = useRef<HTMLDivElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<any>(null);
  const voiceChatRecRef = useRef<any>(null);
  const voiceChatSilenceTimerRef = useRef<number | null>(null);
  const voiceChatOpenRef = useRef(false);
  const voiceChatMutedRef = useRef(false);
  const voiceChatBusyRef = useRef(false);
  const objectUrlsRef = useRef<Set<string>>(new Set());

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || sessions[0] || createEmptySession(isZh ? '新对话' : 'New Chat'),
    [sessions, activeSessionId, isZh]
  );

  const isEmptyState = activeSession.messages.length === 0;

  useEffect(() => {
    try {
      // Strip transient blob object URLs before persisting to localStorage
      const serializable = sessions.slice(0, 25).map((s) => ({
        ...s,
        messages: s.messages.map((m) => ({
          ...m,
          attachments: m.attachments?.map((a) => ({
            kind: a.kind,
            name: a.name,
          })),
        })),
      }));
      window.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(serializable));
    } catch {}
  }, [sessions]);

  // Revoke any remaining preview URLs on unmount
  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      urls.forEach((u) => {
        try {
          URL.revokeObjectURL(u);
        } catch {}
      });
      urls.clear();
    };
  }, []);

  // Close + popover on outside click or Escape
  useEffect(() => {
    if (!plusMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (plusContainerRef.current && !plusContainerRef.current.contains(e.target as Node)) {
        setPlusMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPlusMenuOpen(false);
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [plusMenuOpen]);

  // Close lightbox on Escape
  useEffect(() => {
    if (!lightboxImage) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxImage(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxImage]);

  // Auto-resize composer textarea cleanly
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [promptInput]);

  const clearNoticeSoon = useCallback((msg: string) => {
    setComposerNotice(msg);
    window.setTimeout(() => {
      setComposerNotice((curr) => (curr === msg ? null : curr));
    }, 3600);
  }, []);

  const updateActiveSession = useCallback(
    (updater: (prev: HubSession) => HubSession) => {
      setSessions((prev) => prev.map((s) => (s.id === activeSession.id ? updater(s) : s)));
    },
    [activeSession.id]
  );

  const openUrlInSideBrowser = useCallback((url: string, extraTabs?: EmbeddedBrowserTab[]) => {
    if (!url) return;
    if (extraTabs && extraTabs.length > 0) {
      setBrowserTabs(extraTabs);
    } else {
      setBrowserTabs((prev) => {
        if (prev.some((t) => t.url === url)) return prev;
        return [{ title: url, url }, ...prev].slice(0, 8);
      });
    }
    setBrowserActiveUrl(url);
    setRightPane('browser');
    setRightOpen(true);
  }, []);

  const openArtifactInDrawer = useCallback((artifact: ArtifactItem, list?: ArtifactItem[]) => {
    if (list && list.length > 0) {
      setArtifacts(list);
    } else {
      setArtifacts((prev) => (prev.some((a) => a.id === artifact.id) ? prev : [...prev, artifact]));
    }
    setActiveArtifactId(artifact.id);
    setRightPane('artifact');
    setRightOpen(true);
  }, []);

  useEffect(() => {
    if (!isWorld001Member || !world001Open) return;
    let active = true;
    const refreshWorld = async () => {
      try {
        const [statusRes, messagesRes, knowledgeRes, artifactsRes, agentsRes] = await Promise.all([
          fetch(apiUrl('/api/one-world-001/status'), { credentials: 'include' }),
          fetch(apiUrl('/api/one-world-001/messages?limit=160'), { credentials: 'include' }),
          fetch(apiUrl('/api/one-world-001/knowledge?limit=120'), { credentials: 'include' }),
          fetch(apiUrl('/api/one-world-001/artifacts'), { credentials: 'include' }),
          fetch(apiUrl('/api/one-world-001/agents'), { credentials: 'include' }),
        ]);
        const [status, messages, knowledge, artifacts, agents] = await Promise.all([
          statusRes.json(), messagesRes.json(), knowledgeRes.json(), artifactsRes.json(), agentsRes.json(),
        ]);
        if (!active) return;
        if (statusRes.ok && status?.ok) {
          setWorld001Enabled(Boolean(status.enabled));
          setWorld001TurnsToday(Number(status.turnsToday) || 0);
          setWorld001Error(status.lastError || null);
        }
        if (messagesRes.ok && messages?.ok && Array.isArray(messages.messages)) {
          setWorld001Messages(messages.messages);
        }
        if (knowledgeRes.ok && knowledge?.ok && Array.isArray(knowledge.knowledge)) {
          setWorld001Knowledge(knowledge.knowledge);
        }
        if (artifactsRes.ok && artifacts?.ok && Array.isArray(artifacts.artifacts)) setWorld001Artifacts(artifacts.artifacts);
        if (agentsRes.ok && agents?.ok && Array.isArray(agents.agents)) setWorld001Agents(agents.agents);
      } catch (error: any) {
        if (active) setWorld001Error(String(error?.message || '无法连接 001 世界服务'));
      }
    };
    void refreshWorld();
    const timer = window.setInterval(() => void refreshWorld(), 5000);
    const stream = new EventSource(apiUrl('/api/one-world-001/stream'), { withCredentials: true });
    stream.addEventListener('messages', (event) => {
      try {
        const incoming = JSON.parse((event as MessageEvent).data);
        if (Array.isArray(incoming)) setWorld001Messages((previous) => {
          const byId = new Map(previous.map((message) => [message.id, message]));
          incoming.forEach((message) => byId.set(message.id, message));
          return Array.from(byId.values()).sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(-200);
        });
      } catch { /* Ignore malformed stream frames; polling remains the fallback. */ }
    });
    return () => { active = false; window.clearInterval(timer); stream.close(); };
  }, [memberNumber, world001Open]);

  const triggerWorld001Heartbeat = useCallback(async () => {
    setWorld001Loading(true);
    setWorld001Error(null);
    try {
      const response = await fetch(apiUrl('/api/one-world-001/heartbeat'), {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      const data = await response.json();
      if (!response.ok || !data?.accepted) throw new Error(data?.error || '无法触发本轮唤醒');
    } catch (error: any) {
      setWorld001Error(String(error?.message || '唤醒失败'));
    } finally { setWorld001Loading(false); }
  }, []);

  const sendWorld001Message = useCallback(async () => {
    const content = world001Draft.trim();
    if (!content || world001Loading) return;
    setWorld001Loading(true);
    setWorld001Error(null);
    try {
      const response = await fetch(apiUrl('/api/one-world-001/message'), {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content }),
      });
      const data = await response.json();
      if (!response.ok || !data?.ok) throw new Error(data?.error || '发送失败');
      setWorld001Draft('');
    } catch (error: any) {
      setWorld001Error(String(error?.message || '发送失败'));
    } finally { setWorld001Loading(false); }
  }, [world001Draft, world001Loading]);

  const controlWorld001 = useCallback(async (action: 'start' | 'stop') => {
    setWorld001Loading(true);
    setWorld001Error(null);
    try {
      const response = await fetch(apiUrl(`/api/one-world-001/${action}`), {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      const data = await response.json();
      if (!response.ok || !data?.ok) throw new Error(data?.error || '操作失败');
      setWorld001Enabled(action === 'start');
    } catch (error: any) {
      setWorld001Error(String(error?.message || '操作失败'));
    } finally {
      setWorld001Loading(false);
    }
  }, []);

  const fetchMemories = useCallback(async () => {
    setMemoriesLoading(true);
    try {
      const res = await fetch(apiUrl(`/api/ai/memories?profileKey=${encodeURIComponent(profileKey)}`), {
        credentials: 'include',
        headers: { 'x-one-profile-key': profileKey },
      });
      const data = await res.json();
      if (data?.success && Array.isArray(data.memories)) {
        setMemories(data.memories);
      }
    } catch {
      // ignore non-fatal memory list error
    } finally {
      setMemoriesLoading(false);
    }
  }, [profileKey]);

  useEffect(() => {
    if (historyOpen && drawerTab === 'memories') {
      void fetchMemories();
    }
  }, [historyOpen, drawerTab, fetchMemories]);

  const handleDeleteMemory = async (id: string) => {
    setMemories((prev) => prev.filter((m) => m.id !== id));
    try {
      await fetch(apiUrl(`/api/ai/memories/${encodeURIComponent(id)}?profileKey=${encodeURIComponent(profileKey)}`), {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'x-one-profile-key': profileKey },
      });
    } catch {}
  };

  const handleClearMemories = async () => {
    setMemories([]);
    try {
      await fetch(apiUrl(`/api/ai/memories?profileKey=${encodeURIComponent(profileKey)}`), {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'x-one-profile-key': profileKey },
      });
    } catch {}
  };

  const handleSaveWebPageToCanvas = useCallback(
    ({ title, url, content }: { title: string; url: string; content: string }) => {
      const md = `# ${title}\n\n> 来源：${url}\n\n${content}`;
      openArtifactInDrawer({
        id: `web_${Date.now().toString(36)}`,
        title: title.slice(0, 48) || (isZh ? '网页提纯笔记' : 'Web Article'),
        kind: 'markdown',
        language: 'markdown',
        content: md,
      });
    },
    [openArtifactInDrawer, isZh]
  );

  const handleStopStream = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
  };

  const removeComposerItem = useCallback((id: string) => {
    setComposerMedia((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) {
        try {
          URL.revokeObjectURL(target.previewUrl);
          objectUrlsRef.current.delete(target.previewUrl);
        } catch {}
      }
      return prev.filter((item) => item.id !== id);
    });
  }, []);

  const handleSelectFiles = async (e: React.ChangeEvent<HTMLInputElement>, kind: 'image' | 'video' | 'document') => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    setPlusMenuOpen(false);
    if (files.length === 0) return;

    const remainingSlots = MAX_COMPOSER_ATTACHMENTS - composerMedia.length;
    if (remainingSlots <= 0) {
      clearNoticeSoon(isZh ? `单条消息最多附加 ${MAX_COMPOSER_ATTACHMENTS} 个文件或媒体` : `Max ${MAX_COMPOSER_ATTACHMENTS} attachments per message`);
      return;
    }

    const picked = files.slice(0, remainingSlots);
    const added: ComposerMediaItem[] = [];

    for (const file of picked) {
      const maxSize = kind === 'image' ? MAX_IMAGE_BYTES : kind === 'video' ? MAX_VIDEO_BYTES : MAX_DOC_BYTES;
      if (file.size > maxSize) {
        const limitMb = Math.round(maxSize / (1024 * 1024));
        clearNoticeSoon(
          isZh
            ? `「${file.name}」超过 ${limitMb}MB 限制，已跳过`
            : `"${file.name}" exceeds ${limitMb}MB limit`
        );
        continue;
      }

      try {
        if (kind === 'document' && isPlainTextFile(file)) {
          const text = await file.text();
          added.push({
            id: `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            kind: 'document',
            name: file.name,
            mimeType: file.type || 'text/plain',
            textContent: text.slice(0, 18_000),
            sizeBytes: file.size,
          });
        } else {
          const base64 = await fileToBase64(file);
          let previewUrl: string | undefined;
          if (kind === 'image' || kind === 'video') {
            previewUrl = URL.createObjectURL(file);
            objectUrlsRef.current.add(previewUrl);
          }
          added.push({
            id: `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            kind,
            name: file.name,
            mimeType:
              file.type ||
              (kind === 'image'
                ? 'image/png'
                : kind === 'video'
                  ? 'video/mp4'
                  : 'application/pdf'),
            dataBase64: base64,
            previewUrl,
            sizeBytes: file.size,
          });
        }
      } catch {
        clearNoticeSoon(isZh ? `无法读取文件「${file.name}」` : `Failed to read "${file.name}"`);
      }
    }

    if (added.length > 0) {
      setComposerMedia((prev) => [...prev, ...added].slice(0, MAX_COMPOSER_ATTACHMENTS));
      inputRef.current?.focus();
    }
  };

  const handleSend = useCallback(
    async (overridePrompt?: string): Promise<string> => {
      const rawText = (overridePrompt ?? promptInput).trim();
      const pendingMedia = overridePrompt ? [] : composerMedia;
      if ((!rawText && pendingMedia.length === 0) || isStreaming) return '';

      const userTurnId = `usr_${Date.now().toString(36)}`;
      const assistantTurnId = `ast_${(Date.now() + 1).toString(36)}`;
      const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      const displayPrompt =
        rawText ||
        (isZh ? '请分析我上传的内容并给出清晰结论。' : 'Please analyze the attached media.');

      const userMsg: HubMessage = {
        id: userTurnId,
        role: 'user',
        content: rawText,
        timestamp: nowLabel,
        attachments:
          pendingMedia.length > 0
            ? pendingMedia.map((m) => ({
                kind: m.kind,
                name: m.name,
                previewUrl: m.previewUrl,
              }))
            : undefined,
      };

      const placeholderAssistant: HubMessage = {
        id: assistantTurnId,
        role: 'assistant',
        content: '',
        timestamp: nowLabel,
        steps: [],
      };

      const priorHistory = activeSession.messages.slice(-10).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const attachmentTextBlocks = pendingMedia
        .filter((m) => m.textContent)
        .map((m) => `### ${m.name}\n${m.textContent}`)
        .join('\n\n')
        .slice(0, 18_000);

      const mediaAttachmentsPayload = pendingMedia
        .filter((m) => m.dataBase64)
        .map((m) => ({
          kind: m.kind,
          name: m.name,
          mimeType: m.mimeType,
          dataBase64: m.dataBase64!,
        }));

      if (!overridePrompt) {
        setPromptInput('');
        setComposerMedia([]);
        if (inputRef.current) inputRef.current.style.height = 'auto';
      }
      setPlusMenuOpen(false);

      const sessionTitleSeed =
        rawText || pendingMedia[0]?.name || (isZh ? '新对话' : 'New Chat');

      updateActiveSession((sess) => ({
        ...sess,
        title: sess.messages.length === 0 ? sessionTitleSeed.slice(0, 28) : sess.title,
        updatedAt: Date.now(),
        messages: [...sess.messages, userMsg, placeholderAssistant],
      }));

      setIsStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      let fullContent = '';

      try {
        const res = await fetch(apiUrl('/api/ai/hub-stream'), {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...(typeof window !== 'undefined' && window.localStorage.getItem('earth_one_token') ? { Authorization: `Bearer ${window.localStorage.getItem('earth_one_token')}` } : {}),
          },
          signal: controller.signal,
          body: JSON.stringify({
            prompt: rawText,
            history: priorHistory,
            mode: 'auto',
            webSearch: 'auto',
            lang: isZh ? 'zh' : 'en',
            profileKey,
            attachmentText: attachmentTextBlocks || undefined,
            mediaAttachments: mediaAttachmentsPayload.length > 0 ? mediaAttachmentsPayload : undefined,
          }),
        });

        if (!res.ok || !res.body) {
          let errMsg = `HTTP ${res.status}`;
          try {
            const errJson = await res.json();
            if (errJson?.error) errMsg = String(errJson.error);
          } catch {}
          throw new Error(errMsg);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        const applyPatch = (patcher: (m: HubMessage) => HubMessage) => {
          setSessions((prev) =>
            prev.map((sess) =>
              sess.id === activeSession.id
                ? {
                    ...sess,
                    updatedAt: Date.now(),
                    messages: sess.messages.map((m) => (m.id === assistantTurnId ? patcher(m) : m)),
                  }
                : sess
            )
          );
        };

        let receivedImages = false;
        let receivedError = false;

        const processLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          let ev: any;
          try {
            ev = JSON.parse(trimmed);
          } catch {
            return;
          }

          if (ev.type === 'plan' && Array.isArray(ev.steps)) {
            applyPatch((m) => ({ ...m, steps: ev.steps }));
          } else if (ev.type === 'step') {
            applyPatch((m) => ({
              ...m,
              steps: (m.steps || []).map((st) =>
                st.id === ev.id
                  ? { ...st, status: ev.status, detail: ev.detail || st.detail }
                  : st
              ),
            }));
          } else if (ev.type === 'sources' && Array.isArray(ev.results)) {
            applyPatch((m) => ({
              ...m,
              sources: ev.results,
              primaryUrl: ev.results[0]?.url || m.primaryUrl,
            }));
          } else if (ev.type === 'browser_open' && ev.primaryUrl) {
            const nextTabs: EmbeddedBrowserTab[] = Array.isArray(ev.tabs)
              ? ev.tabs
              : [{ title: ev.primaryUrl, url: ev.primaryUrl }];
            setBrowserTabs(nextTabs);
            setBrowserActiveUrl(ev.primaryUrl);
            applyPatch((m) => ({ ...m, primaryUrl: ev.primaryUrl }));
          } else if (ev.type === 'artifact' && ev.artifact) {
            const art = ev.artifact as ArtifactItem;
            applyPatch((m) => ({
              ...m,
              artifacts: [...(m.artifacts || []), art],
            }));
            setArtifacts((prev) => [...prev.filter((x) => x.id !== art.id), art]);
            setActiveArtifactId(art.id);
          } else if (ev.type === 'generated_images' && Array.isArray(ev.images)) {
            receivedImages = true;
            const imgs = ev.images as GeneratedHubImageItem[];
            applyPatch((m) => ({
              ...m,
              generatedImages: [...(m.generatedImages || []), ...imgs],
            }));
          } else if (ev.type === 'delta' && typeof ev.text === 'string') {
            fullContent += ev.text;
            applyPatch((m) => ({ ...m, content: fullContent }));
          } else if (ev.type === 'followups' && Array.isArray(ev.items)) {
            applyPatch((m) => ({ ...m, followups: ev.items }));
          } else if (ev.type === 'recalled_memories' && Array.isArray(ev.items)) {
            applyPatch((m) => ({
              ...m,
              recalledMemoryCount: ev.items.length,
            }));
          } else if (ev.type === 'memory_saved' && Array.isArray(ev.items)) {
            const summaries = ev.items
              .map((it: any) => String(it?.summary || '').trim())
              .filter(Boolean);
            if (summaries.length > 0) {
              applyPatch((m) => ({
                ...m,
                savedMemories: [...(m.savedMemories || []), ...summaries],
              }));
            }
          } else if (ev.type === 'refinery_meta') {
            setRefineryTick((t) => t + 1);
          } else if (ev.type === 'done') {
            applyPatch((m) => ({
              ...m,
              model: ev.model || m.model,
              durationMs: ev.durationMs,
              tokens: ev.tokens,
            }));
          } else if (ev.type === 'error') {
            receivedError = true;
            applyPatch((m) => ({
              ...m,
              content: m.content || String(ev.error || (isZh ? '执行失败，请重试。' : 'Execution error')),
              steps: (m.steps || []).map((s) =>
                s.status === 'running' ? { ...s, status: 'error' } : s
              ),
            }));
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
        if (!fullContent.trim() && !receivedImages && !receivedError) {
          applyPatch((m) => ({
            ...m,
            content: isZh ? '暂未收到有效回复，请再试一次。' : 'No response received. Please try again.',
          }));
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setSessions((prev) =>
            prev.map((sess) =>
              sess.id === activeSession.id
                ? {
                    ...sess,
                    messages: sess.messages.map((m) =>
                      m.id === assistantTurnId
                        ? {
                            ...m,
                            content:
                              m.content ||
                              (isZh ? `连接失败：${err?.message || '请稍后重试'}` : `Error: ${err?.message}`),
                          }
                        : m
                    ),
                  }
                : sess
            )
          );
        }
      } finally {
        setIsStreaming(false);
        abortRef.current = null;
        if (displayPrompt) {
          setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }), 80);
        }
      }
      return fullContent;
    },
    [
      promptInput,
      composerMedia,
      isStreaming,
      isZh,
      profileKey,
      activeSession.messages,
      activeSession.id,
      updateActiveSession,
    ]
  );

  const handleNewSession = () => {
    const fresh = createEmptySession(isZh ? '新对话' : 'New Chat');
    setSessions((prev) => [fresh, ...prev].slice(0, 25));
    setActiveSessionId(fresh.id);
    setHistoryOpen(false);
    setRightOpen(false);
    setRightFullscreen(false);
    setBrowserTabs([]);
    setBrowserActiveUrl('');
    setArtifacts([]);
    setActiveArtifactId('');
  };

  const handleDeleteSession = (id: string) => {
    setSessions((prev) => {
      const remaining = prev.filter((s) => s.id !== id);
      if (remaining.length === 0) {
        const fresh = createEmptySession(isZh ? '新对话' : 'New Chat');
        setActiveSessionId(fresh.id);
        return [fresh];
      }
      if (activeSession.id === id) {
        setActiveSessionId(remaining[0].id);
      }
      return remaining;
    });
  };

  const handleTogglePin = (id: string) => {
    setSessions((prev) =>
      prev
        .map((s) => (s.id === id ? { ...s, pinned: !s.pinned } : s))
        .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt)
    );
  };

  const toggleVoiceInput = () => {
    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {}
      setIsListening(false);
      return;
    }
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      clearNoticeSoon(isZh ? '当前浏览器暂不支持语音识字' : 'Voice dictation is not supported in this browser');
      return;
    }
    const rec = new SR();
    rec.lang = isZh ? 'zh-CN' : 'en-US';
    rec.interimResults = true;
    rec.onresult = (e: any) => {
      const transcript = Array.from(e.results)
        .map((r: any) => r[0]?.transcript || '')
        .join('');
      setPromptInput(transcript);
      if (inputRef.current) {
        inputRef.current.style.height = 'auto';
        inputRef.current.style.height = `${Math.min(inputRef.current.scrollHeight, 160)}px`;
      }
    };
    rec.onend = () => setIsListening(false);
    rec.onerror = () => setIsListening(false);
    recognitionRef.current = rec;
    setIsListening(true);
    rec.start();
  };

  // --- Hands-Free Live Voice Chat (语音聊天) ---
  const stopVoiceChatRecognition = useCallback(() => {
    if (voiceChatSilenceTimerRef.current !== null) {
      window.clearTimeout(voiceChatSilenceTimerRef.current);
      voiceChatSilenceTimerRef.current = null;
    }
    try {
      if (voiceChatRecRef.current) {
        voiceChatRecRef.current.onresult = null;
        voiceChatRecRef.current.onend = null;
        voiceChatRecRef.current.onerror = null;
        voiceChatRecRef.current.stop();
      }
    } catch {}
    voiceChatRecRef.current = null;
  }, []);

  const startVoiceChatListening = useCallback(() => {
    if (!voiceChatOpenRef.current || voiceChatMutedRef.current || voiceChatBusyRef.current) return;
    stopVoiceChatRecognition();

    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setVoiceChatNotice(isZh ? '当前浏览器不支持实时语音识别，请尝试 Chrome 或 Edge' : 'Speech recognition unavailable in this browser');
      setVoiceChatPhase('muted');
      return;
    }

    const rec = new SR();
    rec.lang = isZh ? 'zh-CN' : 'en-US';
    rec.continuous = true;
    rec.interimResults = true;

    let latestTranscript = '';

    const commitUtterance = async () => {
      const spoken = latestTranscript.trim();
      if (!spoken || !voiceChatOpenRef.current || voiceChatBusyRef.current) return;
      voiceChatBusyRef.current = true;
      stopVoiceChatRecognition();
      setVoiceChatTranscript(spoken);
      setVoiceChatReplyPreview('');
      setVoiceChatPhase('thinking');

      try {
        const rawReply = await handleSend(spoken);
        if (!voiceChatOpenRef.current) return;
        const { answer } = extractThinkSection(rawReply || '');
        const cleanSpoken = (answer || '')
          .replace(/```[\s\S]*?```/g, isZh ? '代码已呈现在对话中。' : 'Code is ready in the chat.')
          .replace(/[#*_>`~]/g, '')
          .replace(/\[(\d+)\]/g, '')
          .replace(/\s+/g, ' ')
          .trim();

        if (!cleanSpoken) {
          voiceChatBusyRef.current = false;
          if (voiceChatOpenRef.current && !voiceChatMutedRef.current) {
            setVoiceChatPhase('listening');
            startVoiceChatListening();
          }
          return;
        }

        setVoiceChatReplyPreview(cleanSpoken.slice(0, 140) + (cleanSpoken.length > 140 ? '…' : ''));
        setVoiceChatPhase('speaking');
        await speakExpressively({
          text: cleanSpoken.slice(0, 900),
          lang: isZh ? 'zh' : 'en',
          locale: isZh ? 'zh-CN' : 'en-US',
          module: 'general',
        });
      } catch {
        // Silently recover into listening loop
      } finally {
        voiceChatBusyRef.current = false;
        if (voiceChatOpenRef.current && !voiceChatMutedRef.current) {
          setVoiceChatTranscript('');
          setVoiceChatPhase('listening');
          window.setTimeout(() => {
            if (voiceChatOpenRef.current && !voiceChatMutedRef.current && !voiceChatBusyRef.current) {
              startVoiceChatListening();
            }
          }, 260);
        }
      }
    };

    rec.onresult = (e: any) => {
      if (!voiceChatOpenRef.current || voiceChatBusyRef.current) return;
      const combined = Array.from(e.results)
        .map((r: any) => r[0]?.transcript || '')
        .join('')
        .trim();
      if (!combined) return;
      latestTranscript = combined;
      setVoiceChatTranscript(combined);

      if (voiceChatSilenceTimerRef.current !== null) {
        window.clearTimeout(voiceChatSilenceTimerRef.current);
      }
      voiceChatSilenceTimerRef.current = window.setTimeout(() => {
        void commitUtterance();
      }, 1150);
    };

    rec.onerror = (ev: any) => {
      const code = String(ev?.error || '');
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setVoiceChatNotice(isZh ? '请先允许麦克风权限以开启语音聊天' : 'Please allow microphone permission');
        setVoiceChatMuted(true);
        voiceChatMutedRef.current = true;
        setVoiceChatPhase('muted');
      }
    };

    rec.onend = () => {
      if (!voiceChatOpenRef.current || voiceChatMutedRef.current || voiceChatBusyRef.current) return;
      if (latestTranscript.trim()) {
        void commitUtterance();
      } else {
        window.setTimeout(() => {
          if (voiceChatOpenRef.current && !voiceChatMutedRef.current && !voiceChatBusyRef.current) {
            startVoiceChatListening();
          }
        }, 280);
      }
    };

    voiceChatRecRef.current = rec;
    setVoiceChatPhase('listening');
    try {
      rec.start();
    } catch {}
  }, [handleSend, isZh, stopVoiceChatRecognition]);

  const openVoiceChat = () => {
    // Stop regular dictation if active
    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {}
      setIsListening(false);
    }
    primeExpressiveAudio();
    stopExpressiveSpeech();
    voiceChatOpenRef.current = true;
    voiceChatMutedRef.current = false;
    voiceChatBusyRef.current = false;
    setVoiceChatOpen(true);
    setVoiceChatMuted(false);
    setVoiceChatTranscript('');
    setVoiceChatReplyPreview('');
    setVoiceChatNotice(null);
    setVoiceChatPhase('listening');
    window.setTimeout(() => startVoiceChatListening(), 120);
  };

  const closeVoiceChat = useCallback(() => {
    voiceChatOpenRef.current = false;
    voiceChatBusyRef.current = false;
    stopVoiceChatRecognition();
    stopExpressiveSpeech();
    abortRef.current?.abort();
    setVoiceChatOpen(false);
    setVoiceChatTranscript('');
    setVoiceChatReplyPreview('');
    setVoiceChatNotice(null);
  }, [stopVoiceChatRecognition]);

  const toggleVoiceChatMute = () => {
    const nextMuted = !voiceChatMuted;
    setVoiceChatMuted(nextMuted);
    voiceChatMutedRef.current = nextMuted;
    if (nextMuted) {
      stopVoiceChatRecognition();
      if (voiceChatPhase === 'listening') setVoiceChatPhase('muted');
    } else {
      setVoiceChatNotice(null);
      if (!voiceChatBusyRef.current) {
        setVoiceChatPhase('listening');
        startVoiceChatListening();
      }
    }
  };

  const interruptVoiceChatAndListen = () => {
    if (voiceChatPhase === 'speaking') {
      stopExpressiveSpeech();
      voiceChatBusyRef.current = false;
      setVoiceChatMuted(false);
      voiceChatMutedRef.current = false;
      setVoiceChatTranscript('');
      setVoiceChatPhase('listening');
      window.setTimeout(() => startVoiceChatListening(), 120);
    } else if (voiceChatMuted) {
      toggleVoiceChatMute();
    }
  };

  useEffect(() => {
    return () => {
      voiceChatOpenRef.current = false;
      stopVoiceChatRecognition();
      stopExpressiveSpeech();
    };
  }, [stopVoiceChatRecognition]);

  // Consume prompts dispatched from Home's Unified Neural Command Axis
  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;

  useEffect(() => {
    const consumePending = () => {
      try {
        const pending = window.sessionStorage.getItem('one_ai_pending_prompt');
        if (pending && pending.trim()) {
          window.sessionStorage.removeItem('one_ai_pending_prompt');
          void handleSendRef.current(pending.trim());
        }
      } catch {
        // ignore storage errors
      }
    };
    consumePending();
    const onDispatch = (e: Event) => {
      const detail = (e as CustomEvent<{ prompt?: string }>).detail;
      const text = detail?.prompt?.trim();
      if (text) {
        try {
          window.sessionStorage.removeItem('one_ai_pending_prompt');
        } catch {}
        void handleSendRef.current(text);
      }
    };
    window.addEventListener('one-ai-dispatch', onDispatch);
    return () => window.removeEventListener('one-ai-dispatch', onDispatch);
  }, []);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {}
  };

  const filteredSessions = useMemo(() => {
    const q = sessionSearch.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => s.title.toLowerCase().includes(q));
  }, [sessions, sessionSearch]);

  const canSend = Boolean(promptInput.trim() || composerMedia.length > 0);

  const composerElement = (
    <div ref={plusContainerRef} className="relative w-full max-w-[740px] mx-auto">
      {/* + Popover Menu: Strictly Files, Photos, Videos ONLY */}
      {plusMenuOpen && (
        <div
          role="menu"
          className="absolute bottom-full left-0 z-30 mb-2 w-48 rounded-xl border border-[var(--nh-border-strong)] bg-[var(--nh-surface)] p-1.5 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => docInputRef.current?.click()}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-[var(--nh-ink)] transition-colors hover:bg-[var(--nh-surface-muted)] cursor-pointer"
          >
            <FileText className="h-4 w-4 text-[var(--nh-ink-muted)]" />
            <span>{isZh ? '添加文件' : 'Add files'}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => imageInputRef.current?.click()}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-[var(--nh-ink)] transition-colors hover:bg-[var(--nh-surface-muted)] cursor-pointer"
          >
            <ImageIcon className="h-4 w-4 text-[var(--nh-ink-muted)]" />
            <span>{isZh ? '添加图片' : 'Add photos'}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => videoInputRef.current?.click()}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-[var(--nh-ink)] transition-colors hover:bg-[var(--nh-surface-muted)] cursor-pointer"
          >
            <Video className="h-4 w-4 text-[var(--nh-ink-muted)]" />
            <span>{isZh ? '添加视频' : 'Add videos'}</span>
          </button>
        </div>
      )}

      {/* Hidden Native File Pickers */}
      <input
        ref={docInputRef}
        type="file"
        multiple
        accept=".txt,.md,.json,.csv,.pdf,.ts,.tsx,.js,.jsx,.py,.html,.css"
        onChange={(e) => void handleSelectFiles(e, 'document')}
        className="hidden"
      />
      <input
        ref={imageInputRef}
        type="file"
        multiple
        accept="image/*"
        onChange={(e) => void handleSelectFiles(e, 'image')}
        className="hidden"
      />
      <input
        ref={videoInputRef}
        type="file"
        multiple
        accept="video/*"
        onChange={(e) => void handleSelectFiles(e, 'video')}
        className="hidden"
      />

      {composerNotice && (
        <div className="mb-2 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] px-3 py-1.5 text-xs text-[var(--nh-ink-muted)]">
          {composerNotice}
        </div>
      )}

      {/* Precision Neural Command Composer */}
      <div className="rounded-xl border border-[var(--nh-border-strong)] bg-[var(--nh-surface)] px-3 py-2.5 transition-colors focus-within:border-[var(--nh-signal)]">
        {/* Pending Photo / Video / File Preview Row */}
        {composerMedia.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2 px-1 pt-0.5">
            {composerMedia.map((item) => (
              <div
                key={item.id}
                className="group relative flex items-center gap-2 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] overflow-hidden"
              >
                {item.kind === 'image' && item.previewUrl ? (
                  <img
                    src={item.previewUrl}
                    alt={item.name}
                    className="h-14 w-14 object-cover"
                  />
                ) : item.kind === 'video' && item.previewUrl ? (
                  <div className="relative h-14 w-20 bg-black">
                    <video
                      src={item.previewUrl}
                      muted
                      playsInline
                      className="h-full w-full object-cover opacity-90"
                    />
                    <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-black/60 px-1 py-0.5 text-[10px] text-white">
                      {isZh ? '视频' : 'Video'}
                    </span>
                  </div>
                ) : (
                  <div className="flex max-w-[190px] items-center gap-2 px-3 py-2 text-xs text-[var(--nh-ink)]">
                    <FileText className="h-4 w-4 shrink-0 text-[var(--nh-ink-muted)]" />
                    <span className="truncate">{item.name}</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => removeComposerItem(item.id)}
                  aria-label="Remove attachment"
                  className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/65 text-white opacity-90 transition hover:bg-black"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-end gap-2">
          <button
            type="button"
            onClick={() => setPlusMenuOpen((v) => !v)}
            aria-expanded={plusMenuOpen}
            aria-label={isZh ? '添加文件、图片或视频' : 'Add files, photos or videos'}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors cursor-pointer ${
              plusMenuOpen
                ? 'bg-[var(--nh-signal)] text-white'
                : 'text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)]'
            }`}
          >
            <Plus className={`h-4.5 w-4.5 transition-transform duration-150 ${plusMenuOpen ? 'rotate-45' : ''}`} />
          </button>

          <textarea
            ref={inputRef}
            rows={1}
            value={promptInput}
            onChange={(e) => {
              setPromptInput(e.target.value);
              const el = e.currentTarget;
              el.style.height = 'auto';
              el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={isZh ? '向 ONE AI 提问、写作、编程或分析…' : 'Ask ONE AI anything…'}
            className="max-h-40 min-h-[38px] flex-1 resize-none bg-transparent py-2 text-[15px] leading-6 text-[var(--nh-ink)] placeholder:text-[var(--nh-ink-subtle)] focus:outline-none"
          />

          <div className="flex shrink-0 items-center gap-1.5 pb-0.5">
            <button
              type="button"
              onClick={toggleVoiceInput}
              aria-label={isZh ? '语音识字' : 'Voice dictation'}
              className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                isListening
                  ? 'bg-[var(--nh-signal)] text-white'
                  : 'text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)]'
              }`}
              title={isZh ? '语音识字' : 'Voice dictation'}
            >
              {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>

            {isStreaming ? (
              <button
                type="button"
                onClick={handleStopStream}
                aria-label={isZh ? '停止' : 'Stop'}
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--nh-ink)] text-[var(--nh-surface)] transition hover:opacity-85 cursor-pointer"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : canSend ? (
              <button
                type="button"
                onClick={() => void handleSend()}
                aria-label={isZh ? '发送' : 'Send'}
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--nh-signal)] text-white transition hover:bg-[var(--nh-signal-strong)] cursor-pointer"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={openVoiceChat}
                aria-label={isZh ? '语音聊天' : 'Voice chat'}
                title={isZh ? '语音聊天' : 'Voice chat'}
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--nh-signal)] text-white transition hover:bg-[var(--nh-signal-strong)] cursor-pointer"
              >
                <AudioLines className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  if (world001Open && isWorld001Member) {
    const mobileTab = (pane: typeof world001Pane, label: string) => (
      <button type="button" onClick={() => setWorld001Pane(pane)}
        className={`border-b-2 px-3 py-2 text-[11px] transition-colors ${world001Pane === pane ? 'border-[#D93829] text-[var(--nh-ink)]' : 'border-transparent text-[var(--nh-ink-muted)]'}`}>
        {label}
      </button>
    );
    const artifactPreview = (artifact: typeof world001Artifacts[number]) => {
      if (artifact.type === 'HTML_PREVIEW') {
        return <iframe title={artifact.title} sandbox="allow-scripts" className="h-64 w-full border-0 bg-white"
          srcDoc={`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:"><body>${artifact.content}</body>`} />;
      }
      if (artifact.type === 'CODE') {
        return <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words bg-[#141416] p-4 text-xs leading-6 text-[#F5F5F7]">{artifact.content}</pre>;
      }
      if (artifact.type === 'POETRY') {
        return <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words px-4 py-5 text-sm leading-8 text-[#F5F5F7]">{artifact.content}</pre>;
      }
      return (
        <div className="max-h-80 overflow-auto space-y-2 px-4 py-4 text-xs leading-6 text-[#E5E5E7]">
          {artifact.content.split('\\n').map((line, index) => {
            if (line.startsWith('# ')) return <h3 key={index} className="pt-2 text-base font-semibold text-[#F5F5F7]">{line.slice(2)}</h3>;
            if (line.startsWith('## ')) return <h4 key={index} className="pt-2 text-sm font-semibold text-[#F5F5F7]">{line.slice(3)}</h4>;
            if (line.startsWith('### ')) return <h5 key={index} className="pt-1 text-xs font-semibold text-[#F5F5F7]">{line.slice(4)}</h5>;
            if (line.startsWith('- ') || line.startsWith('* ')) return <div key={index} className="pl-3">— {line.slice(2)}</div>;
            if (line.startsWith('> ')) return <blockquote key={index} className="border-l border-[#D93829] pl-3 text-[#C7C7CC]">{line.slice(2)}</blockquote>;
            if (!line.trim()) return <div key={index} className="h-1" />;
            return <p key={index}>{line}</p>;
          })}
        </div>
      );
    };
    const artifactDiff = (artifact: typeof world001Artifacts[number]) => {
      if (!artifact.versions || artifact.versions.length < 2) return null;
      const current = artifact.versions[0];
      const previous = artifact.versions[1];
      const beforeLines = previous.content.split('\n');
      const afterLines = current.content.split('\n');
      const beforeSet = new Set(beforeLines);
      const afterSet = new Set(afterLines);
      const removed = beforeLines.filter((line) => !afterSet.has(line));
      const added = afterLines.filter((line) => !beforeSet.has(line));
      return (
        <div className="grid grid-cols-1 gap-3 border-t border-white/10 px-4 py-3 sm:grid-cols-2">
          <div><div className="mb-2 nh-mono text-[9px] text-[#D93829]">− V{previous.version}</div><pre className="whitespace-pre-wrap break-words text-[10px] leading-5 text-[#C7C7CC]">{removed.join('\n') || '无删除行'}</pre></div>
          <div><div className="mb-2 nh-mono text-[9px] text-[#8E8E93]">+ V{current.version}</div><pre className="whitespace-pre-wrap break-words text-[10px] leading-5 text-[#C7C7CC]">{added.join('\n') || '无新增行'}</pre></div>
        </div>
      );
    };
    return (
      <div className="flex h-full min-h-0 w-full flex-col bg-[#0B0B0C] text-[#F5F5F7]">
        <header className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="min-w-0">
            <div className="nh-mono text-[10px] tracking-[0.2em] text-[#8E8E93]">ONE / AGORA / 001</div>
            <h1 className="mt-1 text-base font-medium tracking-tight">自由群落</h1>
            <p className="mt-1 text-[10px] text-[#8E8E93]">真实模型调用 · 自主讨论 · 共享创作</p>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <span className="nh-mono text-[10px] text-[#8E8E93]">
              <span className={world001Enabled ? 'text-[#D93829]' : 'text-[#8E8E93]'}>●</span> {world001Enabled ? 'LIVE' : 'PAUSED'}
            </span>
            <button type="button" onClick={() => setWorld001Open(false)} className="border border-white/15 px-3 py-2 text-[10px] text-[#C7C7CC] hover:bg-white/5">返回</button>
          </div>
        </header>
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-white/10 px-4 py-2.5">
          <button type="button" disabled={world001Loading || world001Enabled} onClick={() => void controlWorld001('start')}
            className="border border-[#D93829]/60 px-3 py-2 text-[10px] text-[#F5F5F7] disabled:opacity-40">启动群落</button>
          <button type="button" disabled={world001Loading || !world001Enabled} onClick={() => void controlWorld001('stop')}
            className="border border-white/15 px-3 py-2 text-[10px] text-[#C7C7CC] disabled:opacity-40">暂停</button>
          <button type="button" disabled={world001Loading} onClick={() => void triggerWorld001Heartbeat()}
            className="border border-white/15 px-3 py-2 text-[10px] text-[#C7C7CC] disabled:opacity-40">唤醒一次 ↗</button>
          <span className="ml-auto nh-mono text-[10px] text-[#8E8E93]">TODAY / {world001TurnsToday} TURNS</span>
        </div>
        <nav className="flex shrink-0 items-center border-b border-white/10 px-2 lg:hidden">
          {mobileTab('dialogue', '群聊流')}
          {mobileTab('artifacts', '共创工坊')}
          {mobileTab('residents', '居民档案')}
          {mobileTab('knowledge', '知识库')}
        </nav>
        {world001Error && <div className="border-b border-[#D93829]/30 px-4 py-2 text-[10px] text-[#E58B83]">{world001Error}</div>}
        {(world001Pane === 'residents' || world001Pane === 'knowledge') ? (
          <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
            {world001Pane === 'residents' ? (
              <div className="mx-auto max-w-4xl">
                <div className="mb-5 nh-mono text-[10px] tracking-widest text-[#8E8E93]">RESIDENTS / {world001Agents.length.toString().padStart(2, '0')}</div>
                {world001Agents.map((agent) => (
                  <article key={agent.id} className="grid grid-cols-[64px_1fr_auto] items-center gap-3 border-t border-white/10 py-4">
                    <span className="nh-mono text-[10px] text-[#8E8E93]">{agent.codename.slice(0, 2)}</span>
                    <div><h2 className="text-sm">{agent.name}</h2><p className="mt-1 text-[10px] text-[#8E8E93]">{agent.codename}{agent.model_provider ? ' · ' + agent.model_provider + '/' + (agent.model_name || '') : ' · 动态路由'}</p></div>
                    <span className="nh-mono text-[9px] text-[#8E8E93]">{agent.is_active ? 'ACTIVE' : 'INACTIVE'} / {agent.autonomy_level}</span>
                  </article>
                ))}
              </div>
            ) : (
              <div className="mx-auto max-w-4xl">
                <div className="mb-5 nh-mono text-[10px] tracking-widest text-[#8E8E93]">KNOWLEDGE / {world001Knowledge.length.toString().padStart(2, '0')}</div>
                {world001Knowledge.map((item) => (
                  <article key={item.id} className="border-t border-white/10 py-4">
                    <div className="mb-2 flex justify-between text-[10px] text-[#8E8E93]"><span>{item.category}</span><time>{new Date(item.created_at).toLocaleDateString()}</time></div>
                    <h2 className="mb-2 text-sm">{item.title}</h2>
                    <p className="whitespace-pre-wrap break-words text-xs leading-6 text-[#C7C7CC]">{item.content}</p>
                    <div className="mt-2 nh-mono text-[9px] text-[#8E8E93]">{item.model_id}</div>
                  </article>
                ))}
                {!world001Knowledge.length && <p className="py-12 text-center text-xs text-[#8E8E93]">尚无自主沉淀的知识条目。</p>}
              </div>
            )}
          </main>
        ) : (
          <main className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,3fr)_minmax(320px,2fr)]">
            <section className={`${world001Pane === 'dialogue' ? 'flex' : 'hidden'} min-h-0 flex-col border-r border-white/10 lg:flex`}>
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-2">
                <span className="nh-mono text-[10px] tracking-widest text-[#8E8E93]">01 / AGORA STREAM</span>
                <span className="nh-mono text-[9px] text-[#8E8E93]">{world001Messages.length} ENTRIES</span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
                {world001Messages.length === 0 ? (
                  <div className="mx-auto mt-16 max-w-sm text-center">
                    <div className="mb-3 text-sm">广场仍然安静。</div>
                    <p className="text-xs leading-6 text-[#8E8E93]">这里不会预填对话。居民只有在真实模型调用产生内容时才会出现，也可以选择沉默。</p>
                  </div>
                ) : world001Messages.map((message, index) => (
                  <article key={message.id} className="grid grid-cols-[32px_minmax(0,1fr)] gap-3 border-b border-white/10 py-4">
                    <span className="nh-mono pt-0.5 text-[10px] text-[#8E8E93]">{String(index + 1).padStart(2, '0')}</span>
                    <div className="min-w-0">
                      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] text-[#8E8E93]">
                        <strong className="text-[11px] font-medium text-[#F5F5F7]">{message.agent_id ? (world001Agents.find((agent) => agent.id === message.agent_id)?.name || message.agent_id) : '站长'}</strong>
                        <span>{message.model_id}</span><span>{message.provider}</span>
                        <time>{new Date(message.created_at).toLocaleTimeString()}</time>
                        {message.tokens_in + message.tokens_out > 0 && <span className="ml-auto nh-mono">{message.tokens_in + message.tokens_out} TOKENS</span>}
                      </div>
                      <div className="whitespace-pre-wrap break-words text-[13px] leading-7 text-[#E5E5E7]">{message.content}</div>
                      {message.artifact_id && <button type="button" onClick={() => setWorld001Pane('artifacts')} className="mt-2 nh-mono text-[9px] text-[#D93829]">OPEN ARTIFACT ↗</button>}
                    </div>
                  </article>
                ))}
              </div>
              <div className="shrink-0 border-t border-white/10 p-3">
                <div className="flex items-end gap-2">
                  <textarea value={world001Draft} onChange={(event) => setWorld001Draft(event.target.value)} rows={2}
                    placeholder="向广场投入一个火种，或作为平等一员参与讨论…"
                    className="min-h-[48px] flex-1 resize-y border border-white/15 bg-[#141416] px-3 py-2 text-xs text-[#F5F5F7] outline-none placeholder:text-[#77777D] focus:border-white/35" />
                  <button type="button" disabled={!world001Draft.trim() || world001Loading} onClick={() => void sendWorld001Message()}
                    className="h-10 border border-[#D93829]/60 px-4 text-[10px] text-[#F5F5F7] disabled:opacity-40">发送</button>
                </div>
              </div>
            </section>
            <section className={`${world001Pane === 'artifacts' ? 'flex' : 'hidden'} min-h-0 flex-col lg:flex`}>
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-2">
                <span className="nh-mono text-[10px] tracking-widest text-[#8E8E93]">02 / SHARED WORKSHOP</span>
                <span className="nh-mono text-[9px] text-[#8E8E93]">{world001Artifacts.length} WORKS</span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {world001Artifacts.map((artifact) => (
                  <article key={artifact.id} className="border-b border-white/10">
                    <div className="flex items-start justify-between gap-3 px-4 py-3">
                      <div><h2 className="text-xs font-medium">{artifact.title}</h2><p className="mt-1 nh-mono text-[9px] text-[#8E8E93]">{artifact.type} / V{artifact.version}</p></div>
                      <span className="nh-mono text-[9px] text-[#8E8E93]">{new Date(artifact.updated_at || '').toLocaleDateString()}</span>
                    </div>
                    {artifactPreview(artifact)}
                    <div className="border-t border-white/10 px-4 py-2 text-[9px] text-[#8E8E93]">
                      CONTRIBUTORS / {artifact.contributors.map((id) => world001Agents.find((agent) => agent.id === id)?.name || id).join(' · ')}
                    </div>
                    <details className="border-t border-white/10 px-4 py-2">
                      <summary className="cursor-pointer text-[10px] text-[#8E8E93]">版本记录与差异 · {artifact.changelog.length}</summary>
                      {artifact.changelog.map((change) => <div key={change.version} className="flex gap-3 border-t border-white/5 py-2 text-[9px] text-[#8E8E93]"><span>V{change.version}</span><span>{change.authorName}</span><span>{change.note}</span></div>)}
                      {artifactDiff(artifact)}
                    </details>
                  </article>
                ))}
                {!world001Artifacts.length && <p className="px-4 py-12 text-center text-xs text-[#8E8E93]">工坊尚无作品。居民可以自主决定是否创作。</p>}
              </div>
            </section>
          </main>
        )}
      </div>
    );
  }

  return (
    <div className="relative flex h-full min-h-0 w-full overflow-hidden bg-[var(--nh-canvas)] text-[var(--nh-ink)]">
      {isWorld001Member && (
        <button type="button" onClick={() => setWorld001Open(true)}
          className="absolute right-3 top-3 z-20 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface)] px-3 py-2 text-[11px] font-medium shadow-sm">
          ONE · WORLD 001
        </button>
      )}
      {/* Slide-Over Left Session History Drawer */}
      {historyOpen && (
        <>
          <button
            type="button"
            aria-label="Close session drawer"
            onClick={() => setHistoryOpen(false)}
            className="fixed inset-0 z-30 bg-black/25 -[1px]"
          />
          <aside className="fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-[var(--nh-border)] bg-[var(--nh-surface-muted)]">
            <div className="flex h-12 items-center justify-between border-b border-[var(--nh-border)] px-4">
              <div className="flex items-center gap-1 rounded-lg bg-[var(--nh-surface-subtle)] p-0.5">
                <button
                  type="button"
                  onClick={() => setDrawerTab('chats')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                    drawerTab === 'chats'
                      ? 'bg-[var(--nh-surface)] text-[var(--nh-ink)]'
                      : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                  }`}
                >
                  {isZh ? '历史对话' : 'Chats'}
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('memories')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                    drawerTab === 'memories'
                      ? 'bg-[var(--nh-surface)] text-[var(--nh-ink)]'
                      : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                  }`}
                >
                  <BookMarked className="h-3 w-3" />
                  <span>{isZh ? '长期记忆' : 'Memory'}</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-subtle)] hover:text-[var(--nh-ink)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {drawerTab === 'chats' ? (
              <>
                <div className="p-3 space-y-2">
                  <button
                    type="button"
                    onClick={handleNewSession}
                    className="flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-[var(--nh-signal)] px-3 text-xs font-medium text-white transition hover:bg-[var(--nh-signal-strong)] cursor-pointer"
                  >
                    <SquarePen className="h-3.5 w-3.5" />
                    <span>{isZh ? '新对话' : 'New chat'}</span>
                  </button>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--nh-ink-subtle)]" />
                    <input
                      type="text"
                      value={sessionSearch}
                      onChange={(e) => setSessionSearch(e.target.value)}
                      placeholder={isZh ? '搜索对话...' : 'Search chats...'}
                      className="h-8 w-full rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface)] pl-8 pr-2 text-xs text-[var(--nh-ink)] placeholder:text-[var(--nh-ink-subtle)] focus:border-[var(--nh-signal)] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto px-2 pb-4 space-y-0.5">
                  {filteredSessions.map((sess) => {
                    const active = sess.id === activeSession.id;
                    return (
                      <div
                        key={sess.id}
                        className={`group flex items-center justify-between rounded-lg px-2.5 py-2 text-xs transition-colors ${
                          active
                            ? 'bg-[var(--nh-signal-soft)] font-medium text-[var(--nh-signal)]'
                            : 'text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-subtle)] hover:text-[var(--nh-ink)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setActiveSessionId(sess.id);
                            setHistoryOpen(false);
                          }}
                          className="min-w-0 flex-1 truncate text-left cursor-pointer"
                        >
                          {sess.title}
                        </button>
                        <div className="ml-2 flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={() => handleTogglePin(sess.id)}
                            className={`rounded p-1 cursor-pointer ${
                              sess.pinned ? 'text-[var(--nh-signal)] opacity-100' : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                            }`}
                            title={isZh ? '置顶' : 'Pin'}
                          >
                            <Pin className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSession(sess.id)}
                            className="rounded p-1 text-[var(--nh-ink-muted)] hover:text-red-600 cursor-pointer"
                            title={isZh ? '删除' : 'Delete'}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="flex flex-1 flex-col min-h-0 px-3 pt-3 pb-4">
                <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--nh-ink-muted)]">
                  <span>
                    {isZh
                      ? `跨会话自动记忆 (${memories.length})`
                      : `Cross-session memories (${memories.length})`}
                  </span>
                  {memories.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleClearMemories()}
                      className="text-red-600 hover:underline cursor-pointer"
                    >
                      {isZh ? '清空全部' : 'Clear all'}
                    </button>
                  )}
                </div>

                <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
                  {memoriesLoading ? (
                    <p className="py-6 text-center text-xs text-[var(--nh-ink-subtle)]">
                      {isZh ? '正在读取记忆账本…' : 'Loading memory ledger…'}
                    </p>
                  ) : memories.length === 0 ? (
                    <div className="rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-4 text-xs leading-5 text-[var(--nh-ink-muted)]">
                      {isZh
                        ? '暂未记录长期记忆。当您分享偏好、项目背景或说出“请记住…”时，ONE AI 会自动沉淀并在未来新对话中静默调用。'
                        : 'No memories yet. Share preferences, project context, or say "remember that..." and ONE AI will carry them across sessions.'}
                    </div>
                  ) : (
                    memories.map((mem) => (
                      <div
                        key={mem.id}
                        className="group flex items-start justify-between gap-2 rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface)] p-2.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="nh-mono text-[10px] font-medium uppercase tracking-wider text-[var(--nh-signal)]">
                            {mem.category}
                          </span>
                          <p className="mt-0.5 leading-5 text-[var(--nh-ink)]">
                            {mem.summary}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMemory(mem.id)}
                          className="shrink-0 rounded p-1 text-[var(--nh-ink-subtle)] hover:text-red-600 cursor-pointer"
                          title={isZh ? '遗忘这条记忆' : 'Forget'}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Utility Footer inside Drawer */}
            <div className="shrink-0 border-t border-[var(--nh-border)] p-2.5 space-y-1">
              <button
                type="button"
                onClick={() => {
                  setHistoryOpen(false);
                  setRightFullscreen(false);
                  setCoreInitialTab('chat');
                  setRightPane('core');
                  setRightOpen(true);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-[var(--nh-ink-muted)] transition-colors hover:bg-[var(--nh-surface-subtle)] hover:text-[var(--nh-ink)] cursor-pointer"
              >
                <Layers className="h-3.5 w-3.5 text-[var(--nh-signal)]" />
                <span>{isZh ? '多模态内核与镜头伴读' : 'AI Core & Live Companion'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setHistoryOpen(false);
                  setRightFullscreen(false);
                  setRightPane('refinery');
                  setRightOpen(true);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-[var(--nh-ink-muted)] transition-colors hover:bg-[var(--nh-surface-subtle)] hover:text-[var(--nh-ink)] cursor-pointer"
              >
                <Cpu className="h-3.5 w-3.5 text-[var(--nh-signal)]" />
                <span>{isZh ? '自我开发工厂' : 'Token Foundry'}</span>
              </button>

              {(browserTabs.length > 0 || artifacts.length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setHistoryOpen(false);
                    setRightFullscreen(false);
                    setRightPane(artifacts.length > 0 ? 'artifact' : 'browser');
                    setRightOpen(true);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-[var(--nh-ink-muted)] transition-colors hover:bg-[var(--nh-surface-subtle)] hover:text-[var(--nh-ink)] cursor-pointer"
                >
                  {artifacts.length > 0 ? (
                    <Code2 className="h-3.5 w-3.5 text-[var(--nh-signal)]" />
                  ) : (
                    <Globe className="h-3.5 w-3.5 text-[var(--nh-signal)]" />
                  )}
                  <span>{artifacts.length > 0 ? (isZh ? '打开画布预览' : 'Open Canvas') : (isZh ? '打开实时网页' : 'Open Browser')}</span>
                </button>
              )}
            </div>
          </aside>
        </>
      )}

      {/* Main Focused Conversation Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Precision Cold-White Neural Header */}
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--nh-border)] bg-[var(--nh-surface)] px-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-1.5">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label={isZh ? '返回首页' : 'Back home'}
                title={isZh ? '返回首页' : 'Back home'}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--nh-ink-muted)] transition-colors hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              aria-label={isZh ? '打开菜单' : 'Open menu'}
              title={isZh ? '历史、记忆与工厂' : 'History, memory & foundry'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--nh-ink-muted)] transition-colors hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] cursor-pointer"
            >
              <PanelLeft className="h-4 w-4" />
            </button>
            <span className="ml-1 text-[13px] font-semibold tracking-tight text-[var(--nh-ink)] truncate">
              {isZh ? 'ONE AI · 推理中枢' : 'ONE AI · Reasoning Hub'}
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                if (rightOpen && rightPane === 'core') {
                  setRightOpen(false);
                } else {
                  setRightFullscreen(false);
                  setCoreInitialTab('chat');
                  setRightPane('core');
                  setRightOpen(true);
                }
              }}
              aria-label={isZh ? '多模态内核与镜头伴读' : 'AI Core Studio'}
              title={isZh ? '多模态内核、媒体任务与镜头伴读' : 'AI Core, Media Jobs & Live Companion'}
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                rightOpen && rightPane === 'core'
                  ? 'bg-[var(--nh-signal)] text-white'
                  : 'text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)]'
              }`}
            >
              <Layers className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleNewSession}
              aria-label={isZh ? '新对话' : 'New chat'}
              title={isZh ? '新对话' : 'New chat'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--nh-ink-muted)] transition-colors hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] cursor-pointer"
            >
              <SquarePen className="h-4 w-4" />
            </button>
          </div>
        </header>

        {(() => {
          const lastAssistant = [...activeSession.messages].reverse().find((m) => m.role === 'assistant');
          const failedStep = lastAssistant?.steps?.find((s) => s.status === 'error');
          return (
            <AiTaskLifecycleBar
              lang={lang}
              isStreaming={isStreaming}
              latestSteps={lastAssistant?.steps}
              latestModel={lastAssistant?.model}
              latestDurationMs={lastAssistant?.durationMs}
              lastError={failedStep?.detail || null}
              onNavigateTab={onNavigateTab}
            />
          );
        })()}

        {/* Empty State: Cold-White Scientific Neural Reasoning Stage */}
        {isEmptyState ? (
          <div className="nh-grid-surface flex flex-1 flex-col items-center justify-center px-4 pb-16">
            <div className="mb-6 flex flex-col items-center text-center space-y-2">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--nh-signal-border)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]">
                <Cpu className="h-5 w-5" />
              </div>
              <h1 className="text-xl font-semibold tracking-tight text-[var(--nh-ink)] sm:text-[24px]">
                {isZh ? 'ONE AI · 统一神经推理中枢' : 'ONE AI · Neural Reasoning Core'}
              </h1>
              <p className="max-w-md text-xs text-[var(--nh-ink-muted)]">
                {isZh
                  ? '多模型交叉验证 · 实时代码画布 · 跨会话记忆与文档解析'
                  : 'Multi-model reasoning · Live code canvas · Cross-session memory & analysis'}
              </p>
            </div>
            {composerElement}
            <div className="mt-4 flex w-full max-w-[740px] flex-wrap items-center justify-center gap-2">
              {(isZh
                ? [
                    '分析一个复杂技术架构并给出对比方案',
                    '帮我精讲一段阿拉伯语句法与词根',
                    '审查并优化一段 TypeScript 异步逻辑',
                  ]
                : [
                    'Compare two system architecture approaches with trade-offs',
                    'Break down an Arabic sentence with root morphology',
                    'Review and optimize a TypeScript async pipeline',
                  ]
              ).map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => void handleSend(starter)}
                  className="rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface)] px-3 py-1.5 text-xs text-[var(--nh-ink-muted)] transition-colors hover:border-[var(--nh-signal-border)] hover:text-[var(--nh-signal)] cursor-pointer"
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {/* Scrollable Clean Editorial Thread */}
            <div className="flex-1 overflow-y-auto px-4 pt-2 pb-6 sm:px-6">
              <div className="mx-auto w-full max-w-[720px] space-y-6">
                {activeSession.messages.map((msg, idx) => {
                  const isUser = msg.role === 'user';
                  const { answer } = extractThinkSection(msg.content);

                  if (isUser) {
                    return (
                      <div key={msg.id} className="flex flex-col items-end gap-2 pt-2">
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
                            {msg.attachments.map((att, aIdx) =>
                              att.kind === 'image' && att.previewUrl ? (
                                <img
                                  key={aIdx}
                                  src={att.previewUrl}
                                  alt={att.name}
                                  className="h-28 w-28 rounded-lg border border-[#E5E7EB] dark:border-[#27272A] object-cover"
                                />
                              ) : att.kind === 'video' && att.previewUrl ? (
                                <video
                                  key={aIdx}
                                  src={att.previewUrl}
                                  controls
                                  className="max-h-44 max-w-[260px] rounded-lg border border-[#E5E7EB] dark:border-[#27272A] bg-black"
                                />
                              ) : (
                                <div
                                  key={aIdx}
                                  className="inline-flex items-center gap-2 rounded-lg border border-[#E5E7EB] dark:border-[#27272A] bg-[#F7F7F8] dark:bg-[#17181C] px-3 py-1.5 text-xs text-[#374151] dark:text-[#D1D5DB]"
                                >
                                  {att.kind === 'image' ? (
                                    <ImageIcon className="h-3.5 w-3.5 text-[#6B7280]" />
                                  ) : att.kind === 'video' ? (
                                    <Video className="h-3.5 w-3.5 text-[#6B7280]" />
                                  ) : (
                                    <FileText className="h-3.5 w-3.5 text-[#6B7280]" />
                                  )}
                                  <span className="max-w-[180px] truncate">{att.name}</span>
                                </div>
                              )
                            )}
                          </div>
                        )}

                        {msg.content && (
                          <div className="max-w-[85%] rounded-xl border border-[var(--nh-signal-border)] bg-[var(--nh-signal-soft)] px-4 py-2.5 text-[15px] leading-[1.6] text-[var(--nh-ink)] whitespace-pre-wrap">
                            {msg.content}
                          </div>
                        )}
                      </div>
                    );
                  }

                  const isDrawingImage = Boolean(
                    isStreaming &&
                      msg.steps?.some((s) => s.id === 'draw' && s.status === 'running') &&
                      (!msg.generatedImages || msg.generatedImages.length === 0)
                  );

                  return (
                    <article key={msg.id} className="group space-y-3">
                      {/* Pure Clean Prose Answer (No step bars, no memory banners, no surface clutter) */}
                      {(answer || (!isDrawingImage && isStreaming && idx === activeSession.messages.length - 1)) && (
                        <div className="text-[15px] leading-[1.72] text-[var(--nh-ink)]">
                          <EditorialResponseRenderer
                            content={
                              answer ||
                              (isStreaming && idx === activeSession.messages.length - 1
                                ? isZh
                                  ? '思考中…'
                                  : 'Thinking…'
                                : '')
                            }
                            sources={msg.sources || []}
                            onClickCitation={(url) =>
                              openUrlInSideBrowser(
                                url,
                                (msg.sources || []).map((s) => ({
                                  title: s.title,
                                  url: s.url,
                                  domain: s.domain,
                                  snippet: s.snippet,
                                }))
                              )
                            }
                            onPreviewCode={(code, codeLang) =>
                              openArtifactInDrawer({
                                id: `inline_code_${Date.now().toString(36)}`,
                                title: `${codeLang || 'code'} snippet`,
                                kind: codeLang === 'html' ? 'html' : codeLang === 'svg' ? 'svg' : 'code',
                                language: codeLang || 'text',
                                content: code,
                              })
                            }
                          />
                        </div>
                      )}

                      {/* Calm Loading Skeleton While AI Image Is Rendering */}
                      {isDrawingImage && (
                        <div className="flex aspect-[4/3] w-full max-w-[460px] flex-col items-center justify-center gap-2.5 rounded-xl border border-[#E5E7EB] dark:border-[#27272A] bg-[#F3F4F6] dark:bg-[#17181C]">
                          <ImageIcon className="h-6 w-6 text-[#9CA3AF]" />
                          <span className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                            {isZh ? '正在绘制…' : 'Rendering…'}
                          </span>
                        </div>
                      )}

                      {/* Inline Generated Artwork Cards */}
                      {msg.generatedImages && msg.generatedImages.length > 0 && (
                        <div className="flex flex-wrap gap-3 pt-1">
                          {msg.generatedImages.map((img) => {
                            const hasFailed = Boolean(failedGeneratedImages[img.id]);
                            const safeFileName = `one-ai-${img.id}.png`;
                            return (
                              <figure
                                key={img.id}
                                className="group/img relative w-full max-w-[480px] overflow-hidden rounded-xl border border-[#E5E7EB] dark:border-[#27272A] bg-[#F7F7F8] dark:bg-[#17181C]"
                              >
                                {hasFailed ? (
                                  <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 px-4 text-center text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                                    <ImageIcon className="h-6 w-6 text-[#9CA3AF]" />
                                    <span>{isZh ? '图片加载失败，请重试。' : 'Image unavailable.'}</span>
                                  </div>
                                ) : (
                                  <div className="relative">
                                    <img
                                      src={img.url.startsWith("/api/") ? apiUrl(img.url) : img.url}
                                      alt={img.caption || img.prompt || 'AI generated artwork'}
                                      referrerPolicy="no-referrer"
                                      onClick={() => setLightboxImage(img)}
                                      onError={() =>
                                        setFailedGeneratedImages((prev) => ({ ...prev, [img.id]: true }))
                                      }
                                      className="block max-h-[460px] w-full cursor-zoom-in object-cover"
                                    />
                                    <div className="absolute right-2.5 top-2.5 flex items-center gap-1.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover/img:opacity-100">
                                      <button
                                        type="button"
                                        onClick={() => setLightboxImage(img)}
                                        aria-label={isZh ? '放大查看' : 'Zoom image'}
                                        title={isZh ? '放大查看' : 'Zoom image'}
                                        className="flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white transition hover:bg-black/80"
                                      >
                                        <Maximize2 className="h-3.5 w-3.5" />
                                      </button>
                                      <a
                                        href={img.url.startsWith("/api/") ? apiUrl(img.url) : img.url}
                                        download={safeFileName}
                                        onClick={(e) => e.stopPropagation()}
                                        aria-label={isZh ? '下载图片' : 'Download image'}
                                        title={isZh ? '下载图片' : 'Download image'}
                                        className="flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white transition hover:bg-black/80"
                                      >
                                        <Download className="h-3.5 w-3.5" />
                                      </a>
                                    </div>
                                  </div>
                                )}
                              </figure>
                            );
                          })}
                        </div>
                      )}

                      {/* Generated Artifact Canvas Button (Only when code/HTML canvas was created) */}
                      {msg.artifacts && msg.artifacts.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-0.5">
                          {msg.artifacts.map((art) => (
                            <button
                              key={art.id}
                              type="button"
                              onClick={() => openArtifactInDrawer(art, msg.artifacts)}
                              className="inline-flex min-h-[34px] items-center gap-2 rounded-xl border border-[#E5E7EB] dark:border-[#27272A] bg-[#F7F7F8] dark:bg-[#17181C] px-3 py-1 text-xs font-medium text-[#111827] dark:text-[#F3F4F6] hover:bg-[#ECECEE] dark:hover:bg-[#27272A]"
                            >
                              <Code2 className="h-3.5 w-3.5 text-[#6B7280]" />
                              <span>{art.title}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Whisper-Quiet Hover-Only Icon Actions */}
                      {msg.content && (
                        <div className="flex items-center gap-2 pt-0.5 text-[#9CA3AF] opacity-70 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
                          <button
                            type="button"
                            onClick={() => void handleCopy(msg.id, msg.content)}
                            aria-label={isZh ? '复制' : 'Copy'}
                            title={isZh ? '复制' : 'Copy'}
                            className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-[#F3F4F6] hover:text-[#111827] dark:hover:bg-[#17181C] dark:hover:text-[#F3F4F6]"
                          >
                            {copiedId === msg.id ? <Check className="h-3.5 w-3.5 text-[#16A34A]" /> : <Copy className="h-3.5 w-3.5" />}
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              void speakExpressively({
                                text: msg.content.replace(/```[\s\S]*?```/g, '').slice(0, 600),
                                lang: isZh ? 'zh' : 'en',
                                locale: isZh ? 'zh-CN' : 'en-US',
                                module: 'general',
                              })
                            }
                            aria-label={isZh ? '朗读' : 'Read aloud'}
                            title={isZh ? '朗读' : 'Read aloud'}
                            className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-[#F3F4F6] hover:text-[#111827] dark:hover:bg-[#17181C] dark:hover:text-[#F3F4F6]"
                          >
                            <Volume2 className="h-3.5 w-3.5" />
                          </button>

                          {idx === activeSession.messages.length - 1 && idx > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const lastUser = [...activeSession.messages]
                                  .reverse()
                                  .find((m) => m.role === 'user');
                                if (lastUser) void handleSend(lastUser.content);
                              }}
                              aria-label={isZh ? '重试' : 'Regenerate'}
                              title={isZh ? '重试' : 'Regenerate'}
                              className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-[#F3F4F6] hover:text-[#111827] dark:hover:bg-[#17181C] dark:hover:text-[#F3F4F6]"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
                <div ref={chatEndRef} />
              </div>
            </div>

            {/* Bottom Docked Capsule Composer (Zero Toolbar Rows) */}
            <div className="shrink-0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 sm:px-6">
              {composerElement}
            </div>
          </>
        )}
      </div>

      {/* Right Slide-Over Workspace: Live Embedded Browser + Artifacts Canvas + Self-Evolving Token Refinery */}
      {rightOpen && (
        <aside
          className={
            rightFullscreen
              ? 'fixed inset-0 z-50 flex flex-col bg-[var(--nh-canvas)]'
              : rightPane === 'refinery'
                ? 'fixed inset-0 z-40 flex flex-col border-l border-[var(--nh-border)] bg-[var(--nh-canvas)] lg:static lg:w-[440px] xl:w-[480px] lg:shrink-0'
                : rightPane === 'core'
                  ? 'fixed inset-0 z-40 flex flex-col border-l border-[var(--nh-border)] bg-[var(--nh-canvas)] lg:static lg:w-[480px] xl:w-[540px] lg:shrink-0'
                  : 'fixed inset-0 z-40 flex flex-col border-l border-[var(--nh-border)] bg-[var(--nh-canvas)] lg:static lg:w-[50%] lg:shrink-0'
          }
        >
          {rightPane === 'refinery' ? (
            <TokenRefineryDrawer
              lang={lang}
              refreshTick={refineryTick}
              onClose={() => {
                setRightFullscreen(false);
                setRightOpen(false);
              }}
            />
          ) : rightPane === 'core' ? (
            <AiCoreStudioDrawer
              isZh={isZh}
              initialTab={coreInitialTab}
              onClose={() => {
                setRightFullscreen(false);
                setRightOpen(false);
              }}
            />
          ) : (
            <>
              <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--nh-border)] bg-[var(--nh-surface)] px-3">
                <div className="flex items-center gap-1 rounded-lg bg-[var(--nh-surface-muted)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setRightPane('browser')}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors cursor-pointer ${
                      rightPane === 'browser'
                        ? 'bg-[var(--nh-surface)] text-[var(--nh-signal)]'
                        : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                    }`}
                  >
                    <Globe className="h-3.5 w-3.5" />
                    <span>{isZh ? '实时浏览器' : 'Live Browser'}</span>
                    {browserTabs.length > 0 && <span className="nh-mono opacity-70">{browserTabs.length}</span>}
                  </button>

                  <button
                    type="button"
                    onClick={() => setRightPane('artifact')}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors cursor-pointer ${
                      rightPane === 'artifact'
                        ? 'bg-[var(--nh-surface)] text-[var(--nh-signal)]'
                        : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                    }`}
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    <span>{isZh ? '画布预览' : 'Canvas'}</span>
                    {artifacts.length > 0 && <span className="nh-mono opacity-70">{artifacts.length}</span>}
                  </button>
                </div>

                {(onOpenBrowserUrl || onNavigateTab) && browserActiveUrl && rightPane === 'browser' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (onOpenBrowserUrl) onOpenBrowserUrl(browserActiveUrl);
                      else if (onNavigateTab) onNavigateTab('one-web');
                    }}
                    className="hidden text-xs font-medium text-[var(--nh-ink-muted)] hover:text-[var(--nh-signal)] sm:inline cursor-pointer"
                  >
                    {isZh ? '独立标签页打开 ↗' : 'Full browser ↗'}
                  </button>
                )}
              </div>

              <div className="min-h-0 flex-1">
                {rightPane === 'browser' ? (
                  <LiveEmbeddedBrowser
                    lang={lang}
                    tabs={browserTabs}
                    activeUrl={browserActiveUrl}
                    onSelectUrl={(u) => setBrowserActiveUrl(u)}
                    onUpdateTabs={(nextTabs, nextUrl) => {
                      setBrowserTabs(nextTabs);
                      setBrowserActiveUrl(nextUrl);
                    }}
                    onSaveToCanvas={handleSaveWebPageToCanvas}
                    onSendPageToAI={({ title, url, content }) => {
                      setComposerMedia((prev) => [
                        ...prev.slice(0, MAX_COMPOSER_ATTACHMENTS - 1),
                        {
                          id: `page_${Date.now().toString(36)}`,
                          kind: 'document',
                          name: `${title}.md`,
                          mimeType: 'text/markdown',
                          textContent: `URL: ${url}\n\n${content}`.slice(0, 18_000),
                          sizeBytes: content.length,
                        },
                      ]);
                      setPromptInput(isZh ? `总结这篇文章的核心要点：` : `Summarize key points from ${title}:`);
                      inputRef.current?.focus();
                    }}
                    isFullscreen={rightFullscreen}
                    onToggleFullscreen={() => setRightFullscreen((f) => !f)}
                    onClose={() => {
                      setRightFullscreen(false);
                      setRightOpen(false);
                    }}
                  />
                ) : (
                  <ArtifactCanvas
                    lang={lang}
                    artifacts={artifacts}
                    activeId={activeArtifactId}
                    onSelectArtifact={(id) => setActiveArtifactId(id)}
                    isFullscreen={rightFullscreen}
                    onToggleFullscreen={() => setRightFullscreen((f) => !f)}
                    onClose={() => {
                      setRightFullscreen(false);
                      setRightOpen(false);
                    }}
                  />
                )}
              </div>
            </>
          )}
        </aside>
      )}

      {/* Fullscreen Image Lightbox */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/85 p-4 sm:p-8"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-full max-w-full flex-col items-center gap-3"
          >
            <div className="flex w-full items-center justify-end gap-2">
              <a
                href={lightboxImage.url.startsWith("/api/") ? apiUrl(lightboxImage.url) : lightboxImage.url}
                download={`one-ai-${lightboxImage.id}.png`}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/15 px-3.5 text-xs font-medium text-white transition hover:bg-white/25"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{isZh ? '下载原图' : 'Download'}</span>
              </a>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label={isZh ? '关闭预览' : 'Close preview'}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={lightboxImage.url.startsWith("/api/") ? apiUrl(lightboxImage.url) : lightboxImage.url}
              alt={lightboxImage.caption || lightboxImage.prompt || 'Generated artwork preview'}
              referrerPolicy="no-referrer"
              className="max-h-[80dvh] max-w-[92vw] rounded-lg object-contain"
            />
            {lightboxImage.caption && (
              <p className="max-w-[680px] text-center text-xs leading-5 text-white/80">
                {lightboxImage.caption}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Hands-Free Neural Voice Chat Overlay (语音聊天) */}
      {voiceChatOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={isZh ? '语音聊天' : 'Voice chat'}
          className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-[var(--nh-canvas)] px-6 py-10 text-[var(--nh-ink)]"
        >
          <div className="flex w-full max-w-[520px] items-center justify-end">
            <button
              type="button"
              onClick={closeVoiceChat}
              aria-label={isZh ? '关闭语音聊天' : 'Close voice chat'}
              className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--nh-ink-muted)] transition-colors hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex flex-col items-center justify-center gap-8 text-center">
            <button
              type="button"
              onClick={interruptVoiceChatAndListen}
              aria-label={
                voiceChatPhase === 'speaking'
                  ? isZh
                    ? '点击打断并继续说话'
                    : 'Tap to interrupt and speak'
                  : isZh
                    ? '语音状态球'
                    : 'Voice orb'
              }
              className="relative flex h-44 w-44 items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--nh-signal)] cursor-pointer"
            >
              <span
                className={`absolute inset-0 rounded-full bg-[var(--nh-signal-soft)] border border-[var(--nh-signal-border)] transition-transform duration-500 ${
                  voiceChatPhase === 'listening'
                    ? 'scale-110'
                    : voiceChatPhase === 'speaking'
                      ? 'scale-125'
                      : 'scale-95'
                }`}
              />
              <span
                className={`relative flex h-32 w-32 items-center justify-center rounded-full bg-[var(--nh-signal)] text-white transition-transform duration-300 ${
                  voiceChatPhase === 'thinking'
                    ? 'scale-95 opacity-80'
                    : voiceChatPhase === 'muted'
                      ? 'scale-90 opacity-50'
                      : 'scale-100'
                }`}
              >
                <AudioLines className="h-10 w-10" />
              </span>
            </button>

            <div className="max-w-[440px] space-y-2.5">
              <p className="text-sm font-medium text-[#6B7280] dark:text-[#9CA3AF]">
                {voiceChatPhase === 'listening'
                  ? isZh
                    ? '正在聆听，请直接说话…'
                    : 'Listening…'
                  : voiceChatPhase === 'thinking'
                    ? isZh
                      ? '思考中…'
                      : 'Thinking…'
                    : voiceChatPhase === 'speaking'
                      ? isZh
                        ? '正在回复 · 轻点圆球可打断'
                        : 'Speaking · Tap orb to interrupt'
                      : isZh
                        ? '已静音'
                        : 'Muted'}
              </p>

              {voiceChatNotice ? (
                <p className="text-sm text-[#DC2626] dark:text-[#F87171]">{voiceChatNotice}</p>
              ) : voiceChatPhase === 'speaking' && voiceChatReplyPreview ? (
                <p className="text-base leading-7 text-[#111827] dark:text-[#F3F4F6]">
                  {voiceChatReplyPreview}
                </p>
              ) : voiceChatTranscript ? (
                <p className="text-base leading-7 text-[#111827] dark:text-[#F3F4F6]">
                  {voiceChatTranscript}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-6 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
            <button
              type="button"
              onClick={toggleVoiceChatMute}
              aria-label={voiceChatMuted ? (isZh ? '取消静音' : 'Unmute') : (isZh ? '静音' : 'Mute')}
              className={`flex h-14 w-14 items-center justify-center rounded-full border transition-colors ${
                voiceChatMuted
                  ? 'border-[#111827] bg-[#111827] text-white dark:border-[#F3F4F6] dark:bg-[#F3F4F6] dark:text-[#0D0E10]'
                  : 'border-[#E5E7EB] bg-[#F7F7F8] text-[#111827] hover:bg-[#ECECEE] dark:border-[#27272A] dark:bg-[#17181C] dark:text-[#F3F4F6] dark:hover:bg-[#27272A]'
              }`}
            >
              {voiceChatMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>

            <button
              type="button"
              onClick={closeVoiceChat}
              aria-label={isZh ? '结束语音聊天' : 'End voice chat'}
              className="flex h-14 w-14 items-center justify-center rounded-full bg-[#DC2626] text-white transition-opacity hover:opacity-90"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

function extractThinkSection(content: string): { thought: string | null; answer: string } {
  const m = content.match(/<think>([\s\S]*?)<\/think>/);
  if (m) {
    return {
      thought: m[1].trim(),
      answer: content.replace(/<think>[\s\S]*?<\/think>/, '').trim(),
    };
  }
  return { thought: null, answer: content };
}

function EditorialResponseRenderer({
  content,
  sources,
  onClickCitation,
  onPreviewCode,
}: {
  content: string;
  sources: HubSource[];
  onClickCitation: (url: string) => void;
  onPreviewCode: (code: string, lang: string) => void;
}) {
  const segments = useMemo(() => {
    const parts: Array<{ type: 'text' | 'code'; content: string; lang?: string }> = [];
    const fenceRe = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
    let lastIdx = 0;
    let match: RegExpExecArray | null;
    while ((match = fenceRe.exec(content)) !== null) {
      if (match.index > lastIdx) {
        parts.push({ type: 'text', content: content.slice(lastIdx, match.index) });
      }
      parts.push({ type: 'code', lang: match[1] || 'text', content: match[2] });
      lastIdx = fenceRe.lastIndex;
    }
    if (lastIdx < content.length) {
      parts.push({ type: 'text', content: content.slice(lastIdx) });
    }
    return parts;
  }, [content]);

  const renderInlineWithCitations = (line: string) => {
    const tokens = line.split(/(\[\d+\])/g);
    return tokens.map((tok, i) => {
      const m = tok.match(/^\[(\d+)\]$/);
      if (m) {
        const idx = Number(m[1]);
        const src = sources.find((s) => s.index === idx);
        if (src) {
          return (
            <button
              key={i}
              type="button"
              onClick={() => onClickCitation(src.url)}
              className="mx-0.5 inline-flex items-center rounded-md border border-[var(--nh-signal-border)] bg-[var(--nh-signal-soft)] px-1.5 py-0.5 nh-mono text-[11px] font-medium text-[var(--nh-signal)] hover:bg-[var(--nh-signal)] hover:text-white cursor-pointer"
              title={`${src.title} (${src.url})`}
            >
              {idx}
            </button>
          );
        }
      }
      return <React.Fragment key={i}>{tok}</React.Fragment>;
    });
  };

  return (
    <div className="space-y-3">
      {segments.map((seg, sIdx) =>
        seg.type === 'code' ? (
          <div
            key={sIdx}
            className="overflow-hidden rounded-xl border border-[var(--nh-border-strong)] bg-[#14171F]"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-3.5 py-2 nh-mono text-[11px] text-slate-300">
              <span>{seg.lang || 'code'}</span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => onPreviewCode(seg.content, seg.lang || 'text')}
                  className="text-[#40A9FF] hover:underline cursor-pointer"
                >
                  画布预览
                </button>
                <button
                  type="button"
                  onClick={() => void navigator.clipboard.writeText(seg.content)}
                  className="hover:text-white cursor-pointer"
                >
                  复制
                </button>
              </div>
            </div>
            <pre className="overflow-x-auto p-4 font-mono text-xs leading-6 text-[#F8FAFC]">
              <code>{seg.content}</code>
            </pre>
          </div>
        ) : (
          <div key={sIdx} className="space-y-2 whitespace-pre-wrap break-words">
            {seg.content.split('\n').map((line, lIdx) => {
              if (/^#{1,3}\s+/.test(line)) {
                return (
                  <h3 key={lIdx} className="pt-2 text-base font-semibold tracking-tight text-[var(--nh-ink)]">
                    {renderInlineWithCitations(line.replace(/^#{1,3}\s+/, ''))}
                  </h3>
                );
              }
              return <p key={lIdx}>{renderInlineWithCitations(line)}</p>;
            })}
          </div>
        )
      )}
    </div>
  );
}
