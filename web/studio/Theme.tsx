import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";

type Preference = "system" | "light" | "dark";
const key = "clm-studio-theme";
const ThemeContext = createContext<{
  preference: Preference;
  setPreference: (value: Preference) => void;
} | null>(null);

function readPreference(): Preference | undefined {
  try {
    const cookie = document.cookie
      .split(";")
      .map((value) => value.trim())
      .find((value) => value.startsWith(key + "="))
      ?.slice(key.length + 1);
    if (cookie === "light" || cookie === "dark" || cookie === "system")
      return cookie;
  } catch {
    // Sandboxed browsers may deny cookies as well as local storage.
  }
  try {
    const value = localStorage.getItem(key);
    if (value === "light" || value === "dark" || value === "system")
      return value;
  } catch {
    // Theme changes remain available when browser storage is disabled.
  }
  return undefined;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState<Preference>(
    () => readPreference() || "system",
  );
  const [systemDark, setSystemDark] = useState(
    () => matchMedia("(prefers-color-scheme: dark)").matches,
  );
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const change = () => setSystemDark(media.matches);
    const storage = (event: StorageEvent) => {
      if (event.key === key || event.key === null)
        setPreference(readPreference() || "system");
    };
    const focus = () => {
      const saved = readPreference();
      if (saved) setPreference(saved);
    };
    media.addEventListener("change", change);
    window.addEventListener("storage", storage);
    window.addEventListener("focus", focus);
    return () => {
      media.removeEventListener("change", change);
      window.removeEventListener("storage", storage);
      window.removeEventListener("focus", focus);
    };
  }, []);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme =
      preference === "dark" || (preference === "system" && systemDark)
        ? "dark"
        : "light";
    // A host-only cookie survives the desktop launcher's changing local port.
    try {
      document.cookie = `${key}=${preference}; Path=/; Max-Age=31536000; SameSite=Lax`;
    } catch {
      // Local storage remains a fallback when cookies are disabled.
    }
    try {
      localStorage.setItem(key, preference);
    } catch {
      // The selected theme still applies for this page.
    }
  }, [preference, systemDark]);
  return (
    <ThemeContext.Provider value={{ preference, setPreference }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function ThemePicker() {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error("ThemePicker requires ThemeProvider");
  return (
    <label className="theme-picker">
      <span className="sr-only">Тема оформления</span>
      <select
        value={theme.preference}
        title="Тема оформления"
        onChange={(event) =>
          theme.setPreference(event.target.value as Preference)
        }
      >
        <option value="system">Как в системе</option>
        <option value="light">Светлая</option>
        <option value="dark">Тёмная</option>
      </select>
    </label>
  );
}
