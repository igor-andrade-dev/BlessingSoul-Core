import { Component, input } from '@angular/core';

const paths: Record<string, string> = {
  radio: 'M5.6 5.6a9 9 0 0 0 0 12.8m12.8 0a9 9 0 0 0 0-12.8M8.4 8.4a5.1 5.1 0 0 0 0 7.2m7.2 0a5.1 5.1 0 0 0 0-7.2M12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  home: 'm3 10 9-7 9 7v10H3z M9 20v-7h6v7',
  clock: 'M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  heart: 'M20 5c-2.3-2.2-6.1-1.2-8 1.2C10.1 3.8 6.3 2.8 4 5 0 9 5 14.2 12 20c7-5.8 12-11 8-15z',
  note: 'M10 18V5l10-2v13M10 18c0 4-7 4-7 0s7-4 7 0zm10-2c0 4-7 4-7 0s7-4 7 0z',
  share: 'M8 11l8-5m-8 7 8 5M9 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm12-7a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm0 14a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  play: 'M9 5v14l11-7z',
  pause: 'M9 5v14m6-14v14',
  volume: 'M3 9v6h4l5 4V5L7 9zm13 0a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12',
  mute: 'M3 9v6h4l5 4V5L7 9zm13 1 5 5m0-5-5 5',
  calendar: 'M4 6h16v15H4zm0 5h16M8 3v5m8-5v5',
  book: 'M12 6v15m0-15C9 3 5 3 2.5 5v14c3-2 6.5-2 9.5 1 3-3 6.5-3 9.5-1V5C19 3 15 3 12 6z',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  external: 'M13 4h7v7m0-7L10 14m10 0v6H4V4h6',
  shield: 'M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11z m-3-11 2 2 4-4',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M6 6l12 12M18 6 6 18',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
};

@Component({
  selector: 'bs-icon',
  host: { 'aria-hidden': 'true' },
  template: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="paths[name()]" [attr.fill]="name() === \'play\' ? \'currentColor\' : \'none\'"/></svg>',
})
export class Icon {
  readonly name = input.required<string>();
  protected readonly paths = paths;
}
