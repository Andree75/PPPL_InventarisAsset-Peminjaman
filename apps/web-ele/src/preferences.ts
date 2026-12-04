import { defineOverridesPreferences } from '@vben/preferences';

export const overridesPreferences = defineOverridesPreferences({
  app: {
    accessMode: 'frontend',
    defaultHomePath: '/dashboard.html',
    defaultAvatar: '',
    enableCheckUpdates: false,
    enablePreferences: false,
    enableRefreshToken: false,
    contentPadding: 24,
    dynamicTitle: false,
    layout: 'sidebar-nav',
    name: 'CampusAsset',
  },
  // 60 agar area logo sidebar (headerHeight - 1) masuk rentang 56-64px.
  header: { height: 60 },
  breadcrumb: { enable: true, showHome: false },
  copyright: { enable: false },
  footer: { enable: false },
  logo: { enable: true, source: '' },
  shortcutKeys: { enable: false },
  tabbar: { enable: false },
  theme: { builtinType: 'default', colorPrimary: 'hsl(8 78% 42%)', mode: 'light', semiDarkHeader: false, semiDarkSidebar: false },
  transition: { enable: false, loading: false, progress: false },
  widget: { fullscreen: false, globalSearch: false, languageToggle: false, lockScreen: false, notification: false, refresh: false, themeToggle: false },
});
