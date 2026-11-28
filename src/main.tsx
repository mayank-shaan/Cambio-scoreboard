import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { boot } from "./store";
import "./styles.css";

void boot();
createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
