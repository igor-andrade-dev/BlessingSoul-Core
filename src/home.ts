import { DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { RadioAudio, Spectrum } from './audio';
import { ApiError, Schedule, Station, api, polling } from './data';
import { Icon } from './icons';

interface InstallEvent extends Event { prompt(): Promise<unknown> }

@Component({
  selector: 'bs-home',
  imports: [Icon, FormsModule, RouterLink, DatePipe, Spectrum],
  templateUrl: './home.html',
})
export class Home {
  protected readonly station = inject(Station);
  protected readonly audio = inject(RadioAudio);
  private readonly destroy = inject(DestroyRef);
  protected readonly schedule = signal<Schedule | null>(null);
  protected readonly now = this.station.radio;
  protected readonly settings = computed(() => this.station.content().settings);
  protected readonly devotion = computed(() => this.station.content().items.find(item => item.kind === 'versiculo'));
  protected readonly messages = computed(() => this.station.content().items.filter(item => item.kind === 'mensagem'));
  protected readonly online = computed(() => !this.station.unavailable() && this.now()?.status === 'live');
  protected readonly song = computed(() => this.online() ? this.now()?.song ?? null : null);
  protected readonly status = computed(() => {
    if (this.station.unavailable() || this.now()?.status === 'unknown') return 'Sinal indisponível';
    if (this.online()) return 'No ar agora';
    return this.now() === null ? 'Conectando…' : 'Fora do ar';
  });
  protected readonly audioActive = computed(() => ['playing', 'loading'].includes(this.audio.state()));
  protected readonly menu = signal(false);
  protected readonly active = signal('inicio');
  protected readonly notice = signal('');
  protected readonly prayerStatus = signal('');
  protected readonly sending = signal(false);
  protected readonly install = signal<InstallEvent | null>(null);
  protected message = '';
  protected consent = false;

  constructor() {
    this.station.start();
    effect(() => this.audio.metadata(this.song()));
    polling(async () => {
      try { this.schedule.set(await api<Schedule>('/schedule')); }
      catch { this.schedule.update(current => current ? { ...current, stale: true } : { available: false, stale: true, events: [] }); }
    }, 60000, this.destroy);
    const savePrompt = (event: Event) => {
      event.preventDefault();
      this.install.set(event as InstallEvent);
    };
    window.addEventListener('beforeinstallprompt', savePrompt);
    this.destroy.onDestroy(() => window.removeEventListener('beforeinstallprompt', savePrompt));
  }

  protected go(section: string) {
    this.active.set(section);
    this.menu.set(false);
  }

  protected async installApp() {
    const event = this.install();
    if (!event) return;
    this.install.set(null);
    await event.prompt();
  }

  protected toggle() {
    if (!this.now()?.playable && !this.audioActive()) {
      this.notice.set('A estação ainda não tem um endereço de áudio configurado.');
      return;
    }
    this.notice.set('');
    this.audio.toggle();
  }

  protected checkedVolume(event: Event) {
    const input = event.target as HTMLInputElement;
    this.audio.setVolume(input.valueAsNumber);
  }

  protected async share() {
    this.notice.set('');
    const url = new URL('/', location.origin).href;
    try {
      if (navigator.share) await navigator.share({ title: 'BlessingSoul', text: this.settings().slogan, url });
      else if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        this.notice.set('Link da rádio copiado.');
      } else this.notice.set(url);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) this.notice.set(url);
    }
  }

  protected async pray() {
    if (this.sending()) return;
    this.prayerStatus.set('');
    this.sending.set(true);
    try {
      await api('/prayers', 'POST', { message: this.message.trim(), consent: this.consent });
      this.message = '';
      this.consent = false;
      this.prayerStatus.set('Seu pedido foi enviado à equipe de oração.');
    } catch (error) {
      this.prayerStatus.set(error instanceof ApiError ? error.message : 'O envio falhou. Tente novamente.');
    } finally { this.sending.set(false); }
  }
}
