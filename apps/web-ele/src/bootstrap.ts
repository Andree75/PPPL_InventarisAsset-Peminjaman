import { createApp, watchEffect } from 'vue';

import { setupI18n } from '@vben/locales';
import { preferences } from '@vben/preferences';
import { initStores } from '@vben/stores';
import '@vben/styles';
import '@vben/styles/ele';

import App from './app.vue';
import { router } from './router';
import './styles.css';

export async function bootstrap(namespace: string) {
  const app = createApp(App);
  await setupI18n(app);
  await initStores(app, { namespace });
  app.use(router);
  watchEffect(() => {
    const title = router.currentRoute.value.meta.title;
    document.title = typeof title === 'string' ? `${title} — CampusAsset` : 'CampusAsset';
  });
  app.mount('#app');
}
