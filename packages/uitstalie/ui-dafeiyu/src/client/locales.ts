/**
 * The capability list's copy (English is the key-set source of truth; every
 * shipped language carries the same keys, and the locale service enforces that
 * at registration).
 *
 * @module @deepseek-ai/dsh-client-ui-dafeiyu/locales
 */

/** English strings (the key-set source of truth for this pair). */
export const en = {
  nav: 'Capabilities',
  title: 'Capabilities',
  intro: 'Every capability registered with the organizer. The switch is the organizer gate; each provider still owns its own settings page.',
  loading: 'Reading capabilities…',
  empty: 'This composition registers no capability.',
  failed: 'The capability list could not be read: {message}',
  retry: 'Retry',
  stateActive: 'on',
  stateDisabled: 'off',
  stateMissing: 'not loaded',
  stateFailed: 'failed',
  failure: 'Last failure: {message}',
  missingNote: 'Configured, but its plugin row is not loaded.',
  turnOn: 'Turn on {name}',
  turnOff: 'Turn off {name}',
  openSettings: 'Open settings',
  gateNote: 'The switch is the organizer gate only: turning a capability off withdraws it from running sessions immediately, and turning it on applies from the next new session. Provider configuration stays on the provider page.',
  updateRefused: 'The host refused this switch.',
  updateFailed: 'The switch could not be changed: {message}',
}

/** The settings.capabilities namespace key union. */
export type CapabilityKey = keyof typeof en

/** Chinese strings (same keys as {@link en}). */
export const zh: { [Key in keyof typeof en]: string } = {
  nav: '能力',
  title: '能力',
  intro: '组织者注册的每个能力。开关由能力组织者控制；具体配置仍归各 provider 自己的设置页。',
  loading: '正在读取能力…',
  empty: '当前组合没有注册任何能力。',
  failed: '读取能力列表失败：{message}',
  retry: '重试',
  stateActive: '开',
  stateDisabled: '关',
  stateMissing: '未加载',
  stateFailed: '失败',
  failure: '最近一次失败：{message}',
  missingNote: '配置里有这个能力，但它的插件行没有加载。',
  turnOn: '开启 {name}',
  turnOff: '关闭 {name}',
  openSettings: '打开设置',
  gateNote: '开关只控制组织者门：关闭会立刻从运行中的会话撤销该能力，开启从下一次新建会话开始生效。provider 自己的配置留在它的设置页。',
  updateRefused: '宿主拒绝了这次开关修改。',
  updateFailed: '修改开关失败：{message}',
}

/** Japanese copy (same keys as {@link en}). */
export const ja: { [Key in keyof typeof en]: string } = {
  nav: '機能',
  title: '機能',
  intro: 'オーガナイザーに登録されたすべての機能です。スイッチはオーガナイザーの有効化のみを担い、個々のプロバイダーは独自の設定ページを持ちます。',
  loading: '機能を読み込み中…',
  empty: 'この構成には機能が登録されていません。',
  failed: '機能一覧を読み込めませんでした: {message}',
  retry: '再試行',
  stateActive: 'オン',
  stateDisabled: 'オフ',
  stateMissing: '未読み込み',
  stateFailed: '失敗',
  failure: '前回の失敗: {message}',
  missingNote: '設定されていますが、プラグイン行が読み込まれていません。',
  turnOn: '{name} をオンにする',
  turnOff: '{name} をオフにする',
  openSettings: '設定を開く',
  gateNote: 'スイッチはオーガナイザーの有効化のみを担います。機能をオフにすると実行中のセッションから即座に取り下げられ、オンにすると次に新規作成するセッションから有効になります。プロバイダーの設定はプロバイダーのページに残ります。',
  updateRefused: 'ホストがこの切り替えを拒否しました。',
  updateFailed: '切り替えを変更できませんでした: {message}',
}

/** Spanish copy (same keys as {@link en}). */
export const es: { [Key in keyof typeof en]: string } = {
  nav: 'Capacidades',
  title: 'Capacidades',
  intro: 'Todas las capacidades registradas en el organizador. El interruptor es solo la habilitación del organizador; cada proveedor sigue teniendo su propia página de configuración.',
  loading: 'Leyendo capacidades…',
  empty: 'Esta composición no registra ninguna capacidad.',
  failed: 'No se pudo leer la lista de capacidades: {message}',
  retry: 'Reintentar',
  stateActive: 'Activado',
  stateDisabled: 'Desactivado',
  stateMissing: 'Sin cargar',
  stateFailed: 'Con error',
  failure: 'Último fallo: {message}',
  missingNote: 'Está configurado, pero su fila de complemento no está cargada.',
  turnOn: 'Activar {name}',
  turnOff: 'Desactivar {name}',
  openSettings: 'Abrir ajustes',
  gateNote: 'El interruptor es solo la habilitación del organizador: desactivar una capacidad la retira de inmediato de las sesiones en ejecución, y activarla se aplica desde la siguiente sesión nueva. La configuración del proveedor permanece en la página del proveedor.',
  updateRefused: 'El host rechazó este cambio.',
  updateFailed: 'No se pudo cambiar el interruptor: {message}',
}

/** French copy (same keys as {@link en}). */
export const fr: { [Key in keyof typeof en]: string } = {
  nav: 'Capacités',
  title: 'Capacités',
  intro: 'Toutes les capacités enregistrées auprès de l’organisateur. L’interrupteur n’est que l’activation de l’organisateur ; chaque fournisseur conserve sa propre page de paramètres.',
  loading: 'Lecture des capacités…',
  empty: 'Cette composition n’enregistre aucune capacité.',
  failed: 'Impossible de lire la liste des capacités : {message}',
  retry: 'Réessayer',
  stateActive: 'Activé',
  stateDisabled: 'Désactivé',
  stateMissing: 'Non chargé',
  stateFailed: 'Échec',
  failure: 'Dernier échec : {message}',
  missingNote: 'Configuré, mais sa ligne de plugin n’est pas chargée.',
  turnOn: 'Activer {name}',
  turnOff: 'Désactiver {name}',
  openSettings: 'Ouvrir les paramètres',
  gateNote: 'L’interrupteur n’est que l’activation de l’organisateur : désactiver une capacité la retire immédiatement des sessions en cours, et l’activer s’applique à partir de la prochaine nouvelle session. La configuration du fournisseur reste sur sa page.',
  updateRefused: 'L’hôte a refusé ce changement.',
  updateFailed: 'Impossible de modifier l’interrupteur : {message}',
}

/** German copy (same keys as {@link en}). */
export const de: { [Key in keyof typeof en]: string } = {
  nav: 'Funktionen',
  title: 'Funktionen',
  intro: 'Jede beim Organisator registrierte Funktion. Der Schalter ist nur die Freigabe des Organisators; jeder Anbieter behält seine eigene Einstellungsseite.',
  loading: 'Funktionen werden gelesen…',
  empty: 'Diese Komposition registriert keine Funktion.',
  failed: 'Die Funktionsliste konnte nicht gelesen werden: {message}',
  retry: 'Erneut versuchen',
  stateActive: 'Ein',
  stateDisabled: 'Aus',
  stateMissing: 'Nicht geladen',
  stateFailed: 'Fehlgeschlagen',
  failure: 'Letzter Fehler: {message}',
  missingNote: 'Konfiguriert, aber die Plugin-Zeile ist nicht geladen.',
  turnOn: '{name} einschalten',
  turnOff: '{name} ausschalten',
  openSettings: 'Einstellungen öffnen',
  gateNote: 'Der Schalter ist nur die Freigabe des Organisators: Eine deaktivierte Funktion wird sofort aus laufenden Sitzungen entfernt, eine aktivierte gilt ab der nächsten neuen Sitzung. Die Anbieterkonfiguration bleibt auf der Anbieterseite.',
  updateRefused: 'Der Host hat diesen Wechsel abgelehnt.',
  updateFailed: 'Der Schalter konnte nicht geändert werden: {message}',
}

/** Russian copy (same keys as {@link en}). */
export const ru: { [Key in keyof typeof en]: string } = {
  nav: 'Возможности',
  title: 'Возможности',
  intro: 'Все возможности, зарегистрированные у организатора. Переключатель — это только разрешение организатора; у каждого провайдера остаётся своя страница настроек.',
  loading: 'Чтение возможностей…',
  empty: 'В этой композиции не зарегистрировано ни одной возможности.',
  failed: 'Не удалось прочитать список возможностей: {message}',
  retry: 'Повторить',
  stateActive: 'Вкл.',
  stateDisabled: 'Выкл.',
  stateMissing: 'Не загружено',
  stateFailed: 'Ошибка',
  failure: 'Последняя ошибка: {message}',
  missingNote: 'Настроено, но строка плагина не загружена.',
  turnOn: 'Включить {name}',
  turnOff: 'Отключить {name}',
  openSettings: 'Открыть настройки',
  gateNote: 'Переключатель — это только разрешение организатора: при выключении возможность сразу перестаёт предоставляться запущенным сессиям, а при включении действует начиная со следующей новой сессии. Настройки провайдера остаются на его странице.',
  updateRefused: 'Хост отклонил это переключение.',
  updateFailed: 'Не удалось изменить переключатель: {message}',
}

/** Portuguese copy (same keys as {@link en}). */
export const pt: { [Key in keyof typeof en]: string } = {
  nav: 'Capacidades',
  title: 'Capacidades',
  intro: 'Todas as capacidades registradas no organizador. O interruptor é apenas a liberação do organizador; cada provedor continua com sua própria página de configurações.',
  loading: 'Lendo capacidades…',
  empty: 'Esta composição não registra nenhuma capacidade.',
  failed: 'Não foi possível ler a lista de capacidades: {message}',
  retry: 'Tentar novamente',
  stateActive: 'Ativado',
  stateDisabled: 'Desativado',
  stateMissing: 'Não carregado',
  stateFailed: 'Falhou',
  failure: 'Última falha: {message}',
  missingNote: 'Configurado, mas a linha do plugin não está carregada.',
  turnOn: 'Ativar {name}',
  turnOff: 'Desativar {name}',
  openSettings: 'Abrir configurações',
  gateNote: 'O interruptor é apenas a liberação do organizador: desativar uma capacidade a retira imediatamente das sessões em execução, e ativá-la passa a valer a partir da próxima nova sessão. A configuração do provedor permanece na página do provedor.',
  updateRefused: 'O host recusou esta alteração.',
  updateFailed: 'Não foi possível alterar o interruptor: {message}',
}

/**
 * Fill a dictionary sentence's `{param}` placeholders.
 * @param text - dictionary copy containing `{name}` placeholders.
 * @param params - placeholder name to replacement value.
 * @returns the copy with every provided placeholder replaced.
 */
export function fill(text: string, params: Record<string, string>): string {
  let out = text
  for (const [key, value] of Object.entries(params)) {
    out = out.replaceAll(`{${key}}`, value)
  }
  return out
}
