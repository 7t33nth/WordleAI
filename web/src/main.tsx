import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { AppProvider } from "./context/AppContext";
import "./styles.css";
import { backgroundHealthCheck } from "./lib/api";

// Perform a background health check after the app loads
setTimeout(() => {
  backgroundHealthCheck().catch(console.error);
}, 1000);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppProvider>
      <App />
    </AppProvider>
  </StrictMode>,
);
