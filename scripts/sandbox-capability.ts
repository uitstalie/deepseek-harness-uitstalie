/**
 * Whether this host can execute a confined command at all.
 *
 * `@deepseek-ai/dsh-sandbox-local` selects the platform runner chain (Linux bubblewrap then
 * Landlock, macOS Seatbelt, the Windows ACL restricted token). The production Windows chain is
 * empty because that backend cannot preserve user permissions and enforce its modes together, so a
 * confined mode fails closed there — `SandboxUnavailableError`. Suites that drive REAL confinement
 * gate on this fact; suites that only check the policy seam keep running everywhere.
 */
export const confinementAvailable: boolean = process.platform !== 'win32'
