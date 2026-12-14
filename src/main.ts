import { isDevMode } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, RouterOutlet } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import { Component } from '@angular/core';
import { configureApi } from './data';

@Component({ selector: 'bs-app', imports: [RouterOutlet], template: '<router-outlet />' })
class App {}

configureApi().then(() => bootstrapApplication(App, {
  providers: [
    provideRouter([
      { path: '', loadComponent: () => import('./home').then(module => module.Home) },
      { path: 'live', loadComponent: () => import('./live').then(module => module.Live) },
      { path: 'admin', loadComponent: () => import('./admin').then(module => module.Admin) },
      { path: '**', redirectTo: '' },
    ]),
    provideServiceWorker('ngsw-worker.js', { enabled: !isDevMode() && !/^\/(live|admin)(\/|$)/.test(location.pathname) }),
  ],
})).catch(error => {
  console.error(error);
  const root = document.querySelector('bs-app');
  if (root) root.textContent = 'Não foi possível carregar a configuração do BlessingSoul.';
});
