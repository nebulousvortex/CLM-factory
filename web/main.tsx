import { createRoot } from "react-dom/client";
import "../app/player/navigation.js";
import "./map-layout.js";
import "./style.css";
import { App } from "./studio/App";
import { ThemeProvider } from "./studio/Theme";
createRoot(document.getElementById("root")!).render(
  <ThemeProvider>
    <App />
  </ThemeProvider>,
);
