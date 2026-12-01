/**
 * No browser window on Linux (the owner, 2026-11-23: "stop this brave window opening again
 * and again and never do it in any way"). Linux window managers ignore --window-position, so
 * an "off-screen" robot or WhatsApp window showed up and took the focus. On Linux every
 * browser Adal Keep starts is headless: the robots' pages are seen through the live view
 * (its pictures come from the tab itself), and nothing opens a window unless the person
 * opens Adal Keep. ADAL_SHOW_WINDOWS=1 shows them again (for a developer, by hand).
 */
import fs from 'fs'
// (Adal Robots with its window switched on for this PC: browser.js robotWindow.)
// Windows: the robots' browser has a window off the screen; ADAL_ROBOTS_HEADLESS=1 gives it none at all (Adal Robots
// only). Off until the robot check has been seen to work there (2026-11-25: no difference in speed measured on Linux).
const headlessAsked = () => process.platform === 'win32' && process.env.ADAL_ROBOT_PROCESS === '1' && process.env.ADAL_ROBOTS_HEADLESS === '1'
export const noWindows = () => (process.platform === 'linux' || headlessAsked()) && process.env.ADAL_SHOW_WINDOWS !== '1' &&
  !(process.env.ADAL_ROBOT_PROCESS === '1' && process.env.ADAL_ROBOTS_WINDOW === '1')
/** puppeteer.launch's `headless` for a browser that would otherwise show a window. */
export const headlessHere = () => (noWindows() ? true : false)
/** Command-line flags for a browser started by hand (spawn). */
export const headlessArgs = () => (noWindows() ? ['--headless=new'] : [])

/**
 * Linux: the desktop's display for a window, also from a service that was started without it (systemd --user):
 * WAYLAND_DISPLAY / DISPLAY when given, else the Wayland socket in the user's runtime folder, else X's :0.
 * → { what, env } | null. Pure but for the files looked at.
 */
export function findDisplay({ env = process.env, exists = (p) => { try { return fs.existsSync(p) } catch { return false } }, uid = process.getuid?.() } = {}) {
  const run = env.XDG_RUNTIME_DIR || (uid != null ? `/run/user/${uid}` : '')
  if (env.WAYLAND_DISPLAY) return { what: `Wayland ${env.WAYLAND_DISPLAY}`, env: { XDG_RUNTIME_DIR: run } }
  if (env.DISPLAY) return { what: `X ${env.DISPLAY}`, env: {} }
  for (const w of ['wayland-0', 'wayland-1']) if (run && exists(`${run}/${w}`)) return { what: `Wayland ${w}`, env: { WAYLAND_DISPLAY: w, XDG_RUNTIME_DIR: run } }
  if (exists('/tmp/.X11-unix/X0')) return { what: 'X :0', env: { DISPLAY: ':0' } }
  return null
}
