import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RadioAudio, Spectrum } from './audio';
import { Station } from './data';
import { Icon } from './icons';

@Component({
  selector: 'bs-live',
  imports: [Icon, DatePipe, Spectrum],
  template: `
    <main class="live-viewport" [attr.data-audio]="audio.state()">
      <div class="live-stage" [attr.data-theme]="settings().theme" [style.--gold]="settings().accent">
        <div class="live-atmosphere" aria-hidden="true"></div>
        <section class="live-safe">
          <header class="live-top">
            <div class="brand"><img src="/marca.svg" alt="" width="58" height="58"><span>Blessing<span class="gold">Soul</span><small>RÁDIO GOSPEL</small></span></div>
            <span class="live-indicator"><span class="dot" [class.on]="online()"></span>{{ online() ? 'AO VIVO' : 'SINAL INDISPONÍVEL' }}</span>
          </header>
          <div class="live-center">
            @if (song()?.art) {
              <img class="live-cover" [src]="song()?.art" alt="" referrerpolicy="no-referrer">
            } @else { <div class="live-cover cover-default"><img src="/marca.svg" alt="" width="120" height="120"></div> }
            <h1>{{ song()?.title || 'BlessingSoul' }}</h1>
            <p>{{ song()?.artist || settings().slogan }}</p>
            <bs-spectrum class="live-spectrum" [bars]="42" [color]="settings().accent" />
            @if (radio()?.playable && ['idle', 'error'].includes(audio.state())) {
              <button class="primary live-start" type="button" (click)="audio.start()"><bs-icon name="play" /> Ativar áudio</button>
            }
          </div>
          <div class="live-word">
            @for (word of [currentWord()]; track word.body) {
              <div class="live-quote"><blockquote>{{ word.body }}</blockquote>@if (word.reference) { <p>{{ word.reference }}</p> }</div>
            }
          </div>
          <footer class="live-footer">
            @if (settings().tiktok) { <p>Siga {{ '@' + settings().tiktok }}</p> }
            @else { <p>Siga BlessingSoul</p> }
            <span>Envie seu pedido de oração no site</span>
            @if (settings().clock) { <time>{{ time() | date:'HH:mm':'-0300' }}</time> }
          </footer>
        </section>
      </div>
    </main>
  `,
})
export class Live {
  private readonly station = inject(Station);
  protected readonly audio = inject(RadioAudio);
  protected readonly radio = this.station.radio;
  protected readonly settings = computed(() => this.station.content().settings);
  protected readonly online = computed(() => !this.station.unavailable() && this.radio()?.status === 'live');
  protected readonly song = computed(() => this.online() ? this.radio()?.song : null);
  protected readonly time = signal(Date.now());
  private readonly index = signal(0);
  private attempted = false;
  protected readonly currentWord = computed(() => {
    const items = this.station.content().items;
    const fallback = [
      { body: 'O Senhor é o meu pastor; nada me faltará.', reference: 'Salmos 23:1' },
      { body: 'Que a fé renove sua esperança neste dia.', reference: '' },
    ];
    const words = [...items];
    const verses = words.filter(item => item.kind === 'versiculo');
    const messages = words.filter(item => item.kind === 'mensagem');
    const ordered = Array.from({ length: Math.max(verses.length, messages.length, 1) }, (_, index) =>
      [verses[index] ?? (!verses.length ? fallback[0] : null), messages[index] ?? (!messages.length ? fallback[1] : null)])
      .flat().filter(item => item !== null);
    return ordered[this.index() % ordered.length];
  });

  constructor() {
    this.station.start();
    effect(() => {
      if (this.radio()?.playable && !this.attempted) {
        this.attempted = true;
        void this.audio.start();
      }
    });
    const change = window.setInterval(() => this.index.update(index => index + 1), 18000);
    const clock = window.setInterval(() => { if (this.settings().clock) this.time.set(Date.now()); }, 5000);
    inject(DestroyRef).onDestroy(() => { clearInterval(change); clearInterval(clock); this.audio.stop(); });
  }
}
