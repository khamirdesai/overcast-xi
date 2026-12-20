import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { WinterPracticeCard } from "./components/WinterPracticeCard.js";
import "./styles.css";
import "./App.css";

const netsMatch =
  typeof window !== "undefined"
    ? window.location.pathname.match(/^\/nets\/([A-Za-z0-9_-]{8,64})\/?$/)
    : null;

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {netsMatch ? (
      <WinterPracticeCard mode="player" planId={netsMatch[1]} />
    ) : (
      <App />
    )}
  </React.StrictMode>
);
