/**
 * Default identity subject interpolated as `{{name}}` by the deployment persona templates.
 * Kept separate from the personality plugin so a composition that mounts only the
 * name variable does not also load the capability or its prompt sections.
 */
export const DEFAULT_AGENT_NAME = '大肥鱼'
