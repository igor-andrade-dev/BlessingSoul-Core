import { AfterViewInit, Component, DestroyRef, ElementRef, Injectable, effect, inject, input, signal, viewChild } from '@angular/core';
import { Playback, Station, Track, sourceAddress } from './data';

@Injectable({ providedIn: 'root' })
export class RadioAudio {
  private readonly station = inject(Station);
  private element?: HTMLAudioElement;
  private context?: AudioContext;
  private currentKey?: string;
  private gain?: GainNode;
  private source?: MediaElementAudioSourceNode;
  private retry?: number;
  private failedKey?: string;
  private wanted = false;
  private lastVolume = 0.75;
  analyser?: AnalyserNode;
  readonly volume = signal(0.75);
  readonly state = signal<'idle' | 'loading' | 'playing' | 'error'>('idle');

  constructor() {
    effect(() => {
      const source = this.station.radio()?.playback;
      if (!this.wanted) return;
      if (source && source.key !== this.currentKey) void this.open(source);
      if (!source && this.element) {
        this.release();
        this.state.set('loading');
      }
    });
    if ('mediaSession' in navigator) {
      navigator.mediaSession.setActionHandler('play', () => void this.start());
      navigator.mediaSession.setActionHandler('pause', () => this.stop());
      navigator.mediaSession.setActionHandler('stop', () => this.stop());
    }
  }

  metadata(track: Track | null) {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track?.title || 'BlessingSoul',
      artist: track?.artist || 'Rádio Gospel',
      artwork: [{ src: track?.art || new URL('/icone-512.png', location.origin).href }],
    });
  }

  setVolume(level: number) {
    if (!Number.isFinite(level)) return;
    const volume = Math.max(0, Math.min(1, level));
    this.volume.set(volume);
    if (this.gain && this.context) this.gain.gain.setTargetAtTime(volume, this.context.currentTime, 0.025);
    else if (this.element) this.element.volume = volume;
  }

  mute() {
    if (this.volume()) {
      this.lastVolume = this.volume();
      this.setVolume(0);
    } else this.setVolume(this.lastVolume);
  }

  toggle() {
    if (this.wanted && this.state() !== 'error') this.stop();
    else void this.start();
  }

  async start() {
    const playback = this.station.radio()?.playback;
    if (!playback) return;
    this.wanted = true;
    this.failedKey = undefined;
    await this.open(playback);
  }

  private async open(playback: Playback) {
    this.release();
    this.currentKey = playback.key;
    this.state.set('loading');
    const element = new Audio();
    this.element = element;
    element.preload = 'auto';
    element.volume = this.volume();

    const fail = () => {
      if (this.element !== element) return;
      this.state.set('error');
      if (this.failedKey !== playback.key) {
        this.failedKey = playback.key;
        this.retry = window.setTimeout(() => {
          if (this.wanted && this.station.radio()?.playback?.key === playback.key) {
            const latest = this.station.radio()?.playback;
            if (latest) void this.open(latest);
          }
        }, 2200);
      }
    };
    element.addEventListener('error', fail, { once: true });
    element.addEventListener('ended', () => { if (this.element === element) void this.station.refresh(); }, { once: true });
    element.addEventListener('waiting', () => { if (this.element === element) this.state.set('loading'); });
    element.addEventListener('playing', () => {
      if (this.element !== element) return;
      this.state.set('playing');
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    });
    element.addEventListener('loadedmetadata', () => {
      if (this.element !== element || !Number.isFinite(element.duration)) return;
      const latest = this.station.radio()?.playback;
      if (latest?.key !== playback.key || element.duration < 0.1) return;
      const offset = (latest.offsetMs + this.station.elapsedSinceRefresh()) / 1000;
      if (offset > .25 && offset < element.duration - .1) element.currentTime = offset;
    }, { once: true });

    try {
      let resumed: Promise<void> | undefined;
      if (playback.cors) {
        element.crossOrigin = 'anonymous';
        if (typeof AudioContext !== 'undefined') {
          this.context ??= new AudioContext();
          this.source = this.context.createMediaElementSource(element);
          this.analyser = this.context.createAnalyser();
          this.analyser.fftSize = 512;
          this.gain = this.context.createGain();
          this.gain.gain.value = this.volume();
          this.source.connect(this.analyser).connect(this.gain).connect(this.context.destination);
          element.volume = 1;
          resumed = this.context.resume();
        }
      }
      element.src = sourceAddress(playback.url);
      await Promise.all([resumed, element.play()]);
    } catch (error) {
      if (this.element !== element) return;
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        this.stop();
        this.state.set('error');
      } else fail();
    }
  }

  private release() {
    window.clearTimeout(this.retry);
    const active = this.element;
    this.element = undefined;
    this.currentKey = undefined;
    active?.pause();
    active?.removeAttribute('src');
    active?.load();
    this.source?.disconnect();
    this.gain?.disconnect();
    this.analyser?.disconnect();
    this.source = undefined;
    this.gain = undefined;
    this.analyser = undefined;
  }

  stop() {
    this.wanted = false;
    this.release();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    this.state.set('idle');
  }
}

@Component({
  selector: 'bs-spectrum',
  template: '<canvas #graph width="480" height="80" aria-hidden="true"></canvas>',
  styles: [':host{display:block} canvas{display:block;width:100%;height:100%}'],
})
export class Spectrum implements AfterViewInit {
  private readonly graph = viewChild.required<ElementRef<HTMLCanvasElement>>('graph');
  private readonly audio = inject(RadioAudio);
  private readonly destroy = inject(DestroyRef);
  readonly color = input('#efbe65');
  readonly bars = input(34);
  private redraw?: () => void;

  constructor() {
    effect(() => {
      this.audio.state();
      this.color();
      this.redraw?.();
    });
  }

  ngAfterViewInit() {
    const canvas = this.graph().nativeElement;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const bins = new Uint8Array(256);
    let frame = 0;
    let last = -100;
    const draw = (now: number) => {
      const playing = this.audio.state() === 'playing' && this.audio.analyser;
      if (now - last >= 32 || !playing) {
        last = now;
        if (playing) playing.getByteFrequencyData(bins);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = this.color();
        const count = this.bars();
        const step = canvas.width / count;
        for (let index = 0; index < count; index++) {
          const bin = Math.round(1 + 130 * (index / count) ** 2);
          const height = playing ? 4 + (bins[bin] / 255) ** 1.6 * 70 : 4;
          ctx.globalAlpha = playing ? 0.5 + 0.5 * bins[bin] / 255 : 0.32;
          ctx.beginPath();
          ctx.roundRect(index * step, (canvas.height - height) / 2, step * 0.55, height, 4);
          ctx.fill();
        }
      }
      if (playing) frame = requestAnimationFrame(draw);
    };
    this.redraw = () => {
      cancelAnimationFrame(frame);
      draw(performance.now());
    };
    this.redraw();
    this.destroy.onDestroy(() => cancelAnimationFrame(frame));
  }
}
