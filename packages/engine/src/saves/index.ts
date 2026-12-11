// The public API of saves (issue #300, ADR 0037): the engine's index
// re-exports it whole, in one line.
export { AUTOSAVE_SLOT, Saves, type SaveOptions } from './saves.js'
export { DesktopSaveBackend, MemorySaveBackend, WebStorageSaveBackend, type SaveBackend } from './save-backend.js'
export { isSaveSlot, SAVE_FORMAT, type SavedEntity, type SaveFile, type SaveMigration, type SaveValue } from './save-file.js'
