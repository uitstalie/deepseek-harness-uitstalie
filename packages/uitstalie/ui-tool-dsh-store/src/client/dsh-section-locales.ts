/**
 * Copy for the `.dsh` rules and store configuration section on the FWK core plugin page.
 *
 * English is the key-set source of truth; all shipped languages carry the same keys.
 * @module @deepseek-ai/dsh-client-ui-tool-dsh-store/dsh-section-locales
 */

/** English strings (key-set source of truth). */
export const en = {
  dshTitle: '.dsh',
  dshIntro: 'Store settings and the rules the instruction loader injects for a workspace.',
  settingsTitle: 'Store settings',
  ensureRootLabel: 'Create .dsh when a session writes',
  ensureRootHint: 'When off, the store root is only created by an explicit write.',
  indexRootLabel: 'Workspace index root',
  indexRootPlaceholder: 'Default (Harness home)',
  save: 'Save',
  saving: 'Saving…',
  discard: 'Discard',
  saveFailed: 'The settings were not saved.',
  unavailable: 'The settings service is not composed here; .dsh settings cannot be edited.',
  rulesTitle: 'Rules',
  rulesIntro: 'Read the .dsh rules the instruction loader injects for one workspace.',
  rulesWorkspace: 'Workspace',
  rulesLoading: 'Loading rules…',
  rulesEmpty: 'This workspace has no rules yet.',
  rulesFailed: 'Rules failed to load: {message}',
  ruleFailed: 'Rule failed to load: {message}',
  rulesNoWorkspaces: 'No workspaces are available.',
  rulePick: 'Select a rule to read its text.',
}

/** Key set of the `.dsh` section dictionary. */
export type DshSectionKey = keyof typeof en

/** Chinese strings, same keys. */
export const zh: { [Key in keyof typeof en]: string } = {
  dshTitle: '.dsh',
  dshIntro: '存储配置，以及指令加载器为工作区注入的规则。',
  settingsTitle: '存储配置',
  ensureRootLabel: '会话写入时创建 .dsh',
  ensureRootHint: '关闭后，只有显式写入才会创建存储根目录。',
  indexRootLabel: '工作区索引根目录',
  indexRootPlaceholder: '默认（Harness home）',
  save: '保存',
  saving: '正在保存…',
  discard: '放弃更改',
  saveFailed: '设置未保存。',
  unavailable: '当前组合没有设置服务，无法编辑 .dsh 配置。',
  rulesTitle: '规则',
  rulesIntro: '读取指令加载器为一个工作区注入的 .dsh 规则。',
  rulesWorkspace: '工作区',
  rulesLoading: '正在载入规则…',
  rulesEmpty: '该工作区还没有规则。',
  rulesFailed: '规则载入失败：{message}',
  ruleFailed: '规则读取失败：{message}',
  rulesNoWorkspaces: '没有可用的工作区。',
  rulePick: '选择一条规则查看内容。',
}

/** Japanese strings, same keys. */
export const ja: { [Key in keyof typeof en]: string } = {
  dshTitle: '.dsh',
  dshIntro: 'ストア設定と、ワークスペースに注入されるルールです。',
  settingsTitle: 'ストア設定',
  ensureRootLabel: 'セッション書き込み時に .dsh を作成',
  ensureRootHint: 'オフの場合、明示的な書き込みでのみストアルートが作成されます。',
  indexRootLabel: 'ワークスペースインデックスのルート',
  indexRootPlaceholder: '既定（Harness home）',
  save: '保存',
  saving: '保存中…',
  discard: '破棄',
  saveFailed: '設定を保存できませんでした。',
  unavailable: '設定サービスが構成されていないため、.dsh 設定を編集できません。',
  rulesTitle: 'ルール',
  rulesIntro: 'ワークスペースに対して注入される .dsh ルールを表示します。',
  rulesWorkspace: 'ワークスペース',
  rulesLoading: 'ルールを読み込み中…',
  rulesEmpty: 'このワークスペースにはまだルールがありません。',
  rulesFailed: 'ルールを読み込めませんでした：{message}',
  ruleFailed: 'ルールを読み込めませんでした：{message}',
  rulesNoWorkspaces: '利用できるワークスペースがありません。',
  rulePick: 'ルールを選んで内容を表示します。',
}

/** Spanish strings, same keys. */
export const es: { [Key in keyof typeof en]: string } = {
  dshTitle: '.dsh',
  dshIntro: 'Configuración del almacén y las reglas que el cargador de instrucciones inyecta para un espacio de trabajo.',
  settingsTitle: 'Configuración del almacén',
  ensureRootLabel: 'Crear .dsh cuando una sesión escriba',
  ensureRootHint: 'Si está desactivado, la raíz del almacén solo se crea con una escritura explícita.',
  indexRootLabel: 'Raíz del índice del espacio de trabajo',
  indexRootPlaceholder: 'Predeterminado (Harness home)',
  save: 'Guardar',
  saving: 'Guardando…',
  discard: 'Descartar',
  saveFailed: 'No se guardó la configuración.',
  unavailable: 'El servicio de configuración no está compuesto; no se puede editar .dsh.',
  rulesTitle: 'Reglas',
  rulesIntro: 'Lee las reglas .dsh que el cargador de instrucciones inyecta para un espacio de trabajo.',
  rulesWorkspace: 'Espacio de trabajo',
  rulesLoading: 'Cargando reglas…',
  rulesEmpty: 'Este espacio de trabajo aún no tiene reglas.',
  rulesFailed: 'No se pudieron cargar las reglas: {message}',
  ruleFailed: 'No se pudo cargar la regla: {message}',
  rulesNoWorkspaces: 'No hay espacios de trabajo disponibles.',
  rulePick: 'Selecciona una regla para leer su texto.',
}

/** French strings, same keys. */
export const fr: { [Key in keyof typeof en]: string } = {
  dshTitle: '.dsh',
  dshIntro: 'Paramètres du stockage et règles injectées par le chargeur d’instructions pour un espace de travail.',
  settingsTitle: 'Paramètres du stockage',
  ensureRootLabel: 'Créer .dsh lorsqu’une session écrit',
  ensureRootHint: 'Désactivé, la racine n’est créée que par une écriture explicite.',
  indexRootLabel: 'Racine de l’index des espaces de travail',
  indexRootPlaceholder: 'Par défaut (Harness home)',
  save: 'Enregistrer',
  saving: 'Enregistrement…',
  discard: 'Annuler',
  saveFailed: 'Les paramètres n’ont pas été enregistrés.',
  unavailable: 'Le service de paramètres n’est pas composé ici ; les paramètres .dsh ne peuvent pas être modifiés.',
  rulesTitle: 'Règles',
  rulesIntro: 'Lire les règles .dsh injectées par le chargeur d’instructions pour un espace de travail.',
  rulesWorkspace: 'Espace de travail',
  rulesLoading: 'Chargement des règles…',
  rulesEmpty: 'Cet espace de travail n’a pas encore de règles.',
  rulesFailed: 'Échec du chargement des règles : {message}',
  ruleFailed: 'Échec du chargement de la règle : {message}',
  rulesNoWorkspaces: 'Aucun espace de travail disponible.',
  rulePick: 'Sélectionnez une règle pour lire son texte.',
}

/** German strings, same keys. */
export const de: { [Key in keyof typeof en]: string } = {
  dshTitle: '.dsh',
  dshIntro: 'Speichereinstellungen und Regeln, die der Instruktionslader für einen Arbeitsbereich einfügt.',
  settingsTitle: 'Speichereinstellungen',
  ensureRootLabel: '.dsh beim Schreiben einer Sitzung anlegen',
  ensureRootHint: 'Wenn deaktiviert, wird die Wurzel nur bei einem ausdrücklichen Schreibvorgang angelegt.',
  indexRootLabel: 'Wurzel des Arbeitsbereichsindex',
  indexRootPlaceholder: 'Standard (Harness home)',
  save: 'Speichern',
  saving: 'Speichern…',
  discard: 'Verwerfen',
  saveFailed: 'Die Einstellungen wurden nicht gespeichert.',
  unavailable: 'Der Einstellungsdienst ist hier nicht zusammengesetzt; .dsh-Einstellungen können nicht bearbeitet werden.',
  rulesTitle: 'Regeln',
  rulesIntro: 'Die .dsh-Regeln lesen, die der Instruktionslader für einen Arbeitsbereich einfügt.',
  rulesWorkspace: 'Arbeitsbereich',
  rulesLoading: 'Regeln werden geladen…',
  rulesEmpty: 'Dieser Arbeitsbereich hat noch keine Regeln.',
  rulesFailed: 'Regeln konnten nicht geladen werden: {message}',
  ruleFailed: 'Regel konnte nicht geladen werden: {message}',
  rulesNoWorkspaces: 'Keine Arbeitsbereiche verfügbar.',
  rulePick: 'Eine Regel auswählen, um ihren Text zu lesen.',
}

/** Russian strings, same keys. */
export const ru: { [Key in keyof typeof en]: string } = {
  dshTitle: '.dsh',
  dshIntro: 'Настройки хранилища и правила, которые загрузчик инструкций добавляет для рабочей области.',
  settingsTitle: 'Настройки хранилища',
  ensureRootLabel: 'Создавать .dsh при записи сессии',
  ensureRootHint: 'Если выключено, корень хранилища создаётся только явной записью.',
  indexRootLabel: 'Корень индекса рабочей области',
  indexRootPlaceholder: 'По умолчанию (Harness home)',
  save: 'Сохранить',
  saving: 'Сохранение…',
  discard: 'Отменить',
  saveFailed: 'Настройки не сохранены.',
  unavailable: 'Служба настроек здесь не подключена; настройки .dsh нельзя редактировать.',
  rulesTitle: 'Правила',
  rulesIntro: 'Читайте правила .dsh, которые загрузчик инструкций добавляет для рабочей области.',
  rulesWorkspace: 'Рабочая область',
  rulesLoading: 'Загрузка правил…',
  rulesEmpty: 'В этой рабочей области пока нет правил.',
  rulesFailed: 'Не удалось загрузить правила: {message}',
  ruleFailed: 'Не удалось загрузить правило: {message}',
  rulesNoWorkspaces: 'Нет доступных рабочих областей.',
  rulePick: 'Выберите правило, чтобы прочитать его текст.',
}

/** Portuguese strings, same keys. */
export const pt: { [Key in keyof typeof en]: string } = {
  dshTitle: '.dsh',
  dshIntro: 'Configurações do armazenamento e as regras que o carregador de instruções injeta para um espaço de trabalho.',
  settingsTitle: 'Configurações do armazenamento',
  ensureRootLabel: 'Criar .dsh quando uma sessão escrever',
  ensureRootHint: 'Quando desativado, a raiz do armazenamento só é criada por uma escrita explícita.',
  indexRootLabel: 'Raiz do índice do espaço de trabalho',
  indexRootPlaceholder: 'Padrão (Harness home)',
  save: 'Salvar',
  saving: 'Salvando…',
  discard: 'Descartar',
  saveFailed: 'As configurações não foram salvas.',
  unavailable: 'O serviço de configurações não está composto aqui; as configurações .dsh não podem ser editadas.',
  rulesTitle: 'Regras',
  rulesIntro: 'Leia as regras .dsh que o carregador de instruções injeta para um espaço de trabalho.',
  rulesWorkspace: 'Espaço de trabalho',
  rulesLoading: 'Carregando regras…',
  rulesEmpty: 'Este espaço de trabalho ainda não tem regras.',
  rulesFailed: 'Não foi possível carregar as regras: {message}',
  ruleFailed: 'Não foi possível carregar a regra: {message}',
  rulesNoWorkspaces: 'Nenhum espaço de trabalho disponível.',
  rulePick: 'Selecione uma regra para ler o texto.',
}
