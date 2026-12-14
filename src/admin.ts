import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiError, Editorial, Radio, Settings, api, defaultSettings, polling, setSession, themes } from './data';
import { Icon } from './icons';

interface Session { login: string; role: 'admin' | 'editor' }
interface User extends Session { id: string; active: boolean }
interface Resources {
  cpuPercent: number | null; nodeCpuPercent: number; cpuLimit: number | null;
  memory: number; memoryLimit: number; storageBytes: number; storageFree: number;
  libraryBytes: number; libraryLimit: number; networkIn: number | null; networkOut: number | null;
  month: string; audioBytes: number; videoBytes: number; egressLimit: number; activeFiles: number;
  r2: boolean; r2ClassA: number; r2ClassALimit: number;
}
interface Dashboard { radio: Radio; settings: Settings; worker: boolean; apiUptime: number; resources: Resources }
interface Music { id: string; title: string; artist: string; playlist: string; duration_ms: number; source: 'file' | 'url' }
interface Program { id: string; name: string; playlist: string; day: number; start: number; end: number }
interface Prayer { id: string; message: string; status: 'novo' | 'acolhido'; created_at: string }
interface Post extends Editorial { published: boolean }
interface EventRow { id: string; actor: string; action: string; target: string; created_at: string }
interface Broadcast { state: string; configured: boolean; lastProgress: string | null; width: number; height: number; fps: number; events: { at: string; message: string }[] }
type Tab = 'Visão geral' | 'Acervo' | 'Programação' | 'Conteúdo' | 'Orações' | 'Identidade' | 'Usuários' | 'Auditoria' | 'Transmissão';
const newPost = (): Post => ({ id: '', kind: 'versiculo', body: '', reference: '', published: true });
const newTrack = () => ({ title: '', artist: '', playlist: '', url: '', duration: 180, authorized: false, cors: false });
const newUser = () => ({ login: '', role: 'editor', password: '' });

@Component({
  selector: 'bs-admin',
  imports: [FormsModule, RouterLink, Icon, DatePipe, DecimalPipe],
  templateUrl: './admin.html',
})
export class Admin {
  protected readonly themes = themes;
  protected readonly tabs: Tab[] = ['Visão geral', 'Acervo', 'Programação', 'Conteúdo', 'Orações', 'Identidade', 'Usuários', 'Auditoria', 'Transmissão'];
  protected readonly tab = signal<Tab>('Visão geral');
  protected readonly session = signal<Session | null>(null);
  protected readonly dashboard = signal<Dashboard | null>(null);
  protected readonly posts = signal<Post[]>([]);
  protected readonly music = signal<Music[]>([]);
  protected readonly playlists = computed(() => [...new Set(this.music().map(track => track.playlist))]);
  protected readonly programs = signal<Program[]>([]);
  protected readonly days = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  protected media = newTrack();
  protected source: 'file' | 'url' = 'url';
  protected mediaId = '';
  protected file: File | null = null;
  protected program = { name: '', playlist: '', day: 0, start: '08:00', end: '09:00' };
  protected readonly prayers = signal<Prayer[]>([]);
  protected readonly users = signal<User[]>([]);
  protected readonly events = signal<EventRow[]>([]);
  protected readonly broadcast = signal<Broadcast | null>(null);
  protected readonly busy = signal(false);
  protected readonly loading = signal(true);
  protected readonly notice = signal('');
  private viewVersion = 0;
  protected loginForm = { login: '', password: '' };
  protected editing = newPost();
  protected userForm = newUser();
  protected settings: Settings = { ...defaultSettings };

  constructor() {
    this.loading.set(false);
    polling(async () => {
      if (!this.session() || this.busy() || this.loading()) return;
      const version = this.viewVersion;
      try {
        if (this.tab() === 'Visão geral') {
          const dashboard = await api<Dashboard>('/admin/dashboard');
          if (version === this.viewVersion) this.dashboard.set(dashboard);
        }
        if (this.tab() === 'Transmissão' && this.dashboard()?.worker) {
          const broadcast = await api<Broadcast>('/admin/broadcast');
          if (version === this.viewVersion) this.broadcast.set(broadcast);
        }
      } catch (error) {
        if (version !== this.viewVersion) return;
        if (this.tab() === 'Transmissão') this.broadcast.set(null);
        this.handle(error);
      }
    }, 15000, inject(DestroyRef));
  }

  protected adminOnly(tab: Tab) {
    return ['Acervo', 'Programação', 'Identidade', 'Usuários', 'Auditoria', 'Transmissão'].includes(tab);
  }

  protected name(state: string) {
    return ({ idle: 'Parada', starting: 'Iniciando', streaming: 'Enviando vídeo', stopping: 'Parando', retrying: 'Aguardando reconexão', failed: 'Interrompida' } as Record<string, string>)[state] ?? state;
  }

  protected async open(tab: Tab) {
    const version = ++this.viewVersion;
    this.notice.set('');
    this.tab.set(tab);
    this.loading.set(true);
    try {
      switch (tab) {
        case 'Visão geral':
        case 'Identidade':
        case 'Transmissão': {
          const result = await api<Dashboard>('/admin/dashboard');
          if (version !== this.viewVersion) break;
          this.dashboard.set(result);
          if (tab === 'Identidade') this.settings = { ...result.settings };
          if (tab === 'Transmissão') {
            this.broadcast.set(null);
            if (result.worker) this.broadcast.set(await api<Broadcast>('/admin/broadcast'));
          }
          break;
        }
        case 'Acervo': this.music.set(await api<Music[]>('/admin/tracks')); break;
        case 'Programação': {
          const [music, programs] = await Promise.all([api<Music[]>('/admin/tracks'), api<Program[]>('/admin/programs')]);
          this.music.set(music); this.programs.set(programs); break;
        }
        case 'Conteúdo': this.posts.set(await api<Post[]>('/admin/editorial')); break;
        case 'Orações': this.prayers.set(await api<Prayer[]>('/admin/prayers')); break;
        case 'Usuários': this.users.set(await api<User[]>('/admin/users')); break;
        case 'Auditoria': this.events.set(await api<EventRow[]>('/admin/audit')); break;
      }
    } catch (error) { if (version === this.viewVersion) this.handle(error); }
    finally { if (version === this.viewVersion) this.loading.set(false); }
  }

  private handle(error: unknown) {
    if (error instanceof ApiError && error.status === 401) this.clearPrivate();
    this.notice.set(error instanceof ApiError ? error.message : 'Falha de conexão. Tente novamente.');
  }

  private clearPrivate() {
    this.viewVersion++;
    setSession('');
    this.music.set([]);
    this.programs.set([]);
    this.editMusic();
    this.session.set(null);
    this.prayers.set([]);
    this.events.set([]);
    this.users.set([]);
    this.posts.set([]);
    this.broadcast.set(null);
    this.dashboard.set(null);
    this.editing = newPost();
    this.userForm = newUser();
    this.settings = { ...defaultSettings };
    this.loading.set(false);
  }

  private async action(work: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(true);
    this.notice.set('');
    try { await work(); } catch (error) { this.handle(error); }
    finally { this.busy.set(false); }
  }

  protected signIn() {
    void this.action(async () => {
      try {
        const { token, ...user } = await api<Session & { token: string }>('/session', 'POST', this.loginForm);
        setSession(token);
        this.session.set(user);
      }
      finally { this.loginForm.password = ''; }
      await this.open('Visão geral');
    });
  }

  protected signOut() {
    void this.action(async () => {
      await api('/admin/session', 'DELETE');
      this.clearPrivate();
    });
  }

  protected units(value: number | null) {
    if (value === null) return '—';
    return value >= 2 ** 30 ? `${(value / 2 ** 30).toFixed(2)} GiB` : `${(value / 2 ** 20).toFixed(1)} MiB`;
  }

  protected hour(minutes: number) {
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  }

  protected selectFile(event: Event) {
    this.file = (event.target as HTMLInputElement).files?.item(0) ?? null;
  }

  protected editMusic(track?: Music) {
    this.mediaId = track?.id || '';
    this.media = track ? { ...newTrack(), title: track.title, artist: track.artist, playlist: track.playlist } : newTrack();
    this.file = null;
  }

  protected saveMusic() {
    void this.action(async () => {
      const { title, artist, playlist, authorized, url, duration, cors } = this.media;
      if (this.mediaId) await api('/admin/tracks/' + this.mediaId, 'PUT', { title, artist, playlist });
      else if (this.source === 'url') await api('/admin/tracks/url', 'POST', { title, artist, playlist, authorized, url, duration, cors });
      else if (this.file && authorized) {
        const params = new URLSearchParams({ title, artist, playlist, authorized: 'yes' });
        await api('/admin/tracks/upload?' + params, 'POST', this.file);
      } else {
        this.notice.set('Selecione o arquivo e confirme a autorização.');
        return;
      }
      this.editMusic();
      await this.open('Acervo');
      if (!this.notice()) this.notice.set('Faixa salva.');
    });
  }

  protected removeMusic(id: string) {
    if (!confirm('Remover esta faixa do acervo?')) return;
    void this.action(async () => {
      await api('/admin/tracks/' + id, 'DELETE');
      if (this.mediaId === id) this.editMusic();
      await this.open('Acervo');
    });
  }

  protected saveProgram() {
    const minutes = (clock: string) => {
      const [hour, min] = clock.split(':').map(Number);
      return hour * 60 + min;
    };
    void this.action(async () => {
      await api('/admin/programs', 'POST', {
        ...this.program, start: minutes(this.program.start), end: this.program.end === '00:00' ? 1440 : minutes(this.program.end),
      });
      await this.open('Programação');
      if (!this.notice()) this.notice.set('Programa adicionado.');
    });
  }

  protected removeProgram(id: string) {
    if (!confirm('Remover este horário da programação?')) return;
    void this.action(async () => {
      await api('/admin/programs/' + id, 'DELETE');
      await this.open('Programação');
    });
  }

  protected edit(post?: Post) { this.editing = post ? { ...post } : newPost(); }

  protected savePost() {
    void this.action(async () => {
      const { id, ...document } = this.editing;
      await api(id ? '/admin/editorial/' + id : '/admin/editorial', id ? 'PUT' : 'POST', document);
      this.edit();
      await this.open('Conteúdo');
      if (!this.notice()) this.notice.set('Conteúdo salvo.');
    });
  }

  protected deletePost(id: string) {
    if (!confirm('Excluir este conteúdo?')) return;
    void this.action(async () => {
      await api('/admin/editorial/' + id, 'DELETE');
      if (this.editing.id === id) this.edit();
      await this.open('Conteúdo');
    });
  }

  protected moderate(prayer: Prayer, remove: boolean) {
    if (remove && !confirm('Excluir este pedido de oração?')) return;
    void this.action(async () => {
      await api('/admin/prayers/' + prayer.id, remove ? 'DELETE' : 'PATCH',
        remove ? undefined : { status: prayer.status === 'novo' ? 'acolhido' : 'novo' });
      await this.open('Orações');
    });
  }

  protected saveSettings() {
    void this.action(async () => {
      await api('/admin/settings', 'PUT', this.settings);
      this.notice.set('Identidade atualizada.');
    });
  }

  protected createUser() {
    void this.action(async () => {
      try { await api('/admin/users', 'POST', this.userForm); }
      finally { this.userForm.password = ''; }
      this.userForm = newUser();
      await this.open('Usuários');
    });
  }

  protected toggleUser(user: User) {
    void this.action(async () => {
      await api('/admin/users/' + user.id, 'PATCH', { active: !user.active });
      await this.open('Usuários');
    });
  }

  protected control(action: 'start' | 'stop') {
    void this.action(async () => this.broadcast.set(await api<Broadcast>('/admin/broadcast/' + action, 'POST')));
  }
}
