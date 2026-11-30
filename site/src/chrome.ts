/** Page chrome shared by the catalog (app.ts) and the doc pages (docs-page.ts): theme, mobile menu, copy. */

const THEME_KEY = "seomeow-site-theme"

export function currentTheme(): "light" | "dark" {
  const set = document.documentElement.dataset.theme
  if (set === "light" || set === "dark") return set
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

/** Flips light/dark and remembers it; without a saved choice the system theme applies. */
export function toggleTheme(): void {
  const next = currentTheme() === "dark" ? "light" : "dark"
  document.documentElement.dataset.theme = next
  try {
    localStorage.setItem(THEME_KEY, next)
  } catch {
    // Not critical.
  }
  syncThemeToggle()
}

/** The theme button is a toggle: "Dark theme", pressed when the dark theme is on. */
export function syncThemeToggle(): void {
  document.querySelector("[data-theme-toggle]")?.setAttribute("aria-pressed", String(currentTheme() === "dark"))
}

/** Opens or closes the mobile menu (the burger is shown below 768px). */
export function setMobileNav(open: boolean): void {
  const toggle = document.querySelector<HTMLButtonElement>("[data-nav-toggle]")
  const panel = document.getElementById("mobile-nav")
  if (!toggle || !panel) return
  toggle.setAttribute("aria-expanded", String(open))
  panel.hidden = !open
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

