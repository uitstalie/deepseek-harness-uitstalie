/**
 * Plugins-page catalog section copy for the FWK and Dafeiyu bundles.
 *
 * @module @deepseek-ai/dsh-client-ui-dafeiyu/locales
 */

/** English strings (the key-set source of truth). */
export const en = {
  fwkPluginsSection: 'FWK plugins',
  dafeiyuPluginsSection: 'Dafeiyu plugins',
  statusNotInstalled: 'Not installed',
  unifiedInstallPlugin: 'Install',
}

/** The `uiDafeiyu` namespace key union. */
export type UiDafeiyuLocaleKey = keyof typeof en

/** zh strings (same keys as {@link en}). */
export const zh: { [Key in keyof typeof en]: string } = {
  fwkPluginsSection: 'FWK 插件',
  dafeiyuPluginsSection: '大肥鱼插件',
  statusNotInstalled: '未安装',
  unifiedInstallPlugin: '安装插件',
}

/** ja strings (same keys as {@link en}). */
export const ja: { [Key in keyof typeof en]: string } = {
  fwkPluginsSection: 'FWK プラグイン',
  dafeiyuPluginsSection: 'Dafeiyu プラグイン',
  statusNotInstalled: '未インストール',
  unifiedInstallPlugin: 'インストール',
}

/** es strings (same keys as {@link en}). */
export const es: { [Key in keyof typeof en]: string } = {
  fwkPluginsSection: 'Plugins FWK',
  dafeiyuPluginsSection: 'Plugins Dafeiyu',
  statusNotInstalled: 'No instalado',
  unifiedInstallPlugin: 'Instalar',
}

/** fr strings (same keys as {@link en}). */
export const fr: { [Key in keyof typeof en]: string } = {
  fwkPluginsSection: 'Plugins FWK',
  dafeiyuPluginsSection: 'Plugins Dafeiyu',
  statusNotInstalled: 'Non installé',
  unifiedInstallPlugin: 'Installer',
}

/** de strings (same keys as {@link en}). */
export const de: { [Key in keyof typeof en]: string } = {
  fwkPluginsSection: 'FWK-Plugins',
  dafeiyuPluginsSection: 'Dafeiyu-Plugins',
  statusNotInstalled: 'Nicht installiert',
  unifiedInstallPlugin: 'Installieren',
}

/** ru strings (same keys as {@link en}). */
export const ru: { [Key in keyof typeof en]: string } = {
  fwkPluginsSection: 'Плагины FWK',
  dafeiyuPluginsSection: 'Плагины Dafeiyu',
  statusNotInstalled: 'Не установлено',
  unifiedInstallPlugin: 'Установить',
}

/** pt strings (same keys as {@link en}). */
export const pt: { [Key in keyof typeof en]: string } = {
  fwkPluginsSection: 'Plugins FWK',
  dafeiyuPluginsSection: 'Plugins Dafeiyu',
  statusNotInstalled: 'Não instalado',
  unifiedInstallPlugin: 'Instalar',
}
