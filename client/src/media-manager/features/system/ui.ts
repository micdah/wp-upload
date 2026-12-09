// The system feature's one lazy chunk: the plugin screens, the banners and
// the update popover's content.
// One chunk, not two: each dynamic import costs the initial chunk its
// preload list, and the two share most of their code (D82).

export { default as Banners } from './banners/Banners'
export { default as PluginScreen } from './screens'
export { UpdateDialog, UpdatePanel } from './update/UpdatePanel'
