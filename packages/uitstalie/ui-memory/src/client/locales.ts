/**
 * The memory settings section's copy (English is the key-set source of truth; every shipped
 * language carries the same keys, and the locale service enforces that at registration).
 *
 * @module @deepseek-ai/dsh-client-ui-memory/locales
 */

/** English strings (the key-set source of truth for this pair). */
export const en = {
  nav: 'Memory',
  title: 'Memory',
  intro: 'Window thresholds, the summary model, and the MEMORY.md body budget. Saving applies to the next write or summary pass.',
  fieldDetail: 'Detail summary at turn age',
  fieldBrief: 'Brief summary at turn age',
  fieldForget: 'Forget body at turn age',
  fieldSessions: 'Sessions kept in MEMORY.md',
  fieldMaxBytes: 'Body budget (bytes)',
  fieldProvider: 'Summary provider',
  fieldModel: 'Summary model',
  placeholderInherit: 'inherit',
  placeholderModel: 'follow the routed model',
  save: 'Save',
  saving: 'Saving…',
  discard: 'Discard',
  saveFailed: 'The settings were not saved.',
  unavailable: 'The settings service is not composed here; this row cannot be edited.',
  invalidField: 'Enter a positive whole number.',
  staleNote: 'Older sessions are dropped from MEMORY.md when this limit is exceeded.',
}

/** The `settings.memory` namespace key union. */
export type MemoryKey = keyof typeof en

/** Chinese strings (same keys as {@link en}). */
export const zh: { [Key in keyof typeof en]: string } = {
  nav: 'Memory',
  title: 'Memory',
  intro: '窗口阈值、摘要模型与 MEMORY.md 正文预算。保存后在下一次写入或摘要时生效。',
  fieldDetail: '详细摘要的轮次年龄',
  fieldBrief: '简要摘要的轮次年龄',
  fieldForget: '忘记正文的轮次年龄',
  fieldSessions: 'MEMORY.md 保留的会话数',
  fieldMaxBytes: '正文预算（字节）',
  fieldProvider: '摘要提供商',
  fieldModel: '摘要模型',
  placeholderInherit: '继承',
  placeholderModel: '跟随本轮路由模型',
  save: '保存',
  saving: '保存中…',
  discard: '放弃修改',
  saveFailed: '设置未保存。',
  unavailable: '当前组合未挂载设置服务，无法编辑这一行。',
  invalidField: '请输入正整数。',
  staleNote: '超过该上限时，旧会话会从 MEMORY.md 中移除。',
}

/** Japanese copy (same keys as {@link en}). */
export const ja: { [Key in keyof typeof en]: string } = {
  nav: 'Memory',
  title: 'Memory',
  intro: 'ウィンドウのしきい値、要約モデル、MEMORY.md の本文予算です。保存した値は次回の書き込みまたは要約時に適用されます。',
  fieldDetail: '詳細要約のターン経過数',
  fieldBrief: '簡易要約のターン経過数',
  fieldForget: '本文を忘れるターン経過数',
  fieldSessions: 'MEMORY.md に保持するセッション数',
  fieldMaxBytes: '本文の予算（バイト）',
  fieldProvider: '要約プロバイダー',
  fieldModel: '要約モデル',
  placeholderInherit: '継承',
  placeholderModel: 'ルーティングされたモデルに従う',
  save: '保存',
  saving: '保存中…',
  discard: '破棄',
  saveFailed: '設定は保存されませんでした。',
  unavailable: 'この構成には設定サービスが含まれていないため、この行は編集できません。',
  invalidField: '正の整数を入力してください。',
  staleNote: 'この上限を超えると、古いセッションは MEMORY.md から削除されます。',
}

/** Spanish copy (same keys as {@link en}). */
export const es: { [Key in keyof typeof en]: string } = {
  nav: 'Memory',
  title: 'Memory',
  intro: 'Umbrales de ventana, el modelo de resumen y el presupuesto del cuerpo de MEMORY.md. Lo guardado se aplica en la próxima escritura o pasada de resumen.',
  fieldDetail: 'Turnos hasta el resumen detallado',
  fieldBrief: 'Turnos hasta el resumen breve',
  fieldForget: 'Turnos hasta olvidar el cuerpo',
  fieldSessions: 'Sesiones conservadas en MEMORY.md',
  fieldMaxBytes: 'Presupuesto del cuerpo (bytes)',
  fieldProvider: 'Proveedor de resumen',
  fieldModel: 'Modelo de resumen',
  placeholderInherit: 'heredar',
  placeholderModel: 'seguir el modelo enrutado',
  save: 'Guardar',
  saving: 'Guardando…',
  discard: 'Descartar',
  saveFailed: 'No se guardaron los ajustes.',
  unavailable: 'El servicio de ajustes no está compuesto aquí; esta fila no se puede editar.',
  invalidField: 'Introduce un número entero positivo.',
  staleNote: 'Cuando se supera este límite, las sesiones más antiguas se eliminan de MEMORY.md.',
}

/** French copy (same keys as {@link en}). */
export const fr: { [Key in keyof typeof en]: string } = {
  nav: 'Memory',
  title: 'Memory',
  intro: 'Seuils de fenêtre, modèle de résumé et budget du corps de MEMORY.md. L’enregistrement s’applique à la prochaine écriture ou passe de résumé.',
  fieldDetail: 'Tours avant le résumé détaillé',
  fieldBrief: 'Tours avant le résumé bref',
  fieldForget: 'Tours avant d’oublier le corps',
  fieldSessions: 'Sessions conservées dans MEMORY.md',
  fieldMaxBytes: 'Budget du corps (octets)',
  fieldProvider: 'Fournisseur de résumé',
  fieldModel: 'Modèle de résumé',
  placeholderInherit: 'hériter',
  placeholderModel: 'suivre le modèle routé',
  save: 'Enregistrer',
  saving: 'Enregistrement…',
  discard: 'Abandonner',
  saveFailed: 'Les paramètres n’ont pas été enregistrés.',
  unavailable: 'Le service de paramètres n’est pas composé ici ; cette ligne ne peut pas être modifiée.',
  invalidField: 'Saisissez un nombre entier positif.',
  staleNote: 'Lorsque cette limite est dépassée, les sessions plus anciennes sont retirées de MEMORY.md.',
}

/** German copy (same keys as {@link en}). */
export const de: { [Key in keyof typeof en]: string } = {
  nav: 'Memory',
  title: 'Memory',
  intro: 'Fensterschwellen, das Zusammenfassungsmodell und das Budget für den Inhalt von MEMORY.md. Gespeicherte Werte gelten bei der nächsten Schreib- oder Zusammenfassungsrunde.',
  fieldDetail: 'Turns bis zur ausführlichen Zusammenfassung',
  fieldBrief: 'Turns bis zur kurzen Zusammenfassung',
  fieldForget: 'Turns bis zum Vergessen des Inhalts',
  fieldSessions: 'In MEMORY.md behaltene Sitzungen',
  fieldMaxBytes: 'Budget für den Inhalt (Bytes)',
  fieldProvider: 'Zusammenfassungsanbieter',
  fieldModel: 'Zusammenfassungsmodell',
  placeholderInherit: 'erben',
  placeholderModel: 'dem zugewiesenen Modell folgen',
  save: 'Speichern',
  saving: 'Wird gespeichert…',
  discard: 'Verwerfen',
  saveFailed: 'Die Einstellungen wurden nicht gespeichert.',
  unavailable: 'Der Einstellungsdienst ist hier nicht komponiert; diese Zeile kann nicht bearbeitet werden.',
  invalidField: 'Geben Sie eine positive ganze Zahl ein.',
  staleNote: 'Bei Überschreiten dieses Limits werden ältere Sitzungen aus MEMORY.md entfernt.',
}

/** Russian copy (same keys as {@link en}). */
export const ru: { [Key in keyof typeof en]: string } = {
  nav: 'Memory',
  title: 'Memory',
  intro: 'Пороги окон, модель резюме и бюджет содержимого MEMORY.md. Сохранённые значения применяются при следующей записи или проходе резюмирования.',
  fieldDetail: 'Ходов до подробного резюме',
  fieldBrief: 'Ходов до краткого резюме',
  fieldForget: 'Ходов до забывания содержимого',
  fieldSessions: 'Сессии, сохраняемые в MEMORY.md',
  fieldMaxBytes: 'Бюджет содержимого (байт)',
  fieldProvider: 'Поставщик резюме',
  fieldModel: 'Модель резюме',
  placeholderInherit: 'наследовать',
  placeholderModel: 'следовать маршрутизируемой модели',
  save: 'Сохранить',
  saving: 'Сохранение…',
  discard: 'Отменить изменения',
  saveFailed: 'Настройки не сохранены.',
  unavailable: 'Служба настроек здесь не скомпонована; эту строку нельзя изменить.',
  invalidField: 'Введите положительное целое число.',
  staleNote: 'При превышении этого лимита старые сессии удаляются из MEMORY.md.',
}

/** Portuguese copy (same keys as {@link en}). */
export const pt: { [Key in keyof typeof en]: string } = {
  nav: 'Memory',
  title: 'Memory',
  intro: 'Limites de janela, o modelo de resumo e o orçamento do corpo do MEMORY.md. O que for salvo vale para a próxima gravação ou passagem de resumo.',
  fieldDetail: 'Turnos até o resumo detalhado',
  fieldBrief: 'Turnos até o resumo breve',
  fieldForget: 'Turnos até esquecer o corpo',
  fieldSessions: 'Sessões mantidas no MEMORY.md',
  fieldMaxBytes: 'Orçamento do corpo (bytes)',
  fieldProvider: 'Provedor de resumo',
  fieldModel: 'Modelo de resumo',
  placeholderInherit: 'herdar',
  placeholderModel: 'seguir o modelo roteado',
  save: 'Salvar',
  saving: 'Salvando…',
  discard: 'Descartar',
  saveFailed: 'As configurações não foram salvas.',
  unavailable: 'O serviço de configurações não está composto aqui; esta linha não pode ser editada.',
  invalidField: 'Insira um número inteiro positivo.',
  staleNote: 'Quando esse limite é excedido, as sessões mais antigas são removidas do MEMORY.md.',
}
