/**
 * Copy of the `common-view` namespace. Every product-visible string the overlay
 * shows lives here, so the copy gate sees one dictionary per language.
 * @module @deepseek-ai/dsh-client-common-view/locales
 */

/** English strings. */
export const en = {
  'marker.tooltip': 'Common view',
  'marker.aria': 'Common-view overlay for {name}',
  'takeover.tooltip': 'Archive (common view)',
  'takeover.aria': 'Archive {name} through the common-view overlay',
  'scaffold.sidebar': 'Sidebar',
  'scaffold.top': 'Top',
  'scaffold.content': 'Content',
  'scaffold.buttonSidebar': 'Toggle sidebar width',
  'scaffold.buttonTop': 'Toggle top height',
  'scaffold.newSession': 'New session',
  'scaffold.rowMenu': 'Session actions',
  'scaffold.rowArchive': 'Archive session',
  'scaffold.brand': 'Local build',
  'scaffold.settings': 'Settings',
  'scaffold.toggleSidebar': 'Collapse sidebar',
}

/** Keys of the dictionary; the Chinese side must carry the same set. */
export type CommonViewKey = keyof typeof en

/** Chinese strings, same keys. */
export const zh: typeof en = {
  'marker.tooltip': '通用视图',
  'marker.aria': '{name} 的通用视图 overlay',
  'takeover.tooltip': '归档（通用视图）',
  'takeover.aria': '通过通用视图 overlay 归档 {name}',
  'scaffold.sidebar': '侧边栏',
  'scaffold.top': '顶部',
  'scaffold.content': '内容区',
  'scaffold.buttonSidebar': '切换侧栏宽度',
  'scaffold.buttonTop': '切换顶栏高度',
  'scaffold.newSession': '新会话',
  'scaffold.rowMenu': '会话操作',
  'scaffold.rowArchive': '归档会话',
  'scaffold.brand': '本地构建',
  'scaffold.settings': '设置',
  'scaffold.toggleSidebar': '收起侧边栏',
}

/** Japanese strings, same keys. */
export const ja: { [Key in keyof typeof en]: string } = {
  'marker.tooltip': '共通ビュー',
  'marker.aria': '{name} の共通ビューオーバーレイ',
  'takeover.tooltip': 'アーカイブ（共通ビュー）',
  'takeover.aria': '共通ビューオーバーレイで {name} をアーカイブ',
  'scaffold.sidebar': 'サイドバー',
  'scaffold.top': 'トップ',
  'scaffold.content': 'コンテンツ',
  'scaffold.buttonSidebar': 'サイドバー幅を切り替え',
  'scaffold.buttonTop': 'トップの高さを切り替え',
  'scaffold.newSession': '新しいセッション',
  'scaffold.rowMenu': 'セッション操作',
  'scaffold.rowArchive': 'セッションをアーカイブ',
  'scaffold.brand': 'ローカルビルド',
  'scaffold.settings': '設定',
  'scaffold.toggleSidebar': 'サイドバーを折りたたむ',
}

/** Spanish strings, same keys. */
export const es: { [Key in keyof typeof en]: string } = {
  'marker.tooltip': 'Vista común',
  'marker.aria': 'Superposición de vista común para {name}',
  'takeover.tooltip': 'Archivar (vista común)',
  'takeover.aria': 'Archivar {name} mediante la superposición de vista común',
  'scaffold.sidebar': 'Barra lateral',
  'scaffold.top': 'Superior',
  'scaffold.content': 'Contenido',
  'scaffold.buttonSidebar': 'Alternar el ancho de la barra lateral',
  'scaffold.buttonTop': 'Alternar la altura de la parte superior',
  'scaffold.newSession': 'Nueva sesión',
  'scaffold.rowMenu': 'Acciones de la sesión',
  'scaffold.rowArchive': 'Archivar sesión',
  'scaffold.brand': 'Compilación local',
  'scaffold.settings': 'Configuración',
  'scaffold.toggleSidebar': 'Contraer la barra lateral',
}

/** French strings, same keys. */
export const fr: { [Key in keyof typeof en]: string } = {
  'marker.tooltip': 'Vue commune',
  'marker.aria': 'Superposition de vue commune pour {name}',
  'takeover.tooltip': 'Archiver (vue commune)',
  'takeover.aria': 'Archiver {name} via la superposition de vue commune',
  'scaffold.sidebar': 'Barre latérale',
  'scaffold.top': 'Haut',
  'scaffold.content': 'Contenu',
  'scaffold.buttonSidebar': 'Basculer la largeur de la barre latérale',
  'scaffold.buttonTop': 'Basculer la hauteur du haut',
  'scaffold.newSession': 'Nouvelle session',
  'scaffold.rowMenu': 'Actions de la session',
  'scaffold.rowArchive': 'Archiver la session',
  'scaffold.brand': 'Compilation locale',
  'scaffold.settings': 'Paramètres',
  'scaffold.toggleSidebar': 'Réduire la barre latérale',
}

/** German strings, same keys. */
export const de: { [Key in keyof typeof en]: string } = {
  'marker.tooltip': 'Gemeinsame Ansicht',
  'marker.aria': 'Overlay der gemeinsamen Ansicht für {name}',
  'takeover.tooltip': 'Archivieren (gemeinsame Ansicht)',
  'takeover.aria': '{name} über das Overlay der gemeinsamen Ansicht archivieren',
  'scaffold.sidebar': 'Seitenleiste',
  'scaffold.top': 'Oben',
  'scaffold.content': 'Inhalt',
  'scaffold.buttonSidebar': 'Breite der Seitenleiste umschalten',
  'scaffold.buttonTop': 'Höhe des oberen Bereichs umschalten',
  'scaffold.newSession': 'Neue Sitzung',
  'scaffold.rowMenu': 'Sitzungsaktionen',
  'scaffold.rowArchive': 'Sitzung archivieren',
  'scaffold.brand': 'Lokaler Build',
  'scaffold.settings': 'Einstellungen',
  'scaffold.toggleSidebar': 'Seitenleiste einklappen',
}

/** Russian strings, same keys. */
export const ru: { [Key in keyof typeof en]: string } = {
  'marker.tooltip': 'Общий вид',
  'marker.aria': 'Оверлей общего вида для {name}',
  'takeover.tooltip': 'Архивировать (общий вид)',
  'takeover.aria': 'Архивировать {name} через оверлей общего вида',
  'scaffold.sidebar': 'Боковая панель',
  'scaffold.top': 'Верхняя панель',
  'scaffold.content': 'Область содержимого',
  'scaffold.buttonSidebar': 'Переключить ширину боковой панели',
  'scaffold.buttonTop': 'Переключить высоту верхней панели',
  'scaffold.newSession': 'Новая сессия',
  'scaffold.rowMenu': 'Действия с сессией',
  'scaffold.rowArchive': 'Архивировать сессию',
  'scaffold.brand': 'Локальная сборка',
  'scaffold.settings': 'Настройки',
  'scaffold.toggleSidebar': 'Свернуть боковую панель',
}

/** Portuguese strings, same keys. */
export const pt: { [Key in keyof typeof en]: string } = {
  'marker.tooltip': 'Visão comum',
  'marker.aria': 'Sobreposição de visão comum para {name}',
  'takeover.tooltip': 'Arquivar (visão comum)',
  'takeover.aria': 'Arquivar {name} pela sobreposição de visão comum',
  'scaffold.sidebar': 'Barra lateral',
  'scaffold.top': 'Superior',
  'scaffold.content': 'Conteúdo',
  'scaffold.buttonSidebar': 'Alternar a largura da barra lateral',
  'scaffold.buttonTop': 'Alternar a altura da parte superior',
  'scaffold.newSession': 'Nova sessão',
  'scaffold.rowMenu': 'Ações da sessão',
  'scaffold.rowArchive': 'Arquivar sessão',
  'scaffold.brand': 'Compilação local',
  'scaffold.settings': 'Configurações',
  'scaffold.toggleSidebar': 'Recolher a barra lateral',
}
