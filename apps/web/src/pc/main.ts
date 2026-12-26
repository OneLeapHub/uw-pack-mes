import { createApp } from 'vue';
import { createPinia } from 'pinia';
import '@/shared/styles/tokens.css';
import '@/shared/styles/autoRefresh.css';
import './styles/v05_pc.css';
import './styles/v05_admin.css';
import './styles/v05_leader_pc.css';
import './styles/v05_stats.css';
import './styles/v05_manager.css';
import './styles/v05_warehouse.css';
import './styles/v05_quality.css';
import './styles/v05_returns_pc.css';
import App from './App.vue';
import { router } from './router';
import { bootstrapHubTicket } from '@/shared/hubTicket';

async function start(): Promise<void> {
  await bootstrapHubTicket();
  createApp(App).use(createPinia()).use(router).mount('#app');
}

void start();