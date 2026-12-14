import { DestroyRef, Injectable, inject, signal } from '@angular/core';

export interface Track { title: string; artist: string; art: string; playedAt: string | null }
export interface Playback {
  key: string; source: 'file' | 'url'; url: string; cors: boolean; offsetMs: number; remainingMs: number;
}
export interface Radio {
  configured: boolean;
  playable: boolean;
  status: 'live' | 'unknown' | 'offline';
  presenter: boolean;
  listeners: number | null;
  song: Track | null;
  history: Track[];
  playback: Playback | null;
}
export interface ScheduleItem { name: string; description: string; start: string; end: string }
export interface Schedule { available: boolean; stale: boolean; events: ScheduleItem[] }
export const themes = [
  ['adoracao','Adoração'], ['amanhecer','Amanhecer'], ['estrelas','Céu estrelado'],
  ['natureza','Natureza'], ['oracao','Oração'], ['noturno','Louvor noturno'], ['minimalista','Minimalista'],
];
export interface Settings { slogan: string; theme: string; clock: boolean; tiktok: string; accent: string }
export interface Editorial { id: string; kind: 'versiculo' | 'mensagem'; body: string; reference: string }
export interface Content { settings: Settings; items: Editorial[] }
export const defaultSettings: Settings = { slogan: 'Música que toca a alma.', theme: 'adoracao', clock: false, tiktok: '', accent: '#efbe65' };

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

let endpoint = location.origin;
let sessionToken = '';
export async function configureApi() {
  const response = await fetch('/runtime-config.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('Configuração da API indisponível.');
  const { apiOrigin } = await response.json() as { apiOrigin: string };
  if (apiOrigin) endpoint = new URL(apiOrigin).origin;
}

export function sourceAddress(value: string) {
  return new URL(value, endpoint).href;
}

export function setSession(token: string) { sessionToken = token; }

export async function api<T>(path: string, method = 'GET', body?: object | File): Promise<T> {
  const upload = body instanceof File;
  const headers: Record<string, string> = {};
  if (path.startsWith('/admin/') && sessionToken) headers['Authorization'] = 'Bearer ' + sessionToken;
  if (body) headers['Content-Type'] = upload ? 'application/octet-stream' : 'application/json';
  const response = await fetch(sourceAddress('/api' + path), {
    method, headers, credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(upload ? 120000 : 12000),
    body: upload ? body : body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || result === null) {
    throw new ApiError(result?.error ?? 'Serviço temporariamente indisponível.', response.status);
  }
  return result as T;
}
export function polling(work: () => Promise<void>, interval: number, destroy: DestroyRef) {
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try { await work(); } finally { busy = false; }
  }
  void tick();
  const timer = window.setInterval(tick, interval);
  destroy.onDestroy(() => window.clearInterval(timer));
}

@Injectable({ providedIn: 'root' })
export class Station {
  private destroy = inject(DestroyRef);
  private started = false;
  private boundary?: number;
  private refreshing = false;
  private receivedAt = 0;
  readonly radio = signal<Radio | null>(null);
  readonly content = signal<Content>({ settings: defaultSettings, items: [] });
  readonly unavailable = signal(false);

  start() {
    if (this.started) return;
    this.started = true;
    polling(() => this.refresh(), 12000, this.destroy);
    this.destroy.onDestroy(() => window.clearTimeout(this.boundary));
    polling(async () => {
      try { this.content.set(await api<Content>('/content')); } catch { /* Keep the last published content. */ }
    }, 60000, this.destroy);
  }

  elapsedSinceRefresh() { return performance.now() - this.receivedAt; }

  async refresh() {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      const next = await api<Radio>('/radio');
      this.receivedAt = performance.now();
      this.radio.set(next);
      this.unavailable.set(false);
      window.clearTimeout(this.boundary);
      if (next.playback) this.boundary = window.setTimeout(() => void this.refresh(), Math.max(150, next.playback.remainingMs + 60));
    } catch {
      this.unavailable.set(true);
    } finally {
      this.refreshing = false;
    }
  }
}
