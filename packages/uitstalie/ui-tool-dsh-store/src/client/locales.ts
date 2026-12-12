/**
 * Copy dictionary for the sidebar rules button (English is the key-set baseline, Chinese uses the same
 * keys — the locale service enforces a balanced bilingual pair at registration).
 * @module @deepseek-ai/dsh-client-ui-tool-dsh-store/locales
 */

/** English strings (the key-set source of truth for this pair). */
export const en = {
  button: 'Rules',
  buttonAria: 'Show the workspace rules of {name}',
  title: 'Workspace rules of {name}',
  loading: 'Loading rules…',
  loadFailed: 'Rules failed to load: {message}',
  empty: 'This workspace has no rules yet.',
  emptyHint: 'Rules live in .dsh/rules and every Markdown file there is always in context.',
  ruleFailed: 'Rule failed to load: {message}',
  close: 'Close',
  /** The rule block's copy affordance, matching the shared code block's labels. */
  copy: 'Copy',
  copied: 'Copied',
}

/** Chinese strings, same keys. */
export const zh: typeof en = {
  button: '规则',
  buttonAria: '查看 {name} 的工作区规则',
  title: '{name} 的工作区规则',
  loading: '正在载入规则…',
  loadFailed: '规则载入失败：{message}',
  empty: '该工作区还没有规则。',
  emptyHint: '规则放在 .dsh/rules，那里的每个 Markdown 文件都始终进入上下文。',
  ruleFailed: '规则读取失败：{message}',
  close: '关闭',
  copy: '复制',
  copied: '已复制',
}

/** Key set of the rules dictionary. */
export type RulesKey = keyof typeof en

/** Japanese strings, same keys. */
export const ja: { [Key in keyof typeof en]: string } = {
  button: 'ルール',
  buttonAria: '{name} のワークスペースルールを表示',
  title: '{name} のワークスペースルール',
  loading: 'ルールを読み込み中…',
  loadFailed: 'ルールの読み込みに失敗しました：{message}',
  empty: 'このワークスペースにはまだルールがありません。',
  emptyHint: 'ルールは .dsh/rules に置かれ、そこにあるすべての Markdown ファイルが常にコンテキストに含まれます。',
  ruleFailed: 'ルールを読み込めませんでした：{message}',
  close: '閉じる',
  copy: 'コピー',
  copied: 'コピーしました',
}

/** Spanish strings, same keys. */
export const es: { [Key in keyof typeof en]: string } = {
  button: 'Reglas',
  buttonAria: 'Mostrar las reglas del espacio de trabajo de {name}',
  title: 'Reglas del espacio de trabajo de {name}',
  loading: 'Cargando reglas…',
  loadFailed: 'No se pudieron cargar las reglas: {message}',
  empty: 'Este espacio de trabajo aún no tiene reglas.',
  emptyHint: 'Las reglas están en .dsh/rules y todos los archivos Markdown de allí están siempre en el contexto.',
  ruleFailed: 'No se pudo cargar la regla: {message}',
  close: 'Cerrar',
  copy: 'Copiar',
  copied: 'Copiado',
}

/** French strings, same keys. */
export const fr: { [Key in keyof typeof en]: string } = {
  button: 'Règles',
  buttonAria: 'Afficher les règles d’espace de travail de {name}',
  title: 'Règles d’espace de travail de {name}',
  loading: 'Chargement des règles…',
  loadFailed: 'Échec du chargement des règles : {message}',
  empty: 'Cet espace de travail n’a pas encore de règles.',
  emptyHint: 'Les règles se trouvent dans .dsh/rules, et chaque fichier Markdown qui s’y trouve est toujours dans le contexte.',
  ruleFailed: 'Échec du chargement de la règle : {message}',
  close: 'Fermer',
  copy: 'Copier',
  copied: 'Copié',
}

/** German strings, same keys. */
export const de: { [Key in keyof typeof en]: string } = {
  button: 'Regeln',
  buttonAria: 'Arbeitsbereichsregeln von {name} anzeigen',
  title: 'Arbeitsbereichsregeln von {name}',
  loading: 'Regeln werden geladen…',
  loadFailed: 'Regeln konnten nicht geladen werden: {message}',
  empty: 'Dieser Arbeitsbereich hat noch keine Regeln.',
  emptyHint: 'Regeln liegen in .dsh/rules, und jede Markdown-Datei dort ist immer im Kontext.',
  ruleFailed: 'Regel konnte nicht geladen werden: {message}',
  close: 'Schließen',
  copy: 'Kopieren',
  copied: 'Kopiert',
}

/** Russian strings, same keys. */
export const ru: { [Key in keyof typeof en]: string } = {
  button: 'Правила',
  buttonAria: 'Показать правила рабочей области {name}',
  title: 'Правила рабочей области {name}',
  loading: 'Загрузка правил…',
  loadFailed: 'Не удалось загрузить правила: {message}',
  empty: 'В этой рабочей области пока нет правил.',
  emptyHint: 'Правила находятся в .dsh/rules, и каждый Markdown-файл оттуда всегда находится в контексте.',
  ruleFailed: 'Не удалось загрузить правило: {message}',
  close: 'Закрыть',
  copy: 'Копировать',
  copied: 'Скопировано',
}

/** Portuguese strings, same keys. */
export const pt: { [Key in keyof typeof en]: string } = {
  button: 'Regras',
  buttonAria: 'Mostrar as regras do espaço de trabalho de {name}',
  title: 'Regras do espaço de trabalho de {name}',
  loading: 'Carregando regras…',
  loadFailed: 'Não foi possível carregar as regras: {message}',
  empty: 'Este espaço de trabalho ainda não tem regras.',
  emptyHint: 'As regras ficam em .dsh/rules, e todo arquivo Markdown de lá está sempre no contexto.',
  ruleFailed: 'Não foi possível carregar a regra: {message}',
  close: 'Fechar',
  copy: 'Copiar',
  copied: 'Copiado',
}
