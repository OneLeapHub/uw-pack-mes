import { createApp } from 'vue';
import { createPinia } from 'pinia';
import '@/shared/styles/tokens.css';
import '@/shared/styles/autoRefresh.css';
import './styles/v05_common.css';
import './styles/v05_h5.css';
import './styles/h5-shell.css';
import './styles/v05_warehouse.css';
import './styles/v05_quality.css';
import './styles/v05_returns_h5.css';
import '@/pc/styles/v05_manager.css';
import './styles/v05_manager_h5.css';
import App from './App.vue';
import { router } from './router';
import { bootstrapHubTicket } from '@/shared/hubTicket';

async function start(): Promise<void> {
  await bootstrapHubTicket();
  createApp(App).use(createPinia()).use(router).mount('#app');
}

void start();